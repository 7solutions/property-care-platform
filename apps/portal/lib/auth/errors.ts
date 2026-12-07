export type LoginErrorKey =
  "missingFields" | "invalidCredentials" | "tooManyAttempts" | "unavailable";

type AuthError = { code?: string; status?: number };

const rateLimited = (error: AuthError) =>
  error.status === 429 || error.code === "over_request_rate_limit";

/**
 * Translation key for a Supabase sign-in error. Account lockout is not implemented;
 * Supabase rate limiting answers with 429 (see docs/open-questions.md).
 */
export function loginErrorKey(error: AuthError): LoginErrorKey {
  if (error.code === "invalid_credentials") return "invalidCredentials";
  if (rateLimited(error)) return "tooManyAttempts";
  return "unavailable";
}

export type SecondFactorErrorKey =
  "invalidCode" | "codeExpired" | "tooManyAttempts" | "unavailable";

/** Translation key for a Supabase MFA challenge or verify error. */
export function secondFactorErrorKey(error: AuthError): SecondFactorErrorKey {
  if (error.code === "mfa_verification_failed") return "invalidCode";
  if (error.code === "mfa_challenge_expired") return "codeExpired";
  if (rateLimited(error)) return "tooManyAttempts";
  return "unavailable";
}
