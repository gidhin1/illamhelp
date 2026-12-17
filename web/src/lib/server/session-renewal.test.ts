import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { createClient } from "redis";
import { afterEach, expect, it, vi } from "vitest";
import { endSession, sessionAccessToken } from "./member-auth";

const url = process.env.REDIS_URL;
afterEach(() => vi.unstubAllGlobals());

it.skipIf(!url)("serializes concurrent refreshes and prevents a late refresh restoring a logged-out Redis session", async () => {
  const db = createClient({ url });
  await db.connect();
  const id = randomBytes(32).toString("base64url");
  const key = "illamhelp:web:session:" + id;
  const request = new NextRequest("http://localhost/api/member/jobs/discover", { headers: { cookie: "illamhelp_member_session=" + id } });
  const config = { origin: "http://localhost", issuer: "http://localhost", internalIssuer: "http://localhost",
    redisUrl: url!, secret: "fixture", google: false, facebook: false, reset: false, secure: false };
  const marker = randomBytes(32).toString("base64url");
  const expired = JSON.stringify({ marker, accessToken:"old", refreshToken:"previous", accessExpires:0, expires:Date.now()+60000 });
  let refreshed = 0;
  let release: (() => void) | undefined;
  const provider = vi.fn(async (uri: string) => {
    if (uri.endsWith("/logout")) return new Response(null, {status:204});
    refreshed++;
    await new Promise<void>(resolve => { release = resolve; });
    return Response.json({ access_token:"fresh", refresh_token:"rotated", expires_in:30, refresh_expires_in:60 });
  });
  vi.stubGlobal("fetch", provider);
  try {
    await expect(sessionAccessToken({ ...config, redisUrl: "redis://127.0.0.1:1" }, request)).rejects.toThrow();
    expect(provider).not.toHaveBeenCalled();
    await db.set(key,expired,{EX:60});
    const both = Promise.all([sessionAccessToken(config,request), sessionAccessToken(config,request)]);
    await vi.waitFor(() => expect(refreshed).toBe(1));
    release!();
    expect(await both).toEqual(["fresh","fresh"]);
    expect(refreshed).toBe(1);
    expect(await sessionAccessToken(config, request, marker)).toBe("fresh");
    expect(await sessionAccessToken(config, request, "another-login")).toBeNull();

    await db.set(key,expired,{EX:60});
    const pending = sessionAccessToken(config,request);
    await vi.waitFor(() => expect(refreshed).toBe(2));
    await endSession(config,request);
    release!();
    expect(await pending).toBeNull();
    expect(await sessionAccessToken(config,request)).toBeNull();
    expect(await db.exists(key)).toBe(0);
  } finally { await db.del(key); await db.quit(); }
});
