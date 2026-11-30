import { AuthRequest, exchangeCodeAsync, refreshAsync, type TokenResponse } from "expo-auth-session";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { ApiRequestError, authMe, type AuthSessionResponse } from "./api";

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
  return {
    ...user,
    username: user.publicUserId,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresIn: tokens.expiresIn ?? 60,
    tokenType: tokens.tokenType ?? "Bearer",
    scope: tokens.scope
  };
}

export async function renewHostedSession(refreshToken: string): Promise<AuthSessionResponse> {
  if (!hostedAndroidAuth) throw new ApiRequestError("Sign in again.", 401);
  try {
    const tokens = await refreshAsync({ clientId, refreshToken }, discovery(hostedAndroidAuth));
    const session = await nativeSession(tokens);
    return { ...session, refreshToken: session.refreshToken ?? refreshToken };
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "invalid_grant" || code === "invalid_token") {
      throw new ApiRequestError("Your session expired. Sign in again.", 401);
    }
    throw error;
  }
}

const storageKey = "illamhelp.android.oidc.refresh";
let storageWrite = Promise.resolve();

export function saveHostedRefresh(token?: string): Promise<void> {
  storageWrite = storageWrite.catch(() => undefined).then(async () => {
    if (token && hostedAndroidAuth) {
      await SecureStore.setItemAsync(storageKey, JSON.stringify({ issuer: hostedAndroidAuth.issuer, token }));
    } else {
      await SecureStore.deleteItemAsync(storageKey);
    }
  });
  return storageWrite;
}

export async function restoreHostedSession(): Promise<AuthSessionResponse | null> {
  if (!hostedAndroidAuth) return null;
  const raw = await SecureStore.getItemAsync(storageKey);
  if (!raw) return null;
  const saved = JSON.parse(raw) as { issuer?: string; token?: string };
  if (saved.issuer !== hostedAndroidAuth.issuer || !saved.token) {
    await saveHostedRefresh();
    return null;
  }
  return renewHostedSession(saved.token);
}

export async function revokeHostedSession(refreshToken?: string): Promise<void> {
  if (!hostedAndroidAuth || !refreshToken) return;
  await fetch(`${hostedAndroidAuth.issuer}/protocol/openid-connect/logout`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, refresh_token: refreshToken }).toString()
  }).catch(() => undefined);
}
