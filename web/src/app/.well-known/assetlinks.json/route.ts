const packageName = "com.anonymous.illamhelp";
const fingerprint = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;

export function GET(): Response {
  const fingerprints = (process.env.ANDROID_APP_LINK_SHA256_CERT_FINGERPRINTS ?? "")
    .split(",").map((value) => value.trim().toUpperCase()).filter(Boolean);
  if (!fingerprints.length || !fingerprints.every((value) => fingerprint.test(value))) {
    return Response.json([], { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  return Response.json([{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app",
      package_name: packageName,
      sha256_cert_fingerprints: [...new Set(fingerprints)]
    }
  }], { headers: { "Cache-Control": "public, max-age=300" } });
}
