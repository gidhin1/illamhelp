import { AuthRequest, exchangeCodeAsync, refreshAsync, type TokenResponse } from "expo-auth-session";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { API_TIMEOUT_MS, ApiRequestError, authMe, type AuthSessionResponse } from "./api";
import type { SessionBinding } from "./session-refresh";

export type HostedMethod = "password" | "reset" | "google" | "facebook";
const clientId = "illamhelp-member-android";

function config() {
  const issuer = process.env.EXPO_PUBLIC_ANDROID_AUTH_ISSUER;
  const redirectUri = process.env.EXPO_PUBLIC_ANDROID_AUTH_REDIRECT_URI;
  if (Platform.OS !== "android" || !issuer || !redirectUri) return null;
  try {
    const issuerUrl = new URL(issuer);
    const redirect = new URL(redirectUri);
    if ([issuerUrl, redirect].some((url) =>
      url.protocol !== "https:" || url.search || url.hash || url.username || url.password)) return null;
    if (redirect.port || redirect.pathname !== "/auth/android/callback") return null;
    return { issuer: issuer.replace(/\/$/, ""), redirectUri };
  } catch {
    return null;
  }
}

export const hostedAndroidAuth = config();
export const hostedSocialMethods: HostedMethod[] = hostedAndroidAuth ? [
  ...(process.env.EXPO_PUBLIC_ANDROID_AUTH_GOOGLE === "true" ? ["google" as const] : []),
  ...(process.env.EXPO_PUBLIC_ANDROID_AUTH_FACEBOOK === "true" ? ["facebook" as const] : [])
] : [];
export const hostedPasswordReset = Boolean(hostedAndroidAuth && process.env.EXPO_PUBLIC_ANDROID_AUTH_RESET === "true");

function discovery(settings: NonNullable<typeof hostedAndroidAuth>, reset = false) {
  const base = `${settings.issuer}/protocol/openid-connect`;
  return { authorizationEndpoint: `${base}/${reset ? "forgot-credentials" : "auth"}`, tokenEndpoint: `${base}/token` };
}

export async function startHostedAuth(method: HostedMethod): Promise<TokenResponse | null> {
  const settings = hostedAndroidAuth;
  const social = method === "google" || method === "facebook";
  if (!settings || (social && !hostedSocialMethods.includes(method)) || (method === "reset" && !hostedPasswordReset)) {
    throw new Error("This sign-in option is unavailable.");
  }
  const endpoints = discovery(settings, method === "reset");
  const request = new AuthRequest({
    clientId,
    redirectUri: settings.redirectUri,
    scopes: ["openid", "email", "profile"],
    usePKCE: true,
    extraParams: social ? { kc_idp_hint: method } : { kc_idp_hint: "", prompt: "login" }
  });
  const result = await request.promptAsync(endpoints);
  if (result.type === "cancel" || result.type === "dismiss") return null;
  if (result.type !== "success" || result.params.state !== request.state || !request.codeVerifier || !result.params.code
      || (result.params.iss && result.params.iss !== settings.issuer)) {
    throw new Error("Sign-in didn’t finish. Try again.");
  }
  const callback = new URL(result.url);
  const expected = new URL(settings.redirectUri);
  if (callback.origin !== expected.origin || callback.pathname !== expected.pathname) {
    throw new Error("Sign-in returned to an unexpected address.");
  }
  return exchangeCodeAsync({
    clientId, redirectUri: settings.redirectUri, code: result.params.code,
    extraParams: { code_verifier: request.codeVerifier }
  }, endpoints);
}

export async function nativeSession(tokens: TokenResponse): Promise<AuthSessionResponse> {
  const user = await authMe(tokens.accessToken);
  // Identity verification may have retried. Its time is part of the lifetime.
  const age = Number.isFinite(tokens.issuedAt) ? Math.max(0, Math.floor(Date.now() / 1000) - tokens.issuedAt) : 0;
  const expiresIn = (tokens.expiresIn ?? 60) - age;
  if (!Number.isFinite(expiresIn) || expiresIn <= 0) throw new ApiRequestError("Your session expired. Sign in again.", 401);
  return {
    ...user,
    username: user.publicUserId,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresIn,
    tokenType: tokens.tokenType ?? "Bearer",
    scope: tokens.scope
  };
}

async function exchangeRefresh(refreshToken: string, consumed: Promise<void>, binding?: SessionBinding): Promise<TokenResponse> {
  if (!hostedAndroidAuth) throw new ApiRequestError("Sign in again.", 401);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const request = refreshAsync({ clientId, refreshToken }, discovery(hostedAndroidAuth));
    if (!Number.isFinite(API_TIMEOUT_MS) || API_TIMEOUT_MS <= 0) return await request;
    // The provider call can complete after our request deadline. Never apply
    // that reply, but revoke a replacement token if the provider issued one.
    let timedOut = false;
    return await Promise.race([
      request.then(tokens => {
        if (timedOut && tokens.refreshToken && tokens.refreshToken !== refreshToken) {
          void revokeHostedSession(tokens.refreshToken);
        }
        return tokens;
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error("Request timed out."));
        }, API_TIMEOUT_MS);
      })
    ]);
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "invalid_grant" || code === "invalid_token") {
      throw new ApiRequestError("Your session expired. Sign in again.", 401);
    }
    if (code === "temporarily_unavailable") {
      // Only a definite refusal leaves the old grant usable across restart.
      // A newer write or logout always takes precedence.
      if (storageWrite === consumed && (!binding || binding.isCurrent())) {
        await saveHostedRefresh(refreshToken);
      }
      throw new ApiRequestError("Sign-in is temporarily unavailable.", 503, "SERVICE_BUSY");
    }
    throw new ApiRequestError("Couldn’t confirm renewal. Sign in again.", 503, "REFRESH_UNCONFIRMED");
  } finally {
    clearTimeout(timer);
  }
}

// Created once for each active credential. If only the identity read failed,
// retry that read with the issued access token, never the spent grant.
export function createHostedRenewal(binding: SessionBinding) {
  let issued: TokenResponse | undefined;
  return async (refreshToken: string): Promise<AuthSessionResponse> => {
    if (!binding.isCurrent()) throw new ApiRequestError("Signed out.", 401);
    if (!issued) {
      // A restart after a lost reply must not submit the same grant again.
      const consumed = saveHostedRefresh();
      await consumed;
      if (!binding.isCurrent() || storageWrite !== consumed) throw new ApiRequestError("Signed out.", 401);
      issued = await exchangeRefresh(refreshToken, consumed, binding);
      const latest = issued.refreshToken ?? refreshToken;
      if (!binding.rememberForLogout(latest)) {
        if (latest !== refreshToken) void revokeHostedSession(latest);
        throw new ApiRequestError("Signed out.", 401);
      }
    }
    try {
      const session = await nativeSession(issued);
      return { ...session, refreshToken: issued.refreshToken ?? refreshToken };
    } catch (error) {
      if (error instanceof ApiRequestError && [400, 401, 403].includes(error.status)) throw error;
      throw new ApiRequestError("Couldn’t confirm your account.", 503, "SERVICE_BUSY");
    }
  };
}

const storageKey = "illamhelp.android.oidc.refresh";
let storageWrite = Promise.resolve();
let restoring: Promise<AuthSessionResponse | null> | undefined;

export function saveHostedRefresh(token?: string): Promise<void> {
  storageWrite = storageWrite.catch(() => undefined).then(async () => {
    if (token && hostedAndroidAuth) {
      await SecureStore.setItemAsync(storageKey, JSON.stringify({ issuer: hostedAndroidAuth.issuer, token }));
    } else {
      // If removal fails, overwrite the old value before allowing a restore.
      try {
        await SecureStore.deleteItemAsync(storageKey);
      } catch {
        await SecureStore.setItemAsync(storageKey, "");
      }
    }
  });
  return storageWrite;
}

async function restoreStoredLogin(): Promise<AuthSessionResponse | null> {
  if (!hostedAndroidAuth) return null;
  const beforeRead = storageWrite;
  await beforeRead;
  if (beforeRead !== storageWrite) return null;
  const raw = await SecureStore.getItemAsync(storageKey);
  if (beforeRead !== storageWrite || !raw) return null;
  const consumed = saveHostedRefresh();
  await consumed;
  if (consumed !== storageWrite) return null;
  const saved = JSON.parse(raw) as { issuer?: string; token?: string };
  if (saved.issuer !== hostedAndroidAuth.issuer || !saved.token) return null;
  const tokens = await exchangeRefresh(saved.token, consumed);
  const refreshToken = tokens.refreshToken ?? saved.token;
  try {
    const session = await nativeSession(tokens);
    if (storageWrite === consumed) return { ...session, refreshToken };
  } catch (error) {
    void revokeHostedSession(refreshToken);
    throw error;
  }
  void revokeHostedSession(refreshToken);
  return null;
}

export function restoreHostedSession(): Promise<AuthSessionResponse | null> {
  restoring ??= restoreStoredLogin().finally(() => { restoring = undefined; });
  return restoring;
}

export async function revokeHostedSession(refreshToken?: string): Promise<void> {
  if (!hostedAndroidAuth || !refreshToken) return;
  await fetch(`${hostedAndroidAuth.issuer}/protocol/openid-connect/logout`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, refresh_token: refreshToken }).toString()
  }).catch(() => undefined);
}
