/**
 * Private LAN addresses (RFC 1918) in next.config allowedDevOrigins' wildcard form: one `*` per
 * label, so they match only a whole IPv4 address of those networks (192.168.88.18, never
 * 192.168.88.18.example.com). The computer's own address changes with the network.
 */
export const privateLanOrigins: readonly string[] = [
  "10.*.*.*",
  "192.168.*.*",
  ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*.*`),
];

/**
 * Hosts that may load the dev server's own resources (/_next, HMR web socket) besides localhost,
 * for opening the portal from another device by its LAN address (next.config allowedDevOrigins):
 * every private LAN address, plus DEV_ALLOWED_ORIGINS, a comma-separated list of other host
 * names (a protocol or port is dropped). Empty in production (NODE_ENV or APP_ENV), and never
 * "*" or "**", which would let any site use the dev server.
 */
export function devAllowedOrigins(env: Record<string, string | undefined>): string[] {
  if (env.NODE_ENV === "production" || env.APP_ENV === "production") return [];
  const extra = (env.DEV_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((entry) =>
      entry
        .trim()
        .toLowerCase()
        .replace(/^[a-z]+:\/\//, "")
        .replace(/:[0-9]+$/, ""),
    )
    .filter((host) => /^(\*{1,2}\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host));
  return [...new Set([...privateLanOrigins, ...extra])];
}
