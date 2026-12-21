import type { Me } from "@pcp/shared";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { restoreSession, type RestoreAuth } from "./restore";

const technician: Me = {
  id: "7b1d2c3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
  fullName: "Tehničar",
  email: null,
  role: "technician",
  tenantId: "1b1d2c3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
  phones: { office: null },
  phone: null,
  appLanguage: null,
  pushEnabled: true,
  officeLocation: null,
};

function fakeAuth(session: object | null, level: string | null = "aal2") {
  return {
    getSession: vi.fn(async () => ({ data: { session }, error: null })),
    mfa: {
      getAuthenticatorAssuranceLevel: vi.fn(async () => ({
        data: { currentLevel: level },
        error: null,
      })),
    },
    signOut: vi.fn(async () => ({})),
  } satisfies RestoreAuth;
}

describe("restoreSession", () => {
  it("is signed out without a stored session", async () => {
    const auth = fakeAuth(null);
    expect(await restoreSession(auth, async () => technician)).toEqual({ status: "signedOut" });
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("keeps a two-factor technician session", async () => {
    const auth = fakeAuth({});
    expect(await restoreSession(auth, async () => technician)).toEqual({
      status: "signedIn",
      me: technician,
    });
  });

  it("drops a password-only session", async () => {
    const auth = fakeAuth({}, "aal1");
    const loadMe = vi.fn(async () => technician);
    expect(await restoreSession(auth, loadMe)).toEqual({ status: "signedOut" });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(loadMe).not.toHaveBeenCalled();
  });

  it("drops a session that is no longer a technician's", async () => {
    const auth = fakeAuth({});
    expect(await restoreSession(auth, async () => ({ ...technician, role: "dispatcher" }))).toEqual(
      { status: "signedOut" },
    );
    expect(auth.signOut).toHaveBeenCalled();
  });

  it("stays signed in when the profile cannot be loaded for now", async () => {
    const auth = fakeAuth({});
    const result = await restoreSession(auth, async () => {
      throw new ApiError("offline", null, "offline");
    });
    expect(result).toEqual({ status: "signedIn", me: null });
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("signs out when the API refuses the session", async () => {
    const auth = fakeAuth({});
    const result = await restoreSession(auth, async () => {
      throw new ApiError("unauthorized", 401, "Not signed in");
    });
    expect(result).toEqual({ status: "signedOut" });
    expect(auth.signOut).toHaveBeenCalled();
  });
});
