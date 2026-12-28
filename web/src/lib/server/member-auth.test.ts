import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beginLogin, finishLogin, memberAuthConfig } from "./member-auth";
import { POST } from "../../app/api/member/[...path]/route";
import { CONFIRMED_LOGIN_HEADER, WEB_SESSION_MARKER } from "../member-session";

const fixtures = vi.hoisted(() => ({
  store: new Map<string, string>(),
  identity: vi.fn(),
  decode: vi.fn()
}));

vi.mock("redis", () => ({
  createClient: () => ({
    on: vi.fn(),
    connect: vi.fn().mockResolvedValue(undefined),
    set: async (key: string, value: string) => fixtures.store.set(key, value),
    get: async (key: string) => fixtures.store.get(key),
    eval: async (script: string, options: { keys: string[]; arguments: string[] }) => {
      const [key] = options.keys;
      if (script.includes("redis.call('TIME')")) {
        if (Date.now() >= Number(options.arguments[0])) return 0;
        fixtures.store.delete(key);
        return 1;
      }
      const value = fixtures.store.get(key);
      if (!value) return null;
      const session = JSON.parse(value);
      if (session.marker !== options.arguments[0]) return null;
      fixtures.store.delete(key);
      return session.refreshToken;
    },
    getDel: async (key: string) => {
      const value = fixtures.store.get(key);
      fixtures.store.delete(key);
      return value;
    }
  })
}));

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(),
  jwtVerify: fixtures.identity,
  decodeJwt: fixtures.decode
}));

const origin = "https://illamhelp.example";
const issuer = "https://id.illamhelp.example/realms/illamhelp";

beforeEach(() => {
  vi.stubEnv("WEB_AUTH_ORIGIN", origin);
  vi.stubEnv("WEB_AUTH_ISSUER", issuer);
  vi.stubEnv("WEB_AUTH_INTERNAL_ISSUER", issuer);
  vi.stubEnv("WEB_AUTH_CLIENT_SECRET", "test-client-secret");
  vi.stubEnv("WEB_AUTH_REDIS_URL", "redis://localhost");
  vi.stubEnv("WEB_AUTH_GOOGLE", "true");
  vi.stubEnv("WEB_AUTH_FACEBOOK", "false");
  vi.stubEnv("WEB_AUTH_PASSWORD_RESET", "true");
  fixtures.store.clear();
  fixtures.identity.mockReset();
  fixtures.decode.mockReturnValue({ sub: "member" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function config() {
  const result = memberAuthConfig();
  if (!result) throw new Error("Test sign-in configuration is missing.");
  return result;
}

async function googleFlow() {
  const response = await beginLogin(config(), "google");
  const location = new URL(response.headers.get("location")!);
  const state = location.searchParams.get("state");
  const cookie = response.cookies.get("illamhelp_member_flow");
  return {
    location,
    cookie,
    callback: (callbackState = state, previous?: string) => new NextRequest(
      `${origin}/auth/oidc/callback?code=fixture-code&state=${callbackState}`,
      { headers: { Cookie: `${cookie?.name}=${cookie?.value}` + (previous ? "; illamhelp_member_session=" + previous : "") } }
    )
  };
}

function mockProvider(nonce: string | null) {
  fixtures.identity.mockResolvedValue({ payload: { sub: "member", nonce, azp: "illamhelp-member-web" } });
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({
      access_token: "access-secret", refresh_token: "refresh-secret", id_token: "id-token",
      expires_in: 300, refresh_expires_in: 1800
    }))
    .mockResolvedValueOnce(Response.json({ complete: false }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("hosted member sign-in", () => {
  it.each([
    [403, "EMAIL_VERIFICATION_REQUIRED", 202, "EMAIL_VERIFICATION_REQUIRED", "verify-email"],
    [403, "EMAIL_VERIFICATION_REQUIRED", 503, "EMAIL_VERIFICATION_UNAVAILABLE", "email-unavailable"],
    [403, "EMAIL_VERIFICATION_REQUIRED", 429, "RATE_LIMITED", "rate-limited"],
    [403, "EMAIL_VERIFICATION_REQUIRED", 202, "unknown", "email-unavailable"],
    [403, "ACCESS_DENIED", 0, "", "retry"],
    [500, "EMAIL_VERIFICATION_REQUIRED", 0, "", "retry"]
  ] as const)("TC-IDN-007-A rejects unverified hosted callbacks and resends only once (%#)", async (
    status, code, delivery, deliveryCode, prompt
  ) => {
    const { location, callback } = await googleFlow();
    const provider = mockProvider(location.searchParams.get("nonce")).mockReset()
      .mockResolvedValueOnce(Response.json({
        access_token: "access", refresh_token: "retire", id_token: "identity",
        expires_in: 60, refresh_expires_in: 300
      }))
      .mockResolvedValueOnce(Response.json({ code, message: "private" }, { status }));
    if (delivery) provider.mockResolvedValueOnce(Response.json({ code: deliveryCode }, { status: delivery }));
    provider.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const response = await finishLogin(config(), callback());
    expect(response.headers.get("location")).toBe(origin + "/auth/login?signin=" + prompt);
    expect(response.cookies.has("illamhelp_member_session")).toBe(false);
    expect(response.cookies.has(WEB_SESSION_MARKER)).toBe(false);
    expect(fixtures.store.size).toBe(0);
    if (delivery) {
      const [url, init] = provider.mock.calls[2];
      expect(url).toMatch(/\/auth\/member-email-verification$/);
      expect(init).toMatchObject({ method: "POST", body: "{}" });
      expect(init.headers.get("Authorization")).toBe("Bearer access");
    }
    expect(provider.mock.lastCall?.[0]).toMatch(/\/logout$/);
    expect(provider.mock.lastCall?.[1].body.get("refresh_token")).toBe("retire");
    await finishLogin(config(), callback());
    expect(provider).toHaveBeenCalledTimes(delivery ? 4 : 3);
  });

  it("TC-SES-007-A discards a login that expires while checking onboarding", async () => {
    const { location, callback } = await googleFlow();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const provider = mockProvider(location.searchParams.get("nonce"));
    provider.mockReset()
      .mockResolvedValueOnce(Response.json({
        access_token: "access", refresh_token: "retire", id_token: "identity",
        expires_in: 60, refresh_expires_in: 1
      }))
      .mockImplementationOnce(async () => {
        clock.mockReturnValue(now + 1000);
        return Response.json({ complete: true });
      })
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    try {
      const response = await finishLogin(config(), callback());
      expect(response.headers.get("location")).toBe(origin + "/auth/login?signin=retry");
      expect(response.cookies.has("illamhelp_member_session")).toBe(false);
      expect(response.cookies.has(WEB_SESSION_MARKER)).toBe(false);
      expect(fixtures.store.size).toBe(0);
      expect(provider.mock.calls[2][0]).toMatch(/\/logout$/);
      expect(provider.mock.calls[2][1].body.get("refresh_token")).toBe("retire");
    } finally { clock.mockRestore(); }
  });

  it("TC-SES-007-A preserves the previous login if a replacement expires during storage", async () => {
    const { location, callback } = await googleFlow();
    const previous = "p".repeat(43);
    const previousKey = "illamhelp:web:session:" + previous;
    fixtures.store.set(previousKey, "active");
    const provider = mockProvider(location.searchParams.get("nonce"));
    provider.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const write = vi.spyOn(fixtures.store, "set").mockImplementationOnce((_key, value) => {
      // The absolute Redis deadline has passed before SET returns.
      clock.mockReturnValue(JSON.parse(value).expires);
      return fixtures.store;
    });
    try {
      const response = await finishLogin(config(), callback(undefined, previous));
      expect(write).toHaveBeenCalledOnce();
      expect(fixtures.store.get(previousKey)).toBe("active");
      expect(response.headers.get("location")).toBe(origin + "/auth/login?signin=retry");
      expect(response.cookies.has("illamhelp_member_session")).toBe(false);
      expect(response.cookies.has(WEB_SESSION_MARKER)).toBe(false);
      expect(provider.mock.calls[2][1].body.get("refresh_token")).toBe("refresh-secret");
    } finally {
      write.mockRestore();
      clock.mockRestore();
    }
  });

  it("TC-SES-007-A retires the previous login after storing a valid replacement", async () => {
    const { location, callback } = await googleFlow();
    const previous = "p".repeat(43);
    const previousKey = "illamhelp:web:session:" + previous;
    fixtures.store.set(previousKey, "active");
    mockProvider(location.searchParams.get("nonce"));
    const response = await finishLogin(config(), callback(undefined, previous));
    const id = response.cookies.get("illamhelp_member_session")!.value;
    expect(id).not.toBe(previous);
    expect(fixtures.store.has(previousKey)).toBe(false);
    expect(JSON.parse(fixtures.store.get("illamhelp:web:session:" + id)!)).toMatchObject({ setupPending: true });
  });

  it("TC-SES-007-A a stale logout cannot revoke or erase a replacement login", async () => {
    const { location, callback } = await googleFlow();
    const provider = mockProvider(location.searchParams.get("nonce"));
    const login = await finishLogin(config(), callback());
    const id = login.cookies.get("illamhelp_member_session")!.value;
    const marker = login.cookies.get(WEB_SESSION_MARKER)!.value;
    const cookie = "illamhelp_member_session=" + id;
    const logout = async (confirmed: string | null, source: string | null, sessionCookie: string | null) => {
      const headers = new Headers();
      if (sessionCookie) headers.set("Cookie", sessionCookie);
      if (source) headers.set("Origin", source);
      if (confirmed) headers.set(CONFIRMED_LOGIN_HEADER, confirmed);
      const reply = await POST(new NextRequest(origin + "/api/member/logout", { method: "POST", headers }),
        { params: Promise.resolve({ path: ["logout"] }) });
      expect(reply.headers.has("Set-Cookie")).toBe(false);
      expect(reply.headers.get("Cache-Control")).toBe("no-store");
      return reply.status;
    };
    provider.mockClear().mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await logout(marker, null, cookie)).toBe(403);
    expect(await logout(marker, "https://other.example", cookie)).toBe(403);
    expect(await logout(marker, origin, null)).toBe(401);
    expect(await logout(null, origin, cookie)).toBe(401);
    expect(await logout("b".repeat(43), origin, cookie)).toBe(401);
    expect(provider).not.toHaveBeenCalled();
    expect(await logout(marker, origin, cookie)).toBe(200);
    expect(await logout(marker, origin, cookie)).toBe(401);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(provider.mock.calls[0][0]).toBe(issuer + "/protocol/openid-connect/logout");
    expect(provider.mock.calls[0][1].body.get("refresh_token")).toBe("refresh-secret");
  });

  it("TC-SES-005-B binds deletion to the confirmed login before forwarding to the API", async () => {
    const { location, callback } = await googleFlow();
    const provider = mockProvider(location.searchParams.get("nonce"));
    const login = await finishLogin(config(), callback());
    const id = login.cookies.get("illamhelp_member_session")!.value;
    const marker = login.cookies.get(WEB_SESSION_MARKER)!.value;
    const post = (confirmed?: string) => {
      const headers = new Headers({ Origin: origin, Cookie: "illamhelp_member_session=" + id });
      if (confirmed) headers.set(CONFIRMED_LOGIN_HEADER, confirmed);
      const request = new NextRequest(origin + "/api/member/auth/account-deletion",
        { method: "POST", headers, body: JSON.stringify({ text: "DELETE" }) });
      return POST(request, { params: Promise.resolve({ path: ["auth", "account-deletion"] }) });
    };
    provider.mockClear().mockResolvedValueOnce(Response.json({ accepted: true }));
    expect((await post()).status).toBe(401);
    expect((await post("b".repeat(43))).status).toBe(401);
    expect(provider).not.toHaveBeenCalled();
    expect((await post(marker)).status).toBe(200);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(new Headers(provider.mock.calls[0][1].headers).has(CONFIRMED_LOGIN_HEADER)).toBe(false);
  });

  it("TC-SES-007-A issues a separate non-secret login marker that changes on every sign-in", async () => {
    async function signIn() {
      const { location, callback } = await googleFlow();
      mockProvider(location.searchParams.get("nonce"));
      const response = await finishLogin(config(), callback());
      const marker = response.cookies.get("illamhelp_member_active");
      expect(marker?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(marker?.httpOnly).toBeFalsy();
      expect(marker?.value).not.toEqual(response.cookies.get("illamhelp_member_session")?.value);
      return marker?.value;
    }
    const first = await signIn();
    expect(await signIn()).not.toEqual(first);
  });

  it("binds Google and recovery to distinct Keycloak entry points", async () => {
    const { location, cookie } = await googleFlow();
    expect(location.pathname).toMatch(/\/auth$/);
    expect(location.searchParams.get("kc_idp_hint")).toBe("google");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax" });
    expect(cookie?.value).toBe(location.searchParams.get("state"));

    const reset = await beginLogin(config(), "reset");
    expect(new URL(reset.headers.get("location")!).pathname).toMatch(/\/forgot-credentials$/);
  });

  it("allows only the configured Facebook broker and keeps it off by default", async () => {
    const disabled = await beginLogin(config(), "facebook");
    expect(disabled.headers.get("location")).toBe(origin + "/auth/login");
    expect(fixtures.store.size).toBe(0);

    vi.stubEnv("WEB_AUTH_FACEBOOK", "true");
    const enabled = await beginLogin(config(), "facebook");
    const target = new URL(enabled.headers.get("location")!);
    expect(target.origin).toBe(new URL(issuer).origin);
    expect(target.searchParams.get("kc_idp_hint")).toBe("facebook");
    expect(target.searchParams.get("code_challenge_method")).toBe("S256");
    expect(enabled.cookies.get("illamhelp_member_flow")).toMatchObject({ httpOnly: true, secure: true });
    expect((await beginLogin(config(), "unknown")).headers.get("location")).toBe(origin + "/auth/login");
  });

  it("rejects unrelated callbacks and consumes the valid state only once", async () => {
    const { location, callback } = await googleFlow();
    const fetch = mockProvider(location.searchParams.get("nonce"));
    const denied = await finishLogin(config(), callback("different-state"));
    expect(denied.headers.get("location")).toBe(origin + "/auth/login?signin=retry");
    expect(fetch).not.toHaveBeenCalled();

    const success = await finishLogin(config(), callback());
    expect(success.headers.get("location")).toBe(origin + "/auth/onboarding");
    expect(success.cookies.get("illamhelp_member_session")).toMatchObject({ httpOnly: true, secure: true });
    expect(success.headers.get("set-cookie")).not.toContain("refresh-secret");
    expect(fetch.mock.calls[0][1].body.get("code_verifier")).toHaveLength(43);

    const replay = await finishLogin(config(), callback());
    expect(replay.headers.get("location")).toBe(origin + "/auth/login?signin=retry");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("refuses an ID token from another browser sign-in", async () => {
    const { callback } = await googleFlow();
    const fetch = mockProvider("unrelated-nonce");
    const denied = await finishLogin(config(), callback());
    expect(denied.headers.get("location")).toBe(origin + "/auth/login?signin=retry");
    expect(denied.cookies.get("illamhelp_member_session")).toBeUndefined();
    expect(String(fetch.mock.calls[1][0])).toMatch(/\/logout$/);
  });
});
