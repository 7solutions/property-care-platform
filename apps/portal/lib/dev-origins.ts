/**
 * Hosts that may load the dev server's own resources (/_next, HMR web socket) besides localhost,
 * for opening the portal from another device by its LAN address (next.config allowedDevOrigins).
 * Read from DEV_ALLOWED_ORIGINS, a comma-separated list of host names; a protocol or port is
 * dropped. Empty in production (NODE_ENV or APP_ENV), and never "*" or "**", which would let
 * any site use the dev server.
 */
export function devAllowedOrigins(env: Record<string, string | undefined>): string[] {
  if (env.NODE_ENV === "production" || env.APP_ENV === "production") return [];
  return (env.DEV_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((entry) =>
      entry
        .trim()
        .toLowerCase()
        .replace(/^[a-z]+:\/\//, "")
        .replace(/:[0-9]+$/, ""),
    )
    .filter((host) => /^(\*{1,2}\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host));
}
