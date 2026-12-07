export type LoginErrorKey =
  "missingFields" | "invalidCredentials" | "tooManyAttempts" | "unavailable";

/**
 * Translation key for a Supabase sign-in error. Account lockout is not implemented;
 * Supabase rate limiting answers with 429 (see docs/open-questions.md).
 */
export function loginErrorKey(error: { code?: string; status?: number }): LoginErrorKey {
  if (error.code === "invalid_credentials") return "invalidCredentials";
  if (error.status === 429 || error.code === "over_request_rate_limit") return "tooManyAttempts";
  return "unavailable";
}
