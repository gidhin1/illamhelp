import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { createClient } from "redis";
import { afterEach, expect, it, vi } from "vitest";
import { beginLogin, finishLogin } from "./member-auth";
import { WEB_SESSION_MARKER } from "../member-session";

const identity = vi.hoisted(() => vi.fn());
vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(),
  jwtVerify: identity,
  decodeJwt: () => ({ sub: "member" })
}));

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const url = process.env.REDIS_URL;
it.skipIf(!url).each([true, false])(
  "TC-SES-007-A Redis checks the deadline before retiring the previous login (late = %s)",
  async late => {
    const db = createClient({ url });
    await db.connect();
    const origin = "http://localhost";
    const config = { origin, issuer: origin, internalIssuer: origin, redisUrl: url!, secret: "fixture",
      google: true, facebook: false, reset: false, secure: false };
    const previous = randomBytes(32).toString("base64url");
    const key = "illamhelp:web:session:" + previous;
    let replacement: string | undefined;
    try {
      await db.set(key, "previous", { EX: 60 });
      const flow = await beginLogin(config, "google");
      const params = new URL(flow.headers.get("location")!).searchParams;
      const state = params.get("state");
      identity.mockResolvedValue({ payload: { sub: "member", nonce: params.get("nonce") } });
      const provider = vi.fn()
        .mockResolvedValueOnce(Response.json({ access_token: "access", refresh_token: "replacement",
          id_token: "identity", expires_in: 60, refresh_expires_in: 60 }))
        .mockResolvedValueOnce(Response.json({ complete: true }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
      vi.stubGlobal("fetch", provider);
      // Simulate queued work without sleeps. The application still sees time
      // remaining, but Redis has already passed the absolute deadline.
      if (late) vi.spyOn(Date, "now").mockReturnValue(Date.now() - 120_000);
      const result = await finishLogin(config, new NextRequest(
        origin + "/auth/oidc/callback?code=fixture&state=" + state,
        { headers: { Cookie: "illamhelp_member_flow=" + state + "; illamhelp_member_session=" + previous } }
      ));
      replacement = result.cookies.get("illamhelp_member_session")?.value;
      expect(await db.get(key)).toBe(late ? "previous" : null);
      expect(result.cookies.has(WEB_SESSION_MARKER)).toBe(!late);
      if (late) {
        expect(replacement).toBeUndefined();
        expect(result.headers.get("location")).toBe(origin + "/auth/login?signin=retry");
        expect(provider.mock.calls[2][1].body.get("refresh_token")).toBe("replacement");
      } else {
        expect(replacement).toBeTruthy();
        expect(await db.exists("illamhelp:web:session:" + replacement)).toBe(1);
        expect(provider).toHaveBeenCalledTimes(2);
      }
    } finally {
      await db.del(key);
      if (replacement) await db.del("illamhelp:web:session:" + replacement);
      await db.quit();
    }
  }
);
