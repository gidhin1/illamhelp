import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { createClient } from "redis";
import { afterEach, expect, it, vi } from "vitest";
import { endSession, sessionAccessToken } from "./member-auth";
import { CONFIRMED_LOGIN_HEADER } from "../member-session";
import { GET } from "../../app/api/member/[...path]/route";

const url = process.env.REDIS_URL;
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const bearer = (id: string, sub = "member") =>
  "e30." + Buffer.from(JSON.stringify({ sub, jti: id })).toString("base64url") + ".fixture";
const member = () => Response.json({ userId: "member", tokenSubject: "member", publicUserId: "worker" });

async function hostedFixture() {
  const db = createClient({ url });
  await db.connect();
  const id = randomBytes(32).toString("base64url");
  const key = "illamhelp:web:session:" + id;
  const lock = "{" + key + "}:refresh";
  const config = { origin: "http://localhost", issuer: "http://localhost", internalIssuer: "http://localhost",
    redisUrl: url!, secret: "fixture", google: false, facebook: false, reset: false, secure: false };
  const marker = randomBytes(32).toString("base64url");
  const other = randomBytes(32).toString("base64url");
  const cookie = "illamhelp_member_session=" + id;
  const request = new NextRequest("http://localhost/api/member/jobs/discover", {
    headers: { cookie, [CONFIRMED_LOGIN_HEADER]: marker }
  });
  const logout = (login: string) => endSession(config, new NextRequest("http://localhost/api/member/logout", {
    method: "POST", headers: { cookie, Origin: config.origin, [CONFIRMED_LOGIN_HEADER]: login }
  }));
  const expired = JSON.stringify({ marker, accessToken: bearer("old"), refreshToken:"previous", accessExpires:0, expires:Date.now()+60000 });
  async function cleanup() {
    await db.del(key);
    await db.del(lock);
    await db.quit();
  }
  return { db, key, lock, config, marker, other, cookie, request, logout, expired, cleanup };
}

it.skipIf(!url).each([
  ["unverified", false], ["unverified", true], ["transport failure", false], ["malformed", false],
  ["malformed", true], ["subject changed", false], ["subject changed", true], ["member changed", false]
] as const)("TC-IDN-007-A rejects an unconfirmed rotation (%s, setup pending %s)", async (reason, setupPending) => {
  const { db, key, lock, config, request, expired, cleanup } = await hostedFixture();
  const access = bearer("renewed", reason === "subject changed" ? "other" : "member");
  const provider = vi.fn(async (uri: string) => {
    if (uri.endsWith("/token")) return Response.json({ access_token: access, refresh_token: "rotated", expires_in: 60 });
    if (uri.endsWith("/logout")) return new Response(null, { status: 204 });
    if (reason === "transport failure") throw new TypeError("failed", { cause: { code: "ECONNREFUSED" } });
    if (reason === "member changed") return Response.json({ userId: "other", tokenSubject: "other", publicUserId: "worker" });
    if (reason === "malformed") return Response.json({});
    return Response.json({ code: "EMAIL_VERIFICATION_REQUIRED" }, { status: 403 });
  });
  vi.stubGlobal("fetch", provider);
  try {
    await db.set(key, JSON.stringify({ ...JSON.parse(expired), setupPending }), { EX: 60 });
    const reads = Array.from({ length: 4 }, () => sessionAccessToken(config, request));
    expect(await Promise.all(reads)).toEqual(Array(4).fill(null));
    expect(await db.exists(key)).toBe(0);
    expect(await db.exists(lock)).toBe(0);
    expect(await sessionAccessToken(config, request)).toBeNull();
    const paths = provider.mock.calls.map(([uri]) => new URL(uri).pathname.split("/").pop());
    expect(paths).toEqual(reason === "subject changed" ? ["token", "logout"]
      : ["token", setupPending ? "member-onboarding" : "me", "logout"]);
    expect(provider).toHaveBeenLastCalledWith(expect.stringMatching(/\/logout$/),
      expect.objectContaining({ body: new URLSearchParams({
        refresh_token: "rotated", client_id: "illamhelp-member-web", client_secret: "fixture"
      }) }));
  } finally { await cleanup(); }
});

it.skipIf(!url).each([false, true])("TC-IDN-007-A preserves verified setup on renewal (complete %s)", async complete => {
  const { db, key, config, request, expired, cleanup } = await hostedFixture();
  const provider = vi.fn()
    .mockResolvedValueOnce(Response.json({ access_token: bearer("renewed"), refresh_token: "rotated", expires_in: 60 }))
    .mockResolvedValueOnce(Response.json({ complete }));
  vi.stubGlobal("fetch", provider);
  try {
    await db.set(key, JSON.stringify({ ...JSON.parse(expired), setupPending: true }), { EX: 60 });
    expect(await sessionAccessToken(config, request)).toBe(bearer("renewed"));
    expect(provider.mock.calls[1][0]).toMatch(/\/auth\/member-onboarding$/);
    expect(provider.mock.calls[1][1].headers.get("Authorization")).toBe("Bearer " + bearer("renewed"));
    expect(Boolean(JSON.parse((await db.get(key))!).setupPending)).toBe(!complete);
    expect(provider).toHaveBeenCalledTimes(2);
  } finally { await cleanup(); }
});

it.skipIf(!url).each(["logout", "lease expired", "successor"])(
  "TC-SES-007-A keeps the rotated grant private across %s during identity confirmation", async outcome => {
    const { db, key, lock, config, request, expired, logout, marker, cleanup } = await hostedFixture();
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const revoked: string[] = [];
    const provider = vi.fn(async (uri: string, init: { body: URLSearchParams; headers: Headers }) => {
      if (uri.endsWith("/logout")) {
        revoked.push(init.body.get("refresh_token")!);
        return new Response(null, { status: 204 });
      }
      if (uri.endsWith("/token")) {
        return Response.json({ access_token: bearer("renewed"), refresh_token: "rotated", expires_in: 60 });
      }
      await hold;
      return outcome === "successor" ? Response.json({ code: "EMAIL_VERIFICATION_REQUIRED" }, { status: 403 }) : member();
    });
    vi.stubGlobal("fetch", provider);
    try {
      await db.set(key, expired, { EX: 60 });
      const pending = sessionAccessToken(config, request);
      await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(2));
      expect(provider.mock.calls[1][0]).toMatch(/\/auth\/me$/);
      expect(provider.mock.calls[1][1].headers.get("Authorization")).toBe("Bearer " + bearer("renewed"));
      expect(JSON.parse((await db.get(key))!)).toEqual({ ...JSON.parse(expired), renewing: await db.get(lock) });
      if (outcome === "logout") expect((await logout(marker)).status).toBe(200);
      else {
        expect(await db.del(lock)).toBe(1);
        if (outcome === "successor") {
          await db.set(key, JSON.stringify({ ...JSON.parse(expired), accessToken: bearer("winner"),
            refreshToken: "winner", accessExpires: Date.now() + 30_000 }), { EX: 60 });
        }
      }
      release();
      expect(await pending).toBe(outcome === "successor" ? bearer("winner") : null);
      expect(await db.exists(key)).toBe(outcome === "successor" ? 1 : 0);
      expect(await db.exists(lock)).toBe(0);
      expect(revoked).toEqual(outcome === "successor" ? [] : outcome === "logout" ? ["previous", "rotated"] : ["rotated"]);
      expect(provider).toHaveBeenCalledTimes(2 + revoked.length);
    } finally { release(); await cleanup(); }
  }
);

it.skipIf(!url).each([0, 1])("TC-SES-007-A does not return a grant received %i ms past the login deadline", async offset => {
  const { db, key, lock, config, request, expired, cleanup } = await hostedFixture();
  const deadline = JSON.parse(expired).expires;
  // The server reaches the deadline while Redis still holds the reservation.
  // Never change the clock of the Redis container or depend on a real sleep.
  const clock = vi.spyOn(Date, "now").mockReturnValue(deadline - 1);
  const provider = vi.fn().mockImplementationOnce(async () => {
    clock.mockReturnValue(deadline + offset);
    return Response.json({ access_token: "too-late", refresh_token: "replacement", expires_in: 60 });
  }).mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", provider);
  try {
    await db.set(key, expired, { EX: 60 });
    expect(await sessionAccessToken(config, request)).toBeNull();
    expect(await db.exists(key)).toBe(0);
    expect(await db.exists(lock)).toBe(0);
    expect(await sessionAccessToken(config, request)).toBeNull();
    expect(provider).toHaveBeenCalledTimes(2);
    expect(provider.mock.calls[1][0]).toMatch(/\/logout$/);
    expect(provider.mock.calls[1][1].body.get("refresh_token")).toBe("replacement");
  } finally { clock.mockRestore(); await cleanup(); }
});

it.skipIf(!url).each([5, 60])("TC-SES-006-A renewal honours the earlier exact deadline in Redis (%i s grant)", async lifetime => {
  const { db, key, config, request, expired, cleanup } = await hostedFixture();
  const deadline = JSON.parse(expired).expires;
  const now = deadline - 10_321;
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(
    Response.json({ access_token: bearer("fresh"), refresh_token: "replacement", expires_in: 60, refresh_expires_in: lifetime }))
    .mockResolvedValueOnce(member()));
  try {
    await db.set(key, expired, { EX: 60 });
    expect(await sessionAccessToken(config, request)).toBe(bearer("fresh"));
    const expiry = Math.min(deadline, now + lifetime * 1000);
    expect(await db.pExpireTime(key)).toBe(expiry);
    expect(JSON.parse((await db.get(key))!).expires).toBe(expiry);
  } finally { clock.mockRestore(); await cleanup(); }
});

it.skipIf(!url)("TC-SES-006-A serializes concurrent refreshes and prevents a late refresh restoring a logged-out Redis session", async () => {
  const { db, key, lock, config, marker, other, cookie, request, logout, expired, cleanup } = await hostedFixture();
  let refreshed = 0;
  const revoked: string[] = [];
  let release: (() => void) | undefined;
  const provider = vi.fn(async (uri: string, init: {body: URLSearchParams}) => {
    if (uri.endsWith("/auth/me")) return member();
    if (uri.endsWith("/logout")) {
      revoked.push(init.body.get("refresh_token")!);
      return new Response(null, {status:204});
    }
    refreshed++;
    await new Promise<void>(resolve => { release = resolve; });
    return Response.json({ access_token: bearer("fresh"), refresh_token:"rotated", expires_in:30, refresh_expires_in:60 });
  });
  vi.stubGlobal("fetch", provider);
  try {
    // Simulate a cold replica, independent of the shared client in earlier tests.
    vi.resetModules();
    const cold = await import("./member-auth");
    await expect(cold.sessionAccessToken({ ...config, redisUrl: "redis://127.0.0.1:1" }, request)).rejects.toThrow();
    expect(provider).not.toHaveBeenCalled();
    await db.set(key,expired,{EX:60});
    for (const headers of [new Headers({ cookie }), new Headers({ cookie, [CONFIRMED_LOGIN_HEADER]: other })]) {
      expect(await sessionAccessToken(config, new NextRequest(request.url, { headers }))).toBeNull();
    }
    expect(provider).not.toHaveBeenCalled();
    const reads = Promise.all(Array.from({ length: 6 }, () => sessionAccessToken(config,request)));
    await vi.waitFor(() => expect(refreshed).toBe(1));
    expect((await logout(other)).status).toBe(401);
    expect(JSON.parse((await db.get(key))!)).toMatchObject({ ...JSON.parse(expired), renewing: await db.get(lock) });
    release!();
    expect(await reads).toEqual(Array(6).fill(bearer("fresh")));
    expect(refreshed).toBe(1);
    expect(await sessionAccessToken(config, request)).toBe(bearer("fresh"));
    expect(provider.mock.calls.filter(([uri]) => uri.endsWith("/auth/me"))).toHaveLength(1);
    const afterRefresh = await logout(marker);
    expect(afterRefresh.status).toBe(200);
    expect(afterRefresh.headers.has("Set-Cookie")).toBe(false);
    expect((await logout(marker)).status).toBe(401);
    expect(revoked).toEqual(["rotated"]);

    await db.set(key,expired,{EX:60});
    const pending = sessionAccessToken(config,request);
    await vi.waitFor(() => expect(refreshed).toBe(2));
    expect((await logout(marker)).status).toBe(200);
    release!();
    expect(await pending).toBeNull();
    expect(revoked).toEqual(["rotated", "previous", "rotated"]);
    expect(await sessionAccessToken(config,request)).toBeNull();
    expect(await db.exists(key)).toBe(0);
  } finally { await cleanup(); }
});

it.skipIf(!url).each(["lost reply", "invalid grant", "issuer unavailable", "empty reply", "connection reset"])(
  "TC-SES-007-A retires the matching hosted grant before another reader can replay it (%s)", async failure => {
    const { db, key, lock, config, request, expired, cleanup } = await hostedFixture();
    const provider = vi.fn(async () => {
      if (failure === "lost reply") throw new Error("offline");
      if (failure === "connection reset") throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
      if (failure === "empty reply") return Response.json({});
      return new Response(null, { status: failure === "invalid grant" ? 400 : 503 });
    });
    vi.stubGlobal("fetch", provider);
    try {
      await db.set(key, expired, { EX: 60 });
      const reads = Array.from({ length: 6 }, () => sessionAccessToken(config, request));
      expect(await Promise.all(reads)).toEqual(Array(6).fill(null));
      expect(provider).toHaveBeenCalledTimes(1);
      expect(await db.exists(key)).toBe(0);
      expect(await db.exists(lock)).toBe(0);
    } finally { await cleanup(); }
  }
);

it.skipIf(!url).each(["late success", "lost reply", "incomplete reply"])(
  "TC-SES-007-A a previous worker cannot invalidate the committed rotation after lease loss (%s)", async outcome => {
    const { db, key, lock, config, request, expired, cleanup } = await hostedFixture();
    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    const reply = (token: string) => Response.json({ access_token: bearer(token), refresh_token: token + "-refresh", expires_in: 30 });
    const provider = vi.fn().mockImplementationOnce(async () => {
      await delayed;
      if (outcome === "lost reply") throw new Error("offline");
      if (outcome === "incomplete reply") return Response.json({ refresh_token: "late" });
      return reply("late");
    }).mockResolvedValueOnce(reply("winner")).mockResolvedValueOnce(member());
    vi.stubGlobal("fetch", provider);
    try {
      await db.set(key, expired, { EX: 60 });
      const first = sessionAccessToken(config, request);
      await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(1));
      // A different grant was already installed while the stale worker slept.
      expect(await db.del(lock)).toBe(1);
      await db.set(key, JSON.stringify({ ...JSON.parse(expired), refreshToken: "independent" }), { EX: 60 });
      expect(await sessionAccessToken(config, request)).toBe(bearer("winner"));
      release();
      expect(await first).toBe(bearer("winner"));
      expect(await sessionAccessToken(config, request)).toBe(bearer("winner"));
      expect(provider).toHaveBeenCalledTimes(3);
      expect(provider.mock.calls[2][0]).toMatch(/\/auth\/me$/);
    } finally { release(); await cleanup(); }
  }
);

it.skipIf(!url).each(["lost reply", "accepted only"])("TC-SES-007-A a refused exchange allows local logout despite an unconfirmed response (%s)", async outcome => {
  const { db, key, config, request, marker, logout, expired, cleanup } = await hostedFixture();
  const provider = vi.fn().mockResolvedValueOnce(new Response(null, { status: 429 }));
  if (outcome === "lost reply") provider.mockRejectedValueOnce(new Error("offline"));
  else provider.mockResolvedValueOnce(new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", provider);
  try {
    await db.set(key, expired, { EX: 60 });
    await expect(sessionAccessToken(config, request)).rejects.toThrow();
    expect(await db.get(key)).toBe(expired);
    const reply = await logout(marker);
    expect(reply.status).toBe(503);
    expect(reply.headers.has("Set-Cookie")).toBe(false);
    expect(await reply.json()).toEqual({ code: "LOGOUT_UNCONFIRMED" });
    expect(await sessionAccessToken(config, request)).toBeNull();
    expect((await logout(marker)).status).toBe(401);
    expect(provider).toHaveBeenCalledTimes(2);
    expect(provider.mock.calls[1][1].body.get("refresh_token")).toBe("previous");
  } finally { await cleanup(); }
});

it.skipIf(!url).each(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"])(
  "TC-SES-007-A retains the hosted grant for retry after a pre-exchange connection failure (%s)", async code => {
    const { db, key, lock, config, request, expired, cleanup } = await hostedFixture();
    vi.stubEnv("WEB_AUTH_ORIGIN", config.origin);
    vi.stubEnv("WEB_AUTH_ISSUER", config.issuer);
    vi.stubEnv("WEB_AUTH_INTERNAL_ISSUER", config.internalIssuer);
    vi.stubEnv("WEB_AUTH_CLIENT_SECRET", config.secret);
    vi.stubEnv("WEB_AUTH_REDIS_URL", config.redisUrl);
    const provider = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code } }))
      .mockResolvedValueOnce(Response.json({ refresh_token: "next", access_token: bearer("new"), expires_in: 30 }))
      .mockResolvedValueOnce(member());
    vi.stubGlobal("fetch", provider);
    try {
      await db.set(key, expired, { EX: 60 });
      const unavailable = await GET(request, { params: Promise.resolve({ path: ["jobs", "discover"] }) });
      expect(unavailable.status).toBe(503);
      expect(await db.get(key)).toBe(expired);
      expect(await db.exists(lock)).toBe(0);
      expect(await sessionAccessToken(config, request)).toBe(bearer("new"));
      expect(provider).toHaveBeenCalledTimes(3);
      expect(provider.mock.calls[2][0]).toMatch(/\/auth\/me$/);
      expect(provider.mock.calls[1][1].body.get("refresh_token")).toBe("previous");
    } finally { await cleanup(); }
  }
);

it.skipIf(!url).each(["late success", "lost reply", "incomplete reply"])(
  "TC-SES-007-A fences a previous worker while its successor is exchanging a different grant (%s)", async outcome => {
    const { db, key, lock, config, request, expired, cleanup } = await hostedFixture();
    let releaseFirst!: () => void, releaseSecond!: () => void;
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const secondGate = new Promise<void>(resolve => { releaseSecond = resolve; });
    const provider = vi.fn().mockImplementationOnce(async () => {
      await firstGate;
      if (outcome === "lost reply") throw new Error("offline");
      if (outcome === "incomplete reply") return Response.json({ refresh_token: "late" });
      return Response.json({ access_token: "stale", refresh_token: "late", expires_in: 30 });
    }).mockImplementationOnce(async () => {
      await secondGate;
      return Response.json({ access_token: bearer("winner"), refresh_token: "next", expires_in: 30 });
    }).mockResolvedValueOnce(member());
    vi.stubGlobal("fetch", provider);
    try {
      await db.set(key, expired, { EX: 60 });
      const first = sessionAccessToken(config, request);
      await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(1));
      expect(await db.del(lock)).toBe(1);
      await db.set(key, JSON.stringify({ ...JSON.parse(expired), refreshToken: "independent" }), { EX: 60 });
      const second = sessionAccessToken(config, request);
      await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(2));
      const owner = await db.get(lock);
      expect(owner).toBeTruthy();
      releaseFirst();
      await expect(first).rejects.toThrow("Member session refresh is busy.");
      expect(JSON.parse((await db.get(key))!)).toMatchObject({ refreshToken: "independent", renewing: owner });
      expect(await db.get(lock)).toBe(owner);
      releaseSecond();
      expect(await second).toBe(bearer("winner"));
      expect(await sessionAccessToken(config, request)).toBe(bearer("winner"));
      expect(provider).toHaveBeenCalledTimes(3);
      expect(provider.mock.calls[2][0]).toMatch(/\/auth\/me$/);
    } finally { releaseFirst(); releaseSecond(); await cleanup(); }
  }
);

it.skipIf(!url).each(["missing access", "missing lifetime", "concurrent logout"])(
  "TC-SES-007-A cleans up the replacement in an unusable 200 grant (%s)", async outcome => {
    const { db, key, config, request, marker, logout, expired, cleanup } = await hostedFixture();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const provider = vi.fn().mockImplementationOnce(async () => {
      await gate;
      return Response.json({ refresh_token: "orphan", access_token: outcome === "missing lifetime" ? "new" : undefined });
    }).mockImplementation(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", provider);
    try {
      await db.set(key, expired, { EX: 60 });
      const first = sessionAccessToken(config, request);
      await vi.waitFor(() => expect(provider).toHaveBeenCalledTimes(1));
      if (outcome === "concurrent logout") expect((await logout(marker)).status).toBe(200);
      release();
      expect(await first).toBeNull();
      expect(await db.exists(key)).toBe(0);
      expect(await sessionAccessToken(config, request)).toBeNull();
      const revocations = provider.mock.calls.slice(1).map(([uri, init]) => {
        expect(uri).toMatch(/\/logout$/);
        return init.body.get("refresh_token");
      });
      expect(revocations).toEqual(outcome === "concurrent logout" ? ["previous", "orphan"] : ["orphan"]);
    } finally { release(); await cleanup(); }
  }
);

for (const arrival of ["before", "after"] as const) {
  it.skipIf(!url).each(["lost reply", "late success", "incomplete reply"])(
    `TC-SES-007-A never exchanges an abandoned grant twice when the next read arrives ${arrival} settlement (%s)`,
    async outcome => {
      const { db, key, lock, config, request, expired, cleanup } = await hostedFixture();
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const provider = vi.fn(async (uri: string) => {
        if (uri.endsWith("/logout")) return new Response(null, { status: 204 });
        await gate;
        if (outcome === "lost reply") throw new Error("offline");
        if (outcome === "incomplete reply") return Response.json({ refresh_token: "orphan" });
        return Response.json({ refresh_token: "orphan", access_token: "late", expires_in: 60 });
      });
      vi.stubGlobal("fetch", provider);
      try {
        await db.set(key, expired, { EX: 60 });
        const first = sessionAccessToken(config, request);
        await vi.waitFor(() => expect(provider).toHaveBeenCalledOnce());
        expect(await db.del(lock)).toBe(1);
        if (arrival === "before") expect(await sessionAccessToken(config, request)).toBeNull();
        release();
        expect(await first).toBeNull();
        expect(await sessionAccessToken(config, request)).toBeNull();
        expect(await db.exists(key)).toBe(0);
        expect(await db.exists(lock)).toBe(0);
        const paths = provider.mock.calls.map(([uri]) => new URL(uri).pathname.split("/").pop());
        expect(paths).toEqual(outcome === "lost reply" ? ["token"] : ["token", "logout"]);
      } finally { release(); await cleanup(); }
    }
  );
}
