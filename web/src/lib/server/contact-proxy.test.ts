import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "../../app/api/member/[...path]/route";
import { CONFIRMED_LOGIN_HEADER } from "../member-session";

vi.mock("@/lib/server/member-auth", async () => ({
  apiFetch: (await vi.importActual<typeof import("./member-auth")>("./member-auth")).apiFetch,
  memberAuthConfig: () => ({ origin: "https://member.example" }),
  sessionAccessToken: async (...args: unknown[]) =>
    args[2] === undefined || args[2] === "confirmed" ? "session-token" : null
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each(["people/block", "safety/reports"])("forwards %s only for a confirmed login with the retry key", async path => {
  vi.stubEnv("WEB_AUTH_API_URL", "https://api.example/api");
  const send = vi.fn().mockResolvedValue(Response.json({}));
  vi.stubGlobal("fetch", send);
  const target = "https://member.example/api/member/" + path;
  const context = { params: Promise.resolve({ path: path.split("/") }) };
  const headers = new Headers({ Origin: "https://member.example", "Idempotency-Key": "same-key", "X-Report-Cursor": "other" });
  expect((await GET(new NextRequest(target), context)).status).toBe(path === "people/block" ? 404 : 401);
  expect((await POST(new NextRequest(target, { method: "POST", headers }), context)).status).toBe(401);
  headers.set(CONFIRMED_LOGIN_HEADER, "other-login");
  expect((await POST(new NextRequest(target, { method: "POST", headers }), context)).status).toBe(401);
  expect(send).not.toHaveBeenCalled();
  headers.set(CONFIRMED_LOGIN_HEADER, "confirmed");
  const reply = await POST(new NextRequest(target, { method: "POST", headers, body: "{}" }), context);
  expect(reply.headers.get("Cache-Control")).toBe("no-store");
  const [url, init] = send.mock.calls[0];
  expect(url).toBe("https://api.example/api/" + path);
  expect(init.headers.get("Authorization")).toBe("Bearer session-token");
  expect(init.headers.get("Idempotency-Key")).toBe("same-key");
  expect(init.headers.has("X-Report-Cursor")).toBe(false);
  expect(init.headers.has(CONFIRMED_LOGIN_HEADER)).toBe(false);
});

it("TC-HLP-004-A confirms the reporting session and keeps receipt paging out of URLs", async () => {
  vi.stubEnv("WEB_AUTH_API_URL", "https://api.example/api");
  const send = vi.fn().mockResolvedValue(Response.json({ items: [], nextCursor: null }));
  vi.stubGlobal("fetch", send);
  const target = "https://member.example/api/member/safety/reports";
  const context = { params: Promise.resolve({ path: ["safety", "reports"] }) };
  const headers = new Headers({ [CONFIRMED_LOGIN_HEADER]: "wrong", "X-Report-Cursor": "page",
    Authorization: "Bearer browser-token" });
  expect((await GET(new NextRequest(target, { headers }), context)).status).toBe(401);
  headers.set(CONFIRMED_LOGIN_HEADER, "confirmed");
  expect((await GET(new NextRequest(target + "?cursor=page", { headers }), context)).status).toBe(404);
  const result = await GET(new NextRequest(target, { headers }), context);
  expect(send).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[0];
  expect(url).toBe("https://api.example/api/safety/reports");
  expect(init.method).toBe("GET");
  expect(init.cache).toBe("no-store");
  expect(init.headers.get("X-Report-Cursor")).toBe("page");
  expect(init.headers.get("Authorization")).toBe("Bearer session-token");
  expect(init.headers.has(CONFIRMED_LOGIN_HEADER)).toBe(false);
  expect(result.headers.get("Cache-Control")).toBe("no-store");
});

it("forwards contact decisions with the original action key and the server session token", async () => {
  vi.stubEnv("WEB_AUTH_API_URL", "https://api.example/api");
  const upstream = vi.fn().mockResolvedValue(Response.json({ message: "Request resolved." }, { status: 409 }));
  vi.stubGlobal("fetch", upstream);
  const key = "1797420000.11111111-2222-4333-8444-555555555555";
  const request = new NextRequest("https://member.example/api/member/consent/request/withdraw", {
    method: "POST",
    headers: {
      Origin: "https://member.example",
      Authorization: "Bearer browser-token",
      "Idempotency-Key": key,
      "Content-Type": "application/json"
    },
    body: "{}"
  });
  const reply = await POST(request, { params: Promise.resolve({ path: ["consent", "request", "withdraw"] }) });
  expect(reply.status).toBe(409);
  expect(reply.headers.get("Cache-Control")).toBe("no-store");
  expect(await reply.json()).toEqual({ message: "Request resolved." });
  const [url, init] = upstream.mock.calls[0];
  expect(url).toBe("https://api.example/api/consent/request/withdraw");
  expect(init.headers.get("Authorization")).toBe("Bearer session-token");
  expect(init.headers.get("Idempotency-Key")).toBe(key);
  expect(await new Response(init.body).text()).toBe("{}");
});

it("limits private receipt retrieval to the confirmed login and a single case", async () => {
  vi.stubEnv("WEB_AUTH_API_URL", "https://api.example/api");
  const send = vi.fn().mockResolvedValue(Response.json({ status: "received" }));
  vi.stubGlobal("fetch", send);
  const path = ["safety", "reports", "0810ed3f-ba95-4388-aa46-39d42601da08"];
  const target = "https://member.example/api/member/" + path.join("/");
  const context = { params: Promise.resolve({ path }) };
  const headers = new Headers({ Origin: "https://member.example", [CONFIRMED_LOGIN_HEADER]: "confirmed",
    "X-Report-Cursor": "other" });
  expect((await GET(new NextRequest(target), context)).status).toBe(401);
  expect((await POST(new NextRequest(target, { method: "POST", headers }), context)).status).toBe(404);
  expect((await GET(new NextRequest(target, { headers }), {
    params: Promise.resolve({ path: ["safety", "reports", "all"] }),
  })).status).toBe(404);
  const result = await GET(new NextRequest(target, { headers }), context);
  expect(result.status).toBe(200);
  expect(result.headers.get("Cache-Control")).toBe("no-store");
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][1].headers.has("X-Report-Cursor")).toBe(false);
});
