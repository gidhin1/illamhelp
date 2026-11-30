export function GET(): Response {
  return new Response(
    "Open IllamHelp on your Android device and try signing in again. If your browser stays here, check that IllamHelp can open supported links.",
    { status: 409, headers: {
      "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer"
    } }
  );
}
