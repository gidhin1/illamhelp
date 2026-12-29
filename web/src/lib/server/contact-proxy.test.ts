import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, PATCH, POST } from "../../app/api/member/[...path]/route";
import { CONFIRMED_LOGIN_HEADER, WEB_SESSION_MARKER } from "../member-session";

const origin = "https://member.example";
const id = "x".repeat(43);
const marker = "a".repeat(43);
const cookies = `illamhelp_member_session=${id}; ${WEB_SESSION_MARKER}=${marker}`;
const previousMarker = "b".repeat(43);

// Keep the real login confirmation and forwarding logic in every route test.
vi.mock("redis", () => ({
  createClient: () => ({
    connect: async () => undefined,
    on: vi.fn(),
    get: async (key: string) => key === "illamhelp:web:session:" + id ? JSON.stringify({
      marker, accessToken: "session-token", expires: Date.now() + 60_000, accessExpires: Date.now() + 30_000
    }) : null
  })
}));

beforeEach(() => {
  vi.stubEnv("WEB_AUTH_ORIGIN", origin);
  vi.stubEnv("WEB_AUTH_ISSUER", "https://identity.example");
  vi.stubEnv("WEB_AUTH_REDIS_URL", "redis://localhost");
  vi.stubEnv("WEB_AUTH_CLIENT_SECRET", "test-client");
  vi.stubEnv("WEB_AUTH_API_URL", "https://api.example/api");
  vi.stubEnv("WEB_AUTH_MEDIA_URL", "https://media.example");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([
  ["GET", "auth/me"],
  ["GET", "auth/member-onboarding"],
  ["POST", "auth/member-onboarding"],
  ["GET", "profiles/me"],
  ["GET", "profiles/." + "x".repeat(62) + "-"],
  ["PATCH", "profiles/me"],
  ["POST", "media.MediaService/ListMyMedia"],
  ["POST", "media.MediaService/CompleteUpload"]
])("TC-SES-005-B binds %s %s to the page login and checks the origin", async (method, path) => {
  const media = path.startsWith("media.");
  const send = vi.fn().mockResolvedValue(Response.json({}, { headers: { "Set-Cookie": "unexpected=upstream" } }));
  vi.stubGlobal("fetch", send);
  const context = { params: Promise.resolve({ path: path.split("/") }) };
  const headers = new Headers({ Cookie: cookies, Origin: origin, Authorization: "Bearer stale" });
  if (media) headers.set("X-Grpc-Web", "1");
  const call = () => {
    const handle = method === "POST" ? POST : method === "PATCH" ? PATCH : GET;
    return handle(new NextRequest(origin + "/api/member/" + path, { method, headers }), context);
  };
  expect((await call()).status).toBe(401);
  headers.set(CONFIRMED_LOGIN_HEADER, previousMarker);
  expect((await call()).status).toBe(401);
  headers.set(CONFIRMED_LOGIN_HEADER, marker);
  headers.delete("Cookie");
  expect((await call()).status).toBe(401);
  headers.set("Cookie", cookies);
  headers.set("Origin", "https://other.example");
  expect((await call()).status).toBe(403);
  headers.delete("Origin");
  if (method !== "GET") {
    expect((await call()).status).toBe(403);
    headers.set("Origin", origin);
  }
  expect(send).not.toHaveBeenCalled();
  const reply = await call();
  expect(reply.status).toBe(200);
  expect(reply.headers.get("Cache-Control")).toBe("no-store");
  expect(reply.headers.has("Set-Cookie")).toBe(false);
  expect(send).toHaveBeenCalledTimes(1);
  const [url, init] = send.mock.calls[0];
  expect(url).toBe((media ? "https://media.example/" : "https://api.example/api/") + path);
  expect(init.method).toBe(method);
  expect(init.cache).toBe("no-store");
  expect(init.headers.get("Authorization")).toBe("Bearer session-token");
  expect(init.headers.has("Cookie")).toBe(false);
  expect(init.headers.has(CONFIRMED_LOGIN_HEADER)).toBe(false);
  if (media) expect(init.headers.get("X-Grpc-Web")).toBe("1");
});

it.each(["people/block", "safety/reports"])("forwards %s only for a confirmed login with the retry key", async path => {
  const send = vi.fn().mockResolvedValue(Response.json({}));
  vi.stubGlobal("fetch", send);
  const target = "https://member.example/api/member/" + path;
  const context = { params: Promise.resolve({ path: path.split("/") }) };
  const headers = new Headers({ Cookie: cookies, Origin: origin, "Idempotency-Key": "same-key", "X-Report-Cursor": "other" });
  expect((await GET(new NextRequest(target), context)).status).toBe(path === "people/block" ? 404 : 401);
  expect((await POST(new NextRequest(target, { method: "POST", headers }), context)).status).toBe(401);
  headers.set(CONFIRMED_LOGIN_HEADER, previousMarker);
  expect((await POST(new NextRequest(target, { method: "POST", headers }), context)).status).toBe(401);
  expect(send).not.toHaveBeenCalled();
  headers.set(CONFIRMED_LOGIN_HEADER, marker);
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
  const send = vi.fn().mockResolvedValue(Response.json({ items: [], nextCursor: null }));
  vi.stubGlobal("fetch", send);
  const target = "https://member.example/api/member/safety/reports";
  const context = { params: Promise.resolve({ path: ["safety", "reports"] }) };
  const headers = new Headers({ Cookie: cookies, [CONFIRMED_LOGIN_HEADER]: previousMarker, "X-Report-Cursor": "page",
    Authorization: "Bearer browser-token" });
  expect((await GET(new NextRequest(target, { headers }), context)).status).toBe(401);
  headers.set(CONFIRMED_LOGIN_HEADER, marker);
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
  const upstream = vi.fn().mockResolvedValue(Response.json({ message: "Request resolved." }, { status: 409 }));
  vi.stubGlobal("fetch", upstream);
  const key = "1797420000.11111111-2222-4333-8444-555555555555";
  const request = new NextRequest("https://member.example/api/member/consent/request/withdraw", {
    method: "POST",
    headers: {
      Cookie: cookies,
      Origin: origin,
      [CONFIRMED_LOGIN_HEADER]: marker,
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
  const send = vi.fn().mockResolvedValue(Response.json({ status: "received" }));
  vi.stubGlobal("fetch", send);
  const path = ["safety", "reports", "0810ed3f-ba95-4388-aa46-39d42601da08"];
  const target = "https://member.example/api/member/" + path.join("/");
  const context = { params: Promise.resolve({ path }) };
  const headers = new Headers({ Cookie: cookies, Origin: origin, [CONFIRMED_LOGIN_HEADER]: marker,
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

it.each(["profiles/.", "profiles/..", "profiles/.a ", "profiles/.abc/extra", "jobs/.abc", "profiles/." + "x".repeat(64)])(
  "TC-IDN-004-A refuses malformed or out-of-scope dotted paths %s", async path => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    const context = { params: Promise.resolve({ path: path.split("/") }) };
    const headers = { Cookie: cookies, Origin: origin, [CONFIRMED_LOGIN_HEADER]: marker };
    const response = await GET(new NextRequest(origin + "/api/member/" + path, { headers }), context);
    expect(response.status).toBe(404);
    expect(send).not.toHaveBeenCalled();
  }
);
