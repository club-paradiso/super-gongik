import type { NextConfig } from "next";

import { validateEnvironment } from "./src/env";
import { securityHeaders } from "./src/security-headers";

const env = validateEnvironment(process.env);

const nextConfig: NextConfig = {
  transpilePackages: [
    "@super-gongik/app-model",
    "@super-gongik/domain",
    "@super-gongik/rules",
  ],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders({
          supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
          development: process.env.NODE_ENV !== "production",
        }),
      },
      {
        source: "/sw.js",
        headers: [
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
          {
            key: "Content-Security-Policy",
            value: "default-src 'self'; script-src 'self'",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
