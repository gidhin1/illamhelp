import { NextRequest, NextResponse } from "next/server";
import { isMemberId } from "@illamhelp/shared-types/registration";
import { apiFetch, endSession, memberAuthConfig, sessionAccessToken } from "@/lib/server/member-auth";

const restRoots = new Set(["jobs", "people", "profiles", "connections", "consent", "notifications"]);
const mediaMethods = new Set([
  "CreateUploadTicket", "CompleteUpload", "ListMyMedia", "ListProfileMedia", "ListJobMedia",
  "ListVerificationDocuments", "RequestMediaReview"
]);
const noStore = { "Cache-Control": "no-store" };

async function proxy(request: NextRequest, context: RouteContext<"/api/member/[...path]">) {
  const config = memberAuthConfig();
  if (!config) return new NextResponse(null, { status: 404, headers: noStore });
  // Same-origin GET requests may omit Origin. Writes and gRPC-Web POSTs cannot.
  const origin = request.headers.get("origin");
  if (origin !== config.origin && (request.method !== "GET" || origin !== null)) {
    return new NextResponse(null, { status: 403, headers: noStore });
  }
  const { path } = await context.params;
  // Only a single public profile handle may start with a dot. Keep the other
  // route, origin and session checks unchanged.
  const profile = request.method === "GET" && path.length === 2 && path[0] === "profiles"
    && path[1] === path[1].trim() && isMemberId(path[1]);
  if (!profile && !path.every((segment) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(segment))) {
    return new NextResponse(null, { status: 404, headers: noStore });
  }
  const route = path.join("/");
  try {
    if (route === "logout" && request.method === "POST") return await endSession(config, request);
    const media = request.method === "POST" && path.length === 2
      && path[0] === "media.MediaService" && mediaMethods.has(path[1]);
    const auth = (route === "auth/me" && request.method === "GET")
      || (route === "auth/member-onboarding" && (request.method === "GET" || request.method === "POST"))
      || (route === "auth/account-deletion" && request.method === "POST");
    const reportList = route === "safety/reports" && request.method === "GET";
    const safetyRead = reportList || /^safety\/reports\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(route);
    const safety = safetyRead || route === "safety/reports" || route === "people/block";
    const permitted = safety ? !request.nextUrl.search && request.method === (safetyRead ? "GET" : "POST")
      : media || auth || restRoots.has(path[0]);
    if (!permitted) {
      return new NextResponse(null, { status: 404, headers: noStore });
    }
    const token = await sessionAccessToken(config, request);
    if (!token) return new NextResponse(null, { status: 401, headers: noStore });
    const headers = new Headers();
    for (const name of ["content-type", "accept", "x-grpc-web", "idempotency-key"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    const reportCursor = request.headers.get("X-Report-Cursor");
    if (reportList && reportCursor !== null) headers.set("X-Report-Cursor", reportCursor);
    const init = { method: request.method, headers, body: request.body, duplex: "half" as const };
    let upstream: Response;
    if (media) {
      const base = (process.env.WEB_AUTH_MEDIA_URL || "http://localhost:9091").replace(/\/$/, "");
      headers.set("Authorization", `Bearer ${token}`);
      upstream = await fetch(`${base}/${route}`, {
        ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000)
      });
    } else {
      upstream = await apiFetch(`/${route}${request.nextUrl.search}`, token, init);
    }
    const replyHeaders = new Headers(noStore);
    for (const name of ["content-type", "grpc-status", "grpc-message", "retry-after"]) {
      const value = upstream.headers.get(name);
      if (value) replyHeaders.set(name, value);
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers: replyHeaders });
  } catch {
    return NextResponse.json({ message: "Sign-in service is unavailable. Try again." }, { status: 503, headers: noStore });
  }
}

export { proxy as GET, proxy as POST, proxy as PATCH, proxy as PUT, proxy as DELETE };
