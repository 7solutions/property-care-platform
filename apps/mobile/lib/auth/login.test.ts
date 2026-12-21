import type { Me } from "@pcp/shared";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { signInWithPassword, verifyCode, type LoginAuth } from "./login";

function fakeAuth(overrides: {
  signIn?: Awaited<ReturnType<LoginAuth["signInWithPassword"]>>;
  factors?: Awaited<ReturnType<LoginAuth["mfa"]["listFactors"]>>;
  verify?: Awaited<ReturnType<LoginAuth["mfa"]["challengeAndVerify"]>>;
}) {
  const auth = {
    signInWithPassword: vi.fn(async () => overrides.signIn ?? { error: null }),
    mfa: {
      listFactors: vi.fn(
        async () => overrides.factors ?? { data: { totp: [{ id: "f1" }] }, error: null },
      ),
      challengeAndVerify: vi.fn(async () => overrides.verify ?? { error: null }),
    },
    signOut: vi.fn(async () => ({ error: null })),
  } satisfies LoginAuth;
  return auth;
}

const technician: Me = {
  id: "7b1d2c3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
  fullName: "Tehničar",
  email: "t@example.test",
  role: "technician",
  tenantId: "1b1d2c3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
  phones: { office: null },
  phone: null,
  appLanguage: null,
  pushEnabled: true,
  officeLocation: null,
};

describe("password step", () => {
  it("returns the verified TOTP factor", async () => {
    const auth = fakeAuth({});
    expect(await signInWithPassword(auth, " t@example.test ", "pw")).toEqual({
      ok: true,
      value: { factorId: "f1" },
    });
    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      email: "t@example.test",
      password: "pw",
    });
  });

  it("says wrong credentials", async () => {
    const auth = fakeAuth({
      signIn: { error: { code: "invalid_credentials", status: 400, name: "AuthApiError" } },
    });
    expect(await signInWithPassword(auth, "a", "b")).toEqual({
      ok: false,
      error: "invalidCredentials",
    });
    expect(auth.mfa.listFactors).not.toHaveBeenCalled();
  });

  it("says offline when Supabase cannot be reached", async () => {
    const auth = fakeAuth({ signIn: { error: { name: "AuthRetryableFetchError", status: 0 } } });
    expect(await signInWithPassword(auth, "a", "b")).toEqual({ ok: false, error: "offline" });
  });

  it("says too many attempts", async () => {
    const auth = fakeAuth({ signIn: { error: { status: 429, code: "over_request_rate_limit" } } });
    expect(await signInWithPassword(auth, "a", "b")).toEqual({ ok: false, error: "rateLimited" });
  });

  it("refuses without two-factor login and drops the session", async () => {
    const auth = fakeAuth({ factors: { data: { totp: [] }, error: null } });
    expect(await signInWithPassword(auth, "a", "b")).toEqual({ ok: false, error: "noFactor" });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});

describe("code step", () => {
  it("verifies the code and returns the technician", async () => {
    const auth = fakeAuth({});
    expect(await verifyCode(auth, "f1", "123 456", async () => technician)).toEqual({
      ok: true,
      value: technician,
    });
    expect(auth.mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: "f1", code: "123456" });
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("refuses a code that is not six digits without asking Supabase", async () => {
    const auth = fakeAuth({});
    expect(await verifyCode(auth, "f1", "12345", async () => technician)).toEqual({
      ok: false,
      error: "wrongCode",
    });
    expect(auth.mfa.challengeAndVerify).not.toHaveBeenCalled();
  });

  it("says wrong code and keeps the session for another try", async () => {
    const auth = fakeAuth({ verify: { error: { code: "mfa_verification_failed", status: 422 } } });
    expect(await verifyCode(auth, "f1", "000000", async () => technician)).toEqual({
      ok: false,
      error: "wrongCode",
    });
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it.each([
    ["dispatcher", technician.tenantId],
    ["admin", technician.tenantId],
    [null, null],
  ] as const)("refuses role %s and signs out", async (role, tenantId) => {
    const auth = fakeAuth({});
    expect(
      await verifyCode(auth, "f1", "123456", async () => ({ ...technician, role, tenantId })),
    ).toEqual({ ok: false, error: "notTechnician" });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("says offline when the profile cannot be loaded for now", async () => {
    const auth = fakeAuth({});
    const result = await verifyCode(auth, "f1", "123456", async () => {
      throw new ApiError("offline", null, "Network request failed");
    });
    expect(result).toEqual({ ok: false, error: "offline" });
  });

  it.each([
    ["timeout", null, "timeout"],
    ["server", 500, "server"],
    ["server", 503, "server"],
  ] as const)(
    "says %s (HTTP %s) rather than no internet, and keeps the session",
    async (kind, status, expected) => {
      const auth = fakeAuth({});
      const result = await verifyCode(auth, "f1", "123456", async () => {
        throw new ApiError(kind, status, "x");
      });
      expect(result).toEqual({ ok: false, error: expected });
      expect(auth.signOut).not.toHaveBeenCalled();
    },
  );

  it("does not call a malformed profile response a network problem", async () => {
    const auth = fakeAuth({});
    const result = await verifyCode(auth, "f1", "123456", async () => {
      throw new ApiError("invalidResponse", 200, "Unexpected response shape");
    });
    expect(result).toEqual({ ok: false, error: "unknown" });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("does not call an unexpected exception a network problem", async () => {
    const auth = fakeAuth({});
    const result = await verifyCode(auth, "f1", "123456", async () => {
      throw new TypeError("Cannot read properties of undefined");
    });
    expect(result).toEqual({ ok: false, error: "unknown" });
  });

  it("says server trouble when Supabase answers 5xx", async () => {
    const auth = fakeAuth({ verify: { error: { name: "AuthRetryableFetchError", status: 503 } } });
    expect(await verifyCode(auth, "f1", "123456", async () => technician)).toEqual({
      ok: false,
      error: "server",
    });
  });

  it("signs out when the profile is refused", async () => {
    const auth = fakeAuth({});
    const result = await verifyCode(auth, "f1", "123456", async () => {
      throw new ApiError("forbidden", 403, "Not allowed");
    });
    expect(result).toEqual({ ok: false, error: "unknown" });
    expect(auth.signOut).toHaveBeenCalled();
  });
});
