import type { ApiFailure } from "./client";

/** One line for the Metro terminal: what was called and what really went wrong. */
export function describeApiFailure(failure: ApiFailure): string {
  const status = failure.status === null ? "no status" : `HTTP ${failure.status}`;
  const cause = failure.cause ? ` [${failure.cause.name}: ${failure.cause.message}]` : "";
  return `[api] ${failure.method} ${failure.url} failed: ${failure.kind} (${status}): ${failure.message}${cause}`;
}

const isLocalhost = (host: string) => host === "localhost" || host === "127.0.0.1";

const isPrivateIpv4 = (host: string) =>
  /^10\.\d+\.\d+\.\d+$/.test(host) ||
  /^192\.168\.\d+\.\d+$/.test(host) ||
  /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host);

/**
 * In development the phone reaches the portal on the computer that runs Metro. A warning when
 * EXPO_PUBLIC_API_URL points elsewhere on the LAN (an old IP address) or at localhost (which on
 * a phone is the phone itself); null when it looks right or cannot be judged (a public URL, a
 * tunnel). `hostUri` is Metro's host:port as Expo reports it (Constants.expoConfig.hostUri).
 */
export function apiHostWarning(apiUrl: string, hostUri: string | undefined): string | null {
  if (!hostUri) return null;
  let apiHost: string;
  try {
    apiHost = new URL(apiUrl).hostname;
  } catch {
    return null;
  }
  const metroHost = hostUri.split(":")[0] ?? "";
  if (apiHost === metroHost) return null;

  const fix = `Set EXPO_PUBLIC_API_URL in apps/mobile/.env.local to http://${metroHost}:3000 (the address in Metro's exp:// line) and restart Metro with --clear.`;
  if (isLocalhost(apiHost) && !isLocalhost(metroHost)) {
    return `[api] EXPO_PUBLIC_API_URL uses ${apiHost}, which on the phone is the phone itself. ${fix}`;
  }
  if (isPrivateIpv4(apiHost) && isPrivateIpv4(metroHost)) {
    return `[api] EXPO_PUBLIC_API_URL points at ${apiHost}, but Metro runs on ${metroHost}. ${fix}`;
  }
  return null;
}
