import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { createClient } from "redis";
import { afterEach, expect, it, vi } from "vitest";
import { endSession, sessionAccessToken } from "./member-auth";
import { CONFIRMED_LOGIN_HEADER } from "../member-session";

const url = process.env.REDIS_URL;
afterEach(() => vi.unstubAllGlobals());

it.skipIf(!url)("serializes concurrent refreshes and prevents a late refresh restoring a logged-out Redis session", async () => {
  const db = createClient({ url });
  await db.connect();
  const id = randomBytes(32).toString("base64url");
  const key = "illamhelp:web:session:" + id;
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
  const expired = JSON.stringify({ marker, accessToken:"old", refreshToken:"previous", accessExpires:0, expires:Date.now()+60000 });
  let refreshed = 0;
  const revoked: string[] = [];
  let release: (() => void) | undefined;
  const provider = vi.fn(async (uri: string, init: {body: URLSearchParams}) => {
    if (uri.endsWith("/logout")) {
      revoked.push(init.body.get("refresh_token")!);
      return new Response(null, {status:204});
    }
    refreshed++;
    await new Promise<void>(resolve => { release = resolve; });
    return Response.json({ access_token:"fresh", refresh_token:"rotated", expires_in:30, refresh_expires_in:60 });
  });
  vi.stubGlobal("fetch", provider);
  try {
    await expect(sessionAccessToken({ ...config, redisUrl: "redis://127.0.0.1:1" }, request)).rejects.toThrow();
    expect(provider).not.toHaveBeenCalled();
    await db.set(key,expired,{EX:60});
    for (const headers of [new Headers({ cookie }), new Headers({ cookie, [CONFIRMED_LOGIN_HEADER]: other })]) {
      expect(await sessionAccessToken(config, new NextRequest(request.url, { headers }))).toBeNull();
    }
    expect(provider).not.toHaveBeenCalled();
    const both = Promise.all([sessionAccessToken(config,request), sessionAccessToken(config,request)]);
    await vi.waitFor(() => expect(refreshed).toBe(1));
    expect((await logout(other)).status).toBe(401);
    expect(await db.get(key)).toBe(expired);
    release!();
    expect(await both).toEqual(["fresh","fresh"]);
    expect(refreshed).toBe(1);
    expect(await sessionAccessToken(config, request)).toBe("fresh");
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
  } finally { await db.del(key); await db.quit(); }
});
