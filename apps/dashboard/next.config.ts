import path from "node:path";
import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";

// The monorepo keeps one .env at the root. Next loads the app directory first and then
// ignores a second loadEnvConfig call, so force a reload of the root file.
loadEnvConfig(path.resolve(process.cwd(), "../.."), process.env.NODE_ENV !== "production", console, true);

const nextConfig: NextConfig = {
  transpilePackages: ["@vsos/shared"],
  poweredByHeader: false,
};

export default nextConfig;
