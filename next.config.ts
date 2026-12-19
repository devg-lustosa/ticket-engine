import type { NextConfig } from "next";
import { imageHosts } from "./src/config/image-hosts";
import { securityHeaders } from "./src/config/security-headers";

const nextConfig: NextConfig = {
  distDir: process.env.TICKET_ENGINE_E2E === "1" ? ".next-e2e" : ".next",
  compress: true,
  poweredByHeader: false,
  images: { remotePatterns: imageHosts() },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders() }];
  },
};

export default nextConfig;
