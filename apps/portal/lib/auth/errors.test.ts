import { describe, expect, it } from "vitest";
import { loginErrorKey, secondFactorErrorKey } from "./errors";

describe("loginErrorKey", () => {
  it("maps wrong email or password", () => {
    expect(loginErrorKey({ code: "invalid_credentials", status: 400 })).toBe("invalidCredentials");
  });

  it("maps Supabase rate limiting", () => {
    expect(loginErrorKey({ code: "over_request_rate_limit", status: 429 })).toBe("tooManyAttempts");
    expect(loginErrorKey({ status: 429 })).toBe("tooManyAttempts");
  });

  it("does not reveal other reasons", () => {
    expect(loginErrorKey({ code: "email_not_confirmed", status: 400 })).toBe("unavailable");
    expect(loginErrorKey({ status: 500 })).toBe("unavailable");
  });
});

describe("secondFactorErrorKey", () => {
  it("maps a wrong code", () => {
    expect(secondFactorErrorKey({ code: "mfa_verification_failed", status: 422 })).toBe(
      "invalidCode",
    );
  });

  it("maps an expired challenge (the user enters a new code)", () => {
    expect(secondFactorErrorKey({ code: "mfa_challenge_expired", status: 422 })).toBe(
      "codeExpired",
    );
  });

  it("maps Supabase rate limiting", () => {
    expect(secondFactorErrorKey({ code: "over_request_rate_limit", status: 429 })).toBe(
      "tooManyAttempts",
    );
    expect(secondFactorErrorKey({ status: 429 })).toBe("tooManyAttempts");
  });

  it("does not reveal other reasons", () => {
    expect(secondFactorErrorKey({ code: "mfa_factor_not_found", status: 404 })).toBe("unavailable");
    expect(secondFactorErrorKey({ status: 500 })).toBe("unavailable");
  });
});
