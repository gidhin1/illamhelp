import path from "node:path";

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  transpilePackages: ["@illamhelp/ui-web"],
  outputFileTracingRoot: path.join(import.meta.dirname, ".."),
  reactStrictMode: true,
  poweredByHeader: false,
  logging: {
    incomingRequests: { ignore: [/^\/auth\/(?:oidc|android)\/callback(?:[/?]|$)/] }
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "X-Content-Type-Options",
            value: "nosniff"
          },
          {
            key: "X-Frame-Options",
            value: "DENY"
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin"
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()"
          }
        ]
      }
    ];
  }
};

export default nextConfig;
