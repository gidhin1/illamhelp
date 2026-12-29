import { describe, expect, it, vi } from "vitest";
import { createMediaClient } from "../src/index";
import { rpcAsset, rpcPage, rpcResponse, videoTooLongRejection } from "./fixture";

describe("gRPC-Web media contract", () => {
  it("TC-SCR-041-A cancels a stalled dashboard read without expiring staff access", async () => {
    const expire = vi.fn();
    const controller = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>((_, init) => new Promise((_, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("private transport detail")));
    }));
    const client = createMediaClient({ fetchImpl, captureExpiry: () => expire });
    const pending = client.listModerationQueue("token", { signal: controller.signal, limit: 5 });
    expect(fetchImpl.mock.calls[0][1]?.signal).toBe(controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ statusCode: 503 });
    expect(expire).not.toHaveBeenCalled();
  });

  it("TC-SES-007-A calls the request's expiry callback on gRPC 16 headers and ignores denial or outage", async () => {
    const expire = vi.fn();
    const captureExpiry = vi.fn(() => expire);
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { headers: { "grpc-status": "16" } }))
      .mockResolvedValueOnce(new Response(null, { headers: { "grpc-status": "7" } }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const client = createMediaClient({ fetchImpl, captureExpiry });
    await expect(client.listMyMediaPage("token")).rejects.toMatchObject({ statusCode: 401 });
    expect(captureExpiry).toHaveBeenCalledExactlyOnceWith("token");
    expect(expire).toHaveBeenCalledExactlyOnceWith();
    await expect(client.listMyMediaPage("token")).rejects.toMatchObject({ statusCode: 403 });
    await expect(client.listMyMediaPage("token")).rejects.toMatchObject({ statusCode: 503 });
    expect(expire).toHaveBeenCalledTimes(1);
  });

  it.each([[6, 409], [8, 429], [14, 503]])("preserves media service status %i as HTTP %i", async (grpcStatus, statusCode) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, {
      headers: { "grpc-status": String(grpcStatus), "grpc-message": "Try%20again" }
    }));
    const client = createMediaClient({ baseUrl: "http://media.test", fetchImpl });
    await expect(client.completeMediaUpload("upload", {}, "member-token"))
      .rejects.toMatchObject({ grpcStatus, statusCode, message: expect.not.stringContaining("Try again") });
  });

  it("surfaces a trailers-only permission denial from the response headers", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, {
      headers: { "grpc-status": "7", "grpc-message": "Staff%20access%20required" }
    }));
    const client = createMediaClient({ baseUrl: "http://media.test", fetchImpl });

    await expect(client.getModerationDetails("upload", "member-token"))
      .rejects.toMatchObject({ grpcStatus: 7, statusCode: 403, message: "You don’t have permission to access this file." });
  });

  it("encodes staff queue filters and decodes the cursor, count and rows", async () => {
    const page = rpcResponse([
      10, 9, 18, 1, 97, 56, 4, 72, 1, 80, 2, 16, 25,
      26, 4, ...new TextEncoder().encode("next"), 32, 101
    ]);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(page);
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

  it("encodes an explicit playback confirmation alongside the reviewed video digest", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(rpcAsset("approved", "video", "job"));
    const client = createMediaClient({ baseUrl: "http://media.test", fetchImpl });
    const reviewedSha256 = "a".repeat(64);
    await client.reviewMedia("m", { decision: "approved", reviewedSha256, playbackConfirmed: true }, "staff-token");
    expect([...new Uint8Array(fetchImpl.mock.calls[0][1]?.body as ArrayBuffer).slice(5)]).toEqual([
      10, 1, 109, 18, 8, ...new TextEncoder().encode("approved"), 42, 64, ...new TextEncoder().encode(reviewedSha256), 48, 1
    ]);
  });

  it("binds a private preview to its verification request and a decision to the reviewed bytes", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(rpcResponse([10, 9, 10, 1, 100, 40, 1, 48, 3, 96, 4]))
      .mockResolvedValueOnce(rpcAsset("approved", "image", "profile"));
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

  it("TC-MOD-011-A preserves the video duration rejection on a later page of the owner's job history", async () => {
    const code = new TextEncoder().encode(videoTooLongRejection.rejectionReasonCode);
    const message = new TextEncoder().encode(videoTooLongRejection.rejectionMessage);
    const asset = [
      10, 1, 97, 34, 1, 106, 40, 2, 48, 2, 96, 6,
      122, code.length, ...code, 130, 1, message.length, ...message, 136, 1, 0
    ];
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(rpcResponse([16, 50, 26, 1, 98]))
      .mockResolvedValueOnce(rpcResponse([10, 0x80 | (asset.length & 0x7f), asset.length >> 7, ...asset, 16, 50]));
    const client = createMediaClient({ fetchImpl });
    await expect(client.listOwnJobMedia("j", "member-token")).resolves.toMatchObject([{
      id: "a", kind: "video", ...videoTooLongRejection
    }]);
  });

  it("sends a member's appeal and decodes the owner-only eligibility field", async () => {
    const pending = rpcResponse([10, 3, 97, 98, 99, 40, 1, 48, 2, 96, 7, 136, 1, 0]);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(pending);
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
      .rejects.toMatchObject({ grpcStatus: 9, statusCode: 412, message: "This file has changed. Refresh its status before continuing." });
  });

  it("TC-INT-004-A keeps status, suppresses private details and never retries an uncertain review", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("internal stack", { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { headers: { "grpc-status": "13", "grpc-message": "private%20SQL" } }))
      .mockRejectedValueOnce(new Error("https://storage.test/file?signature=private"));
    const client = createMediaClient({ fetchImpl });
    await expect(client.requestMediaReview("m", "token")).rejects.toMatchObject({ statusCode: 403, grpcStatus: 7 });
    for (const statusCode of [500, 503]) {
      await expect(client.requestMediaReview("m", "token")).rejects.toMatchObject({
        statusCode, message: "We couldn’t confirm the result. Refresh to check the file’s status."
      });
    }
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("TC-INT-004-A distinguishes a confirmed empty page from an interrupted or malformed reply", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(rpcPage(50));
    const client = createMediaClient({ fetchImpl });
    await expect(client.listMyMediaPage("user")).resolves.toMatchObject({ items: [], limit: 50 });
    for (const malformed of [
      new Response(null), new Response("{}"), new Response(new Uint8Array([0,0,0,0,2,16,50])),
      new Response(new Uint8Array([0,0,0,0,2,16]), { headers: { "grpc-status": "0" } }),
      rpcResponse([16,128]), rpcResponse([16,50,10,8,10,1]), rpcResponse([16,50], "0bad"),
      rpcResponse([])
    ]) {
      fetchImpl.mockResolvedValueOnce(malformed);
      await expect(client.listMyMediaPage("user")).rejects.toMatchObject({ name: "GrpcWebError" });
    }
  });

  it("TC-INT-005-X rejects omitted, unknown or ambiguous media enums before displaying a file", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const client = createMediaClient({ fetchImpl });
    for (const values of [[40,0,48,2,96,5], [40,3,48,2,96,5], [40,2,48,9,96,5],
      [40,1,48,3,96,9], [40,2,48,1], [40,2,48,1,48,3,96,4]]) {
      fetchImpl.mockResolvedValueOnce(rpcResponse([10,1,97,...values]));
      await expect(client.completeMediaUpload("a", {}, "token")).rejects.toMatchObject({ grpcStatus: 15 });
    }
    // A downloadable record needs an explicit approved state and a URL.
    for (const state of [[], [72,6], [72,9]]) {
      const record = [10,1,97,40,1,48,1,98,1,98,...state];
      fetchImpl.mockResolvedValueOnce(rpcResponse([10, record.length, ...record, 16, 50]));
      await expect(client.listProfileMediaPage("a", "token")).rejects.toMatchObject({ grpcStatus: 15 });
    }
    for (const purpose of [2, 3]) {
      const record = [10,1,97,40,1,48,purpose,72,5,98,1,98];
      fetchImpl.mockResolvedValueOnce(rpcResponse([10, record.length, ...record, 16, 50]));
      await expect(client.listProfileMediaPage("a", "token")).rejects.toMatchObject({ grpcStatus: 15 });
    }
    const approved = [10,1,97,40,2,48,1,72,5,98,1,98];
    fetchImpl.mockResolvedValueOnce(rpcResponse([10, approved.length, ...approved, 16, 50]));
    await expect(client.listProfileMediaPage("a", "token")).resolves.toMatchObject({
      items: [{ id: "a", kind: "video", state: "approved", purpose: "profile" }]
    });
  });
});
