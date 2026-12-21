import type { ApiFailure } from "./client";
import { DEV_PORTAL_PORT, isLocalhost, isPrivateIpv4, metroHost as hostOf } from "./lan";

/** One line for the Metro terminal: what was called and what really went wrong. */
export function describeApiFailure(failure: ApiFailure): string {
  const status = failure.status === null ? "no status" : `HTTP ${failure.status}`;
  const cause = failure.cause ? ` [${failure.cause.name}: ${failure.cause.message}]` : "";
  return `[api] ${failure.method} ${failure.url} failed: ${failure.kind} (${status}): ${failure.message}${cause}`;
}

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
  const metroHost = hostOf(hostUri);
  if (apiHost === metroHost) return null;

  const fix = `Remove EXPO_PUBLIC_API_URL from apps/mobile/.env.local (development then uses http://${metroHost}:${DEV_PORTAL_PORT}, Metro's address) or set it to that, and restart Metro with --clear.`;
  if (isLocalhost(apiHost) && !isLocalhost(metroHost)) {
    return `[api] EXPO_PUBLIC_API_URL uses ${apiHost}, which on the phone is the phone itself. ${fix}`;
  }
  if (isPrivateIpv4(apiHost) && isPrivateIpv4(metroHost)) {
    return `[api] EXPO_PUBLIC_API_URL points at ${apiHost}, but Metro runs on ${metroHost}. ${fix}`;
  }
  return null;
}
