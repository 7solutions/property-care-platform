// Pure helpers for pnpm jobs:setup (no side effects, tested in test/jobs-cli.test.ts).

/**
 * How to start pnpm without a shell. A shell would parse the arguments again (Node's DEP0190),
 * and on Windows `pnpm` is a .cmd shim that cannot be spawned without one. When the script runs
 * through `pnpm jobs:setup`, pnpm sets npm_execpath to its own JavaScript entry, which Node runs
 * directly. Elsewhere (not Windows) the `pnpm` binary on PATH is spawned.
 */
export function pnpmCommand(
  env: Record<string, string | undefined>,
  platform: string,
  nodePath: string,
): { command: string; prefix: string[] } {
  const entry = env.npm_execpath;
  if (entry && /pnpm[^/\\]*\.(c|m)?js$/i.test(entry)) {
    return { command: nodePath, prefix: [entry] };
  }
  if (platform !== "win32") return { command: "pnpm", prefix: [] };
  throw new Error(
    "Run this through pnpm (pnpm jobs:setup), so that pnpm can be started without a shell.",
  );
}

/**
 * The Supabase project ref a DATABASE_URL points at: the direct host db.<ref>.supabase.co, or
 * the pooler's user postgres.<ref>. Null when it is neither.
 */
export function databaseProjectRef(databaseUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return null;
  }
  const host = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(url.hostname);
  if (host) return host[1]!;
  const user = /^postgres\.([a-z0-9]{20})$/.exec(decodeURIComponent(url.username));
  if (user && url.hostname.endsWith(".pooler.supabase.com")) return user[1]!;
  return null;
}
