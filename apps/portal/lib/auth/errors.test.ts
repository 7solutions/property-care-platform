import { describe, expect, it } from "vitest";
import { loginErrorKey } from "./errors";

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
