import { describe, expect, it, vi } from "vitest";
import { createMediaClient } from "../src/index";

describe("gRPC-Web media contract", () => {
  it.each([[6, 409], [8, 429], [14, 503]])("preserves media service status %i as HTTP %i", async (grpcStatus, statusCode) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, {
      headers: { "grpc-status": String(grpcStatus), "grpc-message": "Try%20again" }
    }));
    const client = createMediaClient({ baseUrl: "http://media.test", fetchImpl });
    await expect(client.completeMediaUpload("upload", {}, "member-token"))
      .rejects.toMatchObject({ grpcStatus, statusCode, message: "Try again" });
  });

  it("surfaces a trailers-only permission denial from the response headers", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, {
      headers: { "grpc-status": "7", "grpc-message": "Staff%20access%20required" }
    }));
    const client = createMediaClient({ baseUrl: "http://media.test", fetchImpl });

    await expect(client.getModerationDetails("upload", "member-token"))
      .rejects.toMatchObject({ grpcStatus: 7, statusCode: 403, message: "Staff access required" });
  });

  it("encodes staff queue filters and decodes the cursor, count and rows", async () => {
    const page = new Uint8Array([
      0, 0, 0, 0, 15, 10, 3, 18, 1, 97, 16, 25,
      26, 4, ...new TextEncoder().encode("next"), 32, 101
    ]);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(page));
    const client = createMediaClient({ baseUrl: "http://media.test/", fetchImpl });

    await expect(client.listModerationQueue("staff-token", {
      status: "pending", limit: 25, query: "Case 42", newestFirst: true, cursor: "last", purpose: "job"
    })).resolves.toMatchObject({ items: [{ mediaId: "a" }], total: 101, nextCursor: "next", limit: 25 });

    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe("http://media.test/media.AdminMediaService/ListModerationQueue");
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer staff-token");
    const bytes = new Uint8Array(options?.body as ArrayBuffer);
    expect([...bytes]).toEqual([
      0, 0, 0, 0, 33,
      0x12, 7, ...new TextEncoder().encode("pending"), 0x18, 25,
      0x22, 7, ...new TextEncoder().encode("Case 42"), 0x28, 1,
      0x32, 4, ...new TextEncoder().encode("last"), 0x3a, 3, ...new TextEncoder().encode("job")
    ]);
  });

  it("binds a private preview to its verification request and a decision to the reviewed bytes", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({})));
    const client = createMediaClient({ baseUrl: "http://media.test", fetchImpl });
    const checksum = "a".repeat(64);
    await client.getModerationDetails("d", "staff-token", "r");
    await client.reviewMedia("m", { decision: "approved", reviewedSha256: checksum }, "staff-token");
    const bodies = fetchImpl.mock.calls.map(([, options]) => [...new Uint8Array(options?.body as ArrayBuffer).slice(5)]);
    expect(bodies[0]).toEqual([10, 1, 100, 18, 1, 114]);
    expect(bodies[1]).toEqual([
      10, 1, 109, 18, 8, ...new TextEncoder().encode("approved"), 42, 64, ...new TextEncoder().encode(checksum)
    ]);
  });

  it("sends a member's appeal and decodes the owner-only eligibility field", async () => {
    const pending = new Uint8Array([0, 0, 0, 0, 10, 10, 3, 97, 98, 99, 96, 7, 136, 1, 0]);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(pending));
    const client = createMediaClient({ baseUrl: "http://media.test", fetchImpl });

    await expect(client.requestMediaReview("abc", "member-token")).resolves.toMatchObject({
      id: "abc", state: "appeal_pending", appealEligible: false
    });
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe("http://media.test/media.MediaService/RequestMediaReview");
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer member-token");
    expect([...new Uint8Array(options?.body as ArrayBuffer)]).toEqual([0, 0, 0, 0, 5, 10, 3, 97, 98, 99]);
  });

  it("surfaces a failed review from gRPC trailers even when the HTTP status is successful", async () => {
    const trailer = new TextEncoder().encode("grpc-status: 9\r\ngrpc-message: Review%20already%20recorded\r\n");
    const frame = new Uint8Array(5 + trailer.length);
    frame[0] = 0x80;
    new DataView(frame.buffer).setUint32(1, trailer.length);
    frame.set(trailer, 5);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(frame));
    const client = createMediaClient({ baseUrl: "http://media.test", fetchImpl });

    await expect(client.reviewMedia("upload", { decision: "approved", reviewedSha256: "a".repeat(64) }, "staff-token"))
      .rejects.toMatchObject({ grpcStatus: 9, statusCode: 412, message: "Review already recorded" });
  });
});
