import type { NextConfig } from "next";

/**
 * Fully static output (D-002/D-005): `next build` writes plain HTML/JS/CSS + data files to `out/`, which is
 * uploaded to S3 and served by CloudFront. No server runtime exists in production.
 */
const config: NextConfig = {
  output: "export",
  // /trials/NCT…/ → /trials/NCT…/index.html. S3+CloudFront resolve it with a small CloudFront Function (D-005).
  trailingSlash: true,
  // No image optimization server in a static export (and the site uses no raster images).
  images: { unoptimized: true },
  // Internal workspace package shipped as TypeScript source.
  transpilePackages: ["@gte/shared"],
  reactStrictMode: true,
  allowedDevOrigins: ["192.168.8.171"],
};

export default config;
