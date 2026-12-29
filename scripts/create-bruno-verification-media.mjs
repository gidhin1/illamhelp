import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const grpc = require("../.tools/bruno/node_modules/@grpc/grpc-js");
const protoLoader = require("../.tools/bruno/node_modules/@grpc/proto-loader");

const accessToken = process.env.PROVIDER_ACCESS_TOKEN;
if (!accessToken) {
  throw new Error("PROVIDER_ACCESS_TOKEN is required");
}

const protoPath = fileURLToPath(new URL("../api-java/src/main/protobuf/media/media.proto", import.meta.url));
const packageDefinition = protoLoader.loadSync(protoPath, {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true
});
const proto = grpc.loadPackageDefinition(packageDefinition);
const MediaService = proto.media.MediaService;
const client = new MediaService("localhost:9090", grpc.credentials.createInsecure());

function metadata() {
  const md = new grpc.Metadata();
  md.set("authorization", `Bearer ${accessToken}`);
  return md;
}

function unary(method, payload, deadline = Date.now() + 15_000) {
  return new Promise((resolvePromise, rejectPromise) => {
    client[method](payload, metadata(), { deadline }, (error, response) => {
      if (error) {
        rejectPromise(error);
        return;
      }
      resolvePromise(response);
    });
  });
}

try {
  const body = await readFile(new URL("../tests/playwright/fixtures/verification-document.png", import.meta.url));
  const ticket = await unary("CreateUploadTicket", {
    kind: "MEDIA_KIND_IMAGE",
    content_type: "image/png",
    file_size_bytes: body.length,
    checksum_sha256: createHash("sha256").update(body).digest("hex"),
    original_file_name: "verification-document.png",
    purpose: "MEDIA_PURPOSE_VERIFICATION_DOCUMENT"
  });

  const requiredHeaders = ticket.required_headers ?? {};
  const uploadResponse = await fetch(ticket.upload_url, {
    method: "PUT",
    headers: requiredHeaders,
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    body
  });
  await uploadResponse.body?.cancel();
  if (!uploadResponse.ok) {
    throw new Error(`Media fixture upload failed with HTTP ${uploadResponse.status}`);
  }

  const etag = uploadResponse.headers.get("etag")?.replaceAll("\"", "");
  await unary("CompleteUpload", {
    media_id: ticket.media_id,
    ...(etag ? { etag } : {})
  });

  const page = await unary("ListVerificationDocuments", {
    limit: 50
  });
  let found = (page.items ?? []).find((item) => item.id === ticket.media_id);
  if (!found) {
    throw new Error(`Created media ${ticket.media_id} was not returned by ListVerificationDocuments`);
  }

  // Approving an identity requires the private, screened copy. Never submit an
  // unscanned upload or bypass the worker when a local scanner is unavailable.
  const deadline = Date.now() + 120_000;
  while (found?.state !== "MEDIA_STATE_APPROVED") {
    if (!found || found.state === "MEDIA_STATE_REJECTED" || Date.now() >= deadline) {
      throw new Error("Verification fixture failed screening or timed out. Check the local moderation worker and scanners.");
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
    const documents = await unary("ListVerificationDocuments", { limit: 50 }, deadline);
    found = (documents.items ?? []).find(item => item.id === ticket.media_id);
  }
  process.stdout.write(ticket.media_id);
} finally {
  client.close();
}
