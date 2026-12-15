import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import { devAllowedOrigins } from "./lib/dev-origins";

// One .env.local for the whole repo (CLAUDE.md, Commands). Next.js reads env files only
// from apps/portal, so load the root file here; variables already set are not overridden.
const rootEnvFile = fileURLToPath(new URL("../../.env.local", import.meta.url));
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

export default function config(phase: string): NextConfig {
  const allowedDevOrigins =
    phase === PHASE_DEVELOPMENT_SERVER ? devAllowedOrigins(process.env) : [];
  return {
    // Workspace packages ship TypeScript source.
    transpilePackages: ["@pcp/shared", "@pcp/db"],
    turbopack: {
      root: fileURLToPath(new URL("../..", import.meta.url)),
    },
    // Development only: the dev server's resources for the portal opened by its LAN address
    // (DEV_ALLOWED_ORIGINS in .env.local; docs/runbook.md). Never set for a build.
    ...(allowedDevOrigins.length > 0 ? { allowedDevOrigins } : {}),
  };
}
