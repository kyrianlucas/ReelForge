import type { NextConfig } from "next";

const securityHeaders = [
  // Other sites may not show ReelForge inside a frame (stops "clickjacking").
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The video tool is a program, not code, so it is copied along as it is.
  serverExternalPackages: ["ffmpeg-static"],
  outputFileTracingIncludes: {
    "/api/webhooks/fal": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/api/jobs/run": ["./node_modules/ffmpeg-static/ffmpeg*"],
  },
  // Room for one uploaded picture. Vercel itself stops at 4.5 MB.
  experimental: { serverActions: { bodySizeLimit: "4.4mb" } },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
