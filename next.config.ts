import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" }, // same-origin only: lets the app preview its own PDFs
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // pdfkit reads its font metrics from disk at runtime; keep it out of the bundle.
  serverExternalPackages: ["pdfkit"],
  // Uploads go through server actions: up to 15 MB per file (checked in the document
  // service), and a new project can carry a quotation, agreement and NDA at once.
  experimental: { serverActions: { bodySizeLimit: "50mb" } },
  // Ship the PDF fonts and logo with the server build.
  outputFileTracingIncludes: { "/api/**": ["./assets/**"] },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
