import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createRemoteJWKSet, decodeJwt, jwtVerify } from "jose";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "redis";
import { confirmedMember, isSessionValue } from "@illamhelp/shared-types";
import { verificationProblem } from "@illamhelp/shared-types/sign-in";
import { isEmailVerificationReceipt } from "@illamhelp/shared-types/registration";
import { CONFIRMED_LOGIN_HEADER, WEB_SESSION_MARKER } from "../member-session";

const CLIENT_ID = "illamhelp-member-web";
const SESSION_COOKIE = "illamhelp_member_session";
const FLOW_COOKIE = "illamhelp_member_flow";
const FLOW_LIFETIME = 600;
const SESSION_LIFETIME = 8 * 60 * 60;
const identifierPattern = /^[a-zA-Z0-9_-]{43}$/;
const sessionKey = (id: string) => `illamhelp:web:session:${id}`;
const flowKey = (id: string) => `illamhelp:web:flow:${id}`;
const randomId = () => randomBytes(32).toString("base64url");

export function memberAuthConfig() {
  const { WEB_AUTH_ORIGIN, WEB_AUTH_ISSUER, WEB_AUTH_CLIENT_SECRET, WEB_AUTH_REDIS_URL } = process.env;
  if (!WEB_AUTH_ORIGIN || !WEB_AUTH_ISSUER || !WEB_AUTH_CLIENT_SECRET || !WEB_AUTH_REDIS_URL) return null;
  const origin = new URL(WEB_AUTH_ORIGIN);
  const issuer = new URL(WEB_AUTH_ISSUER);
  for (const url of [origin, issuer]) {
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
      throw new Error("Member authentication requires HTTPS.");
    }
  }
  return {
    origin: origin.origin,
    issuer: issuer.href.replace(/\/$/, ""),
    internalIssuer: (process.env.WEB_AUTH_INTERNAL_ISSUER || issuer.href).replace(/\/$/, ""),
    secret: WEB_AUTH_CLIENT_SECRET,
    redisUrl: WEB_AUTH_REDIS_URL,
    google: process.env.WEB_AUTH_GOOGLE === "true",
    facebook: process.env.WEB_AUTH_FACEBOOK === "true",
    reset: process.env.WEB_AUTH_PASSWORD_RESET === "true",
    secure: origin.protocol === "https:"
  };
}
type Config = NonNullable<ReturnType<typeof memberAuthConfig>>;
interface LoginFlow { verifier: string; nonce: string; returnTo?: "/delete-account" }
interface Session {
  marker: string;
  renewing?: string;
  setupPending?: boolean;
  accessToken: string;
  refreshToken: string;
  accessExpires: number;
  expires: number;
}

function createSessionStore(url: string) {
  return createClient({
    url,
    socket: { connectTimeout: 3000, reconnectStrategy: false },
    disableOfflineQueue: true
  });
}

let redisConnection: Promise<ReturnType<typeof createSessionStore>> | undefined;
function redis(config: Config): Promise<ReturnType<typeof createSessionStore>> {
  if (!redisConnection) {
    const client = createSessionStore(config.redisUrl);
    client.on("error", () => { redisConnection = undefined; });
    redisConnection = client.connect().then(() => client).catch((error) => {
      redisConnection = undefined;
      throw error;
    });
  }
  return redisConnection;
}

function cookieOptions(config: Config, maxAge: number) {
  return { httpOnly: true, secure: config.secure, sameSite: "lax" as const, path: "/", maxAge };
}

function redirect(config: Config, path: string) {
  const response = NextResponse.redirect(new URL(path, config.origin), 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

function cookieId(request: NextRequest, name: string) {
  const value = request.cookies.get(name)?.value;
  return value && identifierPattern.test(value) ? value : null;
}

export async function beginLogin(config: Config, action: string, next?: string | null) {
  const enabled = (action === "google" && config.google) || (action === "facebook" && config.facebook)
    || (action === "reset" && config.reset) || action === "password";
  if (!enabled) {
    return redirect(config, "/auth/login");
  }
  const id = randomId();
  const flow: LoginFlow = {
    verifier: randomId(), nonce: randomId(), returnTo: next === "/delete-account" ? next : undefined
  };
  const store = await redis(config);
  await store.set(flowKey(id), JSON.stringify(flow), { EX: FLOW_LIFETIME });
  const endpoint = action === "reset" ? "forgot-credentials" : "auth";
  const url = new URL(`${config.issuer}/protocol/openid-connect/${endpoint}`);
  url.search = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: `${config.origin}/auth/oidc/callback`,
    response_type: "code",
    scope: "openid email profile",
    state: id,
    nonce: flow.nonce,
    code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"),
    code_challenge_method: "S256"
  }).toString();
  if (action === "google" || action === "facebook") url.searchParams.set("kc_idp_hint", action);
  if (action === "password") {
    url.searchParams.set("kc_idp_hint", "");
    url.searchParams.set("prompt", "login");
  }
  if (flow.returnTo && action !== "reset") url.searchParams.set("prompt", "login");
  const response = NextResponse.redirect(url, 303);
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(FLOW_COOKIE, id, cookieOptions(config, FLOW_LIFETIME));
  return response;
}

class TokenRequestError extends Error {
  constructor(readonly status: number) { super("Identity service request failed"); }
}

async function keycloak(config: Config, endpoint: string, data: Record<string, string>) {
  const response = await fetch(`${config.internalIssuer}/protocol/openid-connect/${endpoint}`, {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...data, client_id: CLIENT_ID, client_secret: config.secret })
  });
  if (!response.ok) throw new TokenRequestError(response.status);
  return response;
}

function parseSession(token: Record<string, unknown>, previous?: Session): Session {
  const { access_token, refresh_token, expires_in, refresh_expires_in } = token;
  if (typeof access_token !== "string" || !access_token || typeof refresh_token !== "string" || !refresh_token
      || typeof expires_in !== "number" || !Number.isFinite(expires_in) || expires_in <= 0) {
    throw new Error("Identity service returned an incomplete session.");
  }
  const now = Date.now();
  const lifetime = typeof refresh_expires_in === "number" && refresh_expires_in > 0
    ? Math.min(refresh_expires_in, SESSION_LIFETIME) : SESSION_LIFETIME;
  return { marker: previous?.marker ?? randomId(), accessToken: access_token, refreshToken: refresh_token,
    accessExpires: now + expires_in * 1000, expires: Math.min(previous?.expires ?? Infinity, now + Math.floor(lifetime * 1000)) };
}

const jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
async function verifyIdentity(config: Config, idToken: unknown, nonce: string) {
  if (typeof idToken !== "string") throw new Error("Identity token missing.");
  const uri = `${config.internalIssuer}/protocol/openid-connect/certs`;
  let keys = jwks.get(uri);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(uri));
    jwks.set(uri, keys);
  }
  const { payload } = await jwtVerify(idToken, keys, {
    issuer: config.issuer, audience: CLIENT_ID, algorithms: ["RS256"],
    requiredClaims: ["sub", "exp", "iat", "nonce"]
  });
  if (payload.nonce !== nonce || (payload.azp !== undefined && payload.azp !== CLIENT_ID)
      || (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== CLIENT_ID)) {
    throw new Error("Identity token does not match the browser session.");
  }
  return payload.sub;
}

// A delayed retirement command can reach Redis after the replacement expires.
// Check the deadline where the deletion runs. The keys can be in different slots.
const retirePreviousLogin = `
  local now = redis.call('TIME')
  local millis = tonumber(now[1]) * 1000 + math.floor(tonumber(now[2]) / 1000)
  if millis >= tonumber(ARGV[1]) then return 0 end
  redis.call('DEL', KEYS[1])
  return 1
`;

export async function finishLogin(config: Config, request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const id = cookieId(request, FLOW_COOKIE);
  const failure = redirect(config, "/auth/login?signin=retry");
  if (!id || id !== params.get("state")) return failure;
  failure.cookies.set(FLOW_COOKIE, "", cookieOptions(config, 0));
  const store = await redis(config);
  const flow = await store.getDel(flowKey(id));
  const code = params.get("code");
  if (!flow || !code || params.has("error") || (params.has("iss") && params.get("iss") !== config.issuer)) return failure;
  const { nonce, verifier, returnTo } = JSON.parse(flow) as LoginFlow;
  let session: Session | undefined;
  try {
    const token = await (await keycloak(config, "token", {
      grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: `${config.origin}/auth/oidc/callback`
    })).json();
    session = parseSession(token);
    const subject = await verifyIdentity(config, token.id_token, nonce);
    if (decodeJwt(session.accessToken).sub !== subject) throw new Error("Session subject mismatch.");
    const status = await apiFetch("/auth/member-onboarding", session.accessToken);
    if (!status.ok) {
      const body = await status.json().catch(() => null);
      const problem = verificationProblem(status.status, body?.code);
      if (problem === "verifyEmail") {
        // The callback consumes a single-use flow. Background reads never send mail.
        const resend = await apiFetch("/auth/member-email-verification", session.accessToken, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: "{}"
        });
        const receipt: unknown = await resend.json().catch(() => null);
        const target = new URL("/auth/login", config.origin);
        target.searchParams.set("signin", resend.status === 202 && isEmailVerificationReceipt(receipt) ? "verify-email"
          : resend.status === 429 ? "rate-limited" : "email-unavailable");
        if (returnTo === "/delete-account") target.searchParams.set("next", returnTo);
        failure.headers.set("Location", target.href);
      }
      throw new Error("Member session denied.");
    }
    const { complete } = await status.json();
    if (typeof complete !== "boolean") throw new Error("Invalid onboarding response.");
    if (!complete) session.setupPending = true;
    // Verification and onboarding may have outlasted the issuer's grant.
    if (session.expires <= Date.now()) throw new Error("Sign-in expired.");
    const sessionId = randomId();
    const oldId = cookieId(request, SESSION_COOKIE);
    await store.set(sessionKey(sessionId), JSON.stringify(session), {
      expiration: { type: "PXAT", value: session.expires }
    });
    if (oldId) {
      // A delayed write can acknowledge a replacement that has already expired.
      if (session.expires <= Date.now()) throw new Error("Sign-in expired.");
      const onTime = await store.eval(retirePreviousLogin, {
        keys: [sessionKey(oldId)], arguments: [String(session.expires)]
      });
      if (onTime !== 1) throw new Error("Sign-in expired.");
    }
    // Cookie lifetimes use whole seconds. Only the absolute Redis deadline
    // authorizes access, and no cookies should be issued past that deadline.
    const maxAge = Math.ceil((session.expires - Date.now()) / 1000);
    if (maxAge <= 0) throw new Error("Sign-in expired.");
    const response = redirect(config, returnTo === "/delete-account" ? returnTo : complete ? "/jobs/discover" : "/auth/onboarding");
    response.cookies.set(SESSION_COOKIE, sessionId, cookieOptions(config, maxAge));
    // A separate, non-credential marker lets tabs distinguish a new login from
    // an in-place server-side token refresh without reading the session ID.
    response.cookies.set(WEB_SESSION_MARKER, session.marker, { ...cookieOptions(config, maxAge), httpOnly: false });
    response.cookies.set(FLOW_COOKIE, "", cookieOptions(config, 0));
    response.cookies.set("illamhelp_access_token", "", { path: "/", maxAge: 0 });
    response.cookies.set("illamhelp_refresh_token", "", { path: "/", maxAge: 0 });
    return response;
  } catch {
    if (session) await revoke(config, session.refreshToken);
    return failure;
  }
}

async function revoke(config: Config, refreshToken: string) {
  return keycloak(config, "logout", { refresh_token: refreshToken })
    .then(response => response.status === 204 || response.status === 200, () => false);
}

function requestedSession(request: NextRequest) {
  const id = cookieId(request, SESSION_COOKIE);
  // The cookie follows the browser's most recent login. The header identifies
  // the page that started this operation, even if another tab has signed in.
  const marker = request.headers.get(CONFIRMED_LOGIN_HEADER);
  return id && marker && identifierPattern.test(marker) ? { key: sessionKey(id), marker } : null;
}

// Delete exactly the matching login and take its latest refresh token in one
// operation. A refresh that loses this race revokes its rotated token below.
const takeRefreshToken = `
  local value = redis.call('GET', KEYS[1])
  if not value then return false end
  local session = cjson.decode(value)
  if session.marker ~= ARGV[1] then return false end
  redis.call('DEL', KEYS[1])
  return session.refreshToken
`;

export async function endSession(config: Config, request: NextRequest) {
  const login = requestedSession(request);
  const headers = { "Cache-Control": "no-store" };
  const token = login && await (await redis(config)).eval(takeRefreshToken, {
    keys: [login.key], arguments: [login.marker]
  });
  if (typeof token !== "string") return new NextResponse(null, { status: 401, headers });
  if (!await revoke(config, token)) {
    return NextResponse.json({ code: "LOGOUT_UNCONFIRMED" }, { status: 503, headers });
  }
  // Never expire cookies from a delayed reply. The old HttpOnly ID no longer
  // resolves in Redis and the initiating tab can clear only its own marker.
  return NextResponse.json({ success: true }, { headers });
}

// Record consumption before dispatch. If a worker dies, an expired lease
// alone must never authorize replay of a possibly spent refresh token.
const claimRefresh = `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
  if redis.call('GET', KEYS[2]) then return 0 end
  if ARGV[3] == '' then
    redis.call('DEL', KEYS[1])
    return -1
  end
  redis.call('SET', KEYS[2], ARGV[2], 'PX', 8000)
  redis.call('SET', KEYS[1], ARGV[3], 'KEEPTTL')
  return 1
`;

// Only the lease holder can publish a replacement or restore an unused
// credential. If that exact reservation outlived its lease, retire it.
const settleRefresh = `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
  local owner = redis.call('GET', KEYS[2])
  if not owner then
    redis.call('DEL', KEYS[1])
    return -1
  end
  if owner ~= ARGV[2] then return 0 end
  if ARGV[3] == '' then return redis.call('DEL', KEYS[1]) end
  if ARGV[4] == '0' then
    redis.call('SET', KEYS[1], ARGV[3], 'KEEPTTL')
  else
    redis.call('SET', KEYS[1], ARGV[3], 'PXAT', ARGV[4])
  end
  return 1
`;

const releaseRefresh = `
  if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
  return redis.call('DEL', KEYS[1])
`;

function beforeExchange(error: unknown) {
  if (error instanceof TokenRequestError) return [401, 403, 429].includes(error.status);
  const cause = error instanceof Error ? error.cause : null;
  return !!cause && typeof cause === "object" && "code" in cause
    && (cause.code === "ECONNREFUSED" || cause.code === "ENOTFOUND" || cause.code === "EAI_AGAIN");
}

async function verifyRotation(previous: Session, candidate: Session) {
  // The API authenticates the new bearer and checks its verified email.
  // Decoding only binds the reply to the subject of the original login.
  const subject = decodeJwt(previous.accessToken).sub;
  if (!isSessionValue(subject) || decodeJwt(candidate.accessToken).sub !== subject) return false;
  const path = previous.setupPending ? "/auth/member-onboarding" : "/auth/me";
  // Leave time for Redis settlement after the five-second issuer timeout.
  const response = await apiFetch(path, candidate.accessToken, { signal: AbortSignal.timeout(2000) });
  if (response.status !== 200) return false;
  const result = await response.json();
  if (!previous.setupPending) return confirmedMember(result, subject);
  if (typeof result?.complete !== "boolean") return false;
  if (!result.complete) candidate.setupPending = true;
  return true;
}

export async function sessionAccessToken(config: Config, request: NextRequest) {
  const login = requestedSession(request);
  if (!login) return null;
  const store = await redis(config);
  const { key, marker } = login;
  // Use the session key as the hash tag so both Lua keys share a Redis slot.
  const lock = `{${key}}:refresh`;
  let published = false;
  for (let attempt = 0; ; attempt += 1) {
    const value = await store.get(key);
    if (!value) return null;
    const session = JSON.parse(value) as Session;
    if (marker !== session.marker) return null;
    const now = Date.now();
    if (session.expires <= now) return null;
    if (!session.renewing && session.accessExpires > now + (published ? 0 : 1000)) return session.accessToken;
    // Never spend another grant in this request after a successful rotation.
    if (published || attempt >= 60) throw new Error("Member session refresh is busy.");
    const owner = randomId();
    const reserved = session.renewing ? "" : JSON.stringify({ ...session, renewing: owner });
    const claim = await store.eval(claimRefresh, { keys: [key, lock], arguments: [value, owner, reserved] });
    if (claim === -1) return null;
    if (claim !== 1) {
      await delay(100);
      continue;
    }
    try {
      let response: Response | undefined;
      let updated: Session | undefined;
      let replacement: string | undefined;
      try {
        response = await keycloak(config, "token", {
          grant_type: "refresh_token", refresh_token: session.refreshToken
        });
        const token = await response.json();
        if (typeof token?.refresh_token === "string") replacement = token.refresh_token;
        const candidate = parseSession(token, session);
        // Do not read the profile for an abandoned or replaced reservation.
        // The atomic settlement below checks ownership again after the read.
        if (candidate.expires > Date.now() && await store.get(lock) === owner && await store.get(key) === reserved
            && await verifyRotation(session, candidate)) updated = candidate;
      } catch (error) {
        // Connection failures before dispatch leave the grant usable. A lost
        // or malformed reply can mean the issuer already consumed it.
        if (!response && beforeExchange(error)) {
          await store.eval(settleRefresh, { keys: [key, lock], arguments: [reserved, owner, value, "0"] });
          throw error;
        }
      }
      // A late token cannot extend the original login. Retire only this
      // reservation, using the same ownership check as an incomplete reply.
      if (updated && (updated.expires <= Date.now() || updated.accessExpires <= Date.now())) updated = undefined;
      const settled = await store.eval(settleRefresh, {
        keys: [key, lock], arguments: [reserved, owner, updated ? JSON.stringify(updated) : "", updated ? String(updated.expires) : "0"]
      });
      if (settled === 1 && updated) {
        // Re-read after releasing the lock. Logout or expiry can win while
        // Redis is acknowledging the write, even if publication succeeded.
        published = true;
        continue;
      }
      if (settled === 0) {
        const latest = await store.get(key);
        // Never retry the previous grant or revoke a winner's issuer session.
        if (latest) {
          const current = JSON.parse(latest) as Session;
          if (current.marker === marker) {
            if (current.renewing) throw new Error("Member session refresh is busy.");
            continue;
          }
        }
      }
      // The matching login was retired here or disappeared during exchange.
      // Even an incomplete response can carry a live replacement credential.
      if (replacement) await revoke(config, replacement);
      return null;
    } finally {
      await store.eval(releaseRefresh, { keys: [lock], arguments: [owner] });
    }
  }
}

export function apiFetch(path: string, accessToken: string, init?: RequestInit) {
  const origin = (process.env.WEB_AUTH_API_URL || process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:4000/api").replace(/\/$/, "");
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${accessToken}`);
  return fetch(`${origin}${path}`, {
    ...init, headers, cache: "no-store", redirect: "error", signal: init?.signal ?? AbortSignal.timeout(15000)
  });
}
