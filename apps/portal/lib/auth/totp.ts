/** A TOTP code from the form: six ASCII digits, spaces removed. Null for anything else. */
export function parseTotpCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.replace(/\s/g, "");
  return /^[0-9]{6}$/.test(code) ? code : null;
}

/**
 * The otpauth:// link that opens an authenticator app on the same phone (technicians open the
 * invite on their phone and cannot scan their own screen; decided 2026-12-09). Only a TOTP
 * otpauth link is passed on, so the page never renders another kind of link.
 */
export function authenticatorUri(uri: unknown): string | null {
  return typeof uri === "string" && uri.startsWith("otpauth://totp/") ? uri : null;
}
