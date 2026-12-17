import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "../../app/api/member/[...path]/route";

vi.mock("@/lib/server/member-auth", async () => ({
  apiFetch: (await vi.importActual<typeof import("./member-auth")>("./member-auth")).apiFetch,
  memberAuthConfig: () => ({ origin: "https://member.example" }),
  sessionAccessToken: async () => "session-token"
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
