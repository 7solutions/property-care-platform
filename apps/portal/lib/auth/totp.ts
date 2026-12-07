/** A TOTP code from the form: six ASCII digits, spaces removed. Null for anything else. */
export function parseTotpCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.replace(/\s/g, "");
  return /^[0-9]{6}$/.test(code) ? code : null;
}
