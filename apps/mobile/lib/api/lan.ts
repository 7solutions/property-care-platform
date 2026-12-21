/** Development only: the computer's address on the LAN, as Metro reports it to the app. */

/** The portal's port on the computer that runs Metro (`pnpm --filter @pcp/portal dev`). */
export const DEV_PORTAL_PORT = 3000;

export const isLocalhost = (host: string) => host === "localhost" || host === "127.0.0.1";

/** An IPv4 address of a private network (RFC 1918): 10/8, 172.16/12, 192.168/16. */
export const isPrivateIpv4 = (host: string) =>
  /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
  /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
  /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host);

/**
 * The host part of Metro's `hostUri` (Constants.expoConfig.hostUri, e.g. "192.168.88.18:8081",
 * sometimes followed by a path), lower case; "" when there is none.
 */
export function metroHost(hostUri: string | undefined): string {
  if (!hostUri) return "";
  return (hostUri.split("/")[0] ?? "").split(":")[0]!.trim().toLowerCase();
}
