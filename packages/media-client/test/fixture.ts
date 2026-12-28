// Unary protobuf response with a terminal gRPC-Web trailer. Keep client fixtures
// on the same transport as the API so failed or truncated calls cannot look empty.
export function rpcResponse(fields: number[], status = "0"): Response {
  const trailer = new TextEncoder().encode(`grpc-status: ${status}\r\n`);
  const result = new Uint8Array(10 + fields.length + trailer.length);
  const view = new DataView(result.buffer);
  view.setUint32(1, fields.length);
  result.set(fields, 5);
  result[5 + fields.length] = 0x80;
  view.setUint32(6 + fields.length, trailer.length);
  result.set(trailer, 10 + fields.length);
  return new Response(result, { headers: { "Content-Type": "application/grpc-web+proto" } });
}

const id = [...new TextEncoder().encode("media-1")];

export const videoTooLongRejection = {
  state: "rejected",
  rejectionReasonCode: "technical_video_too_long",
  rejectionMessage: "This video is longer than 60 seconds. Trim it to 60 seconds or less and upload it again.",
  appealEligible: false
} as const;

export function rpcTicket() {
  const url = [...new TextEncoder().encode("https://media.test/upload")];
  return rpcResponse([10, url.length, ...url, 34, id.length, ...id]);
}

export function rpcPage(limit: number) {
  return rpcResponse([16, limit]);
}

export function rpcAsset(state: "approved" | "rejected", kind: "image" | "video", purpose: "profile" | "job") {
  return rpcResponse([10, id.length, ...id, 40, kind === "image" ? 1 : 2, 48, purpose === "profile" ? 1 : 2,
    96, state === "approved" ? 5 : 6]);
}
