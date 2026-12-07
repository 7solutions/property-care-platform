import { describe, expect, it } from "vitest";
import { parseClaims, portalAccess } from "./access";

const sub = "00000000-0000-4000-8000-000000000001";
const tenant = "00000000-0000-4000-8000-000000000002";

describe("parseClaims", () => {
  it("reads user, tenant and staff role from verified claims", () => {
    expect(
      parseClaims({ sub, email: "a@example.test", tenant_id: tenant, staff_role: "dispatcher" }),
    ).toEqual({ userId: sub, email: "a@example.test", tenantId: tenant, staffRole: "dispatcher" });
  });

  it("treats owners and members as having no staff role", () => {
    expect(parseClaims({ sub, tenant_id: tenant })).toMatchObject({ staffRole: null });
  });

  it("ignores unknown staff roles", () => {
    expect(parseClaims({ sub, tenant_id: tenant, staff_role: "superuser" })).toMatchObject({
      staffRole: null,
    });
  });

  it("returns null without a session", () => {
    expect(parseClaims(null)).toBeNull();
    expect(parseClaims(undefined)).toBeNull();
    expect(parseClaims({})).toBeNull();
  });
});

describe("portalAccess", () => {
  const session = (staffRole: string | null, tenantId: string | null = tenant) =>
    parseClaims({ sub, tenant_id: tenantId ?? undefined, staff_role: staffRole ?? undefined });

  it("requires login", () => {
    expect(portalAccess(null)).toBe("login");
  });

  it("allows admin and dispatcher", () => {
    expect(portalAccess(session("admin"))).toBe("allowed");
    expect(portalAccess(session("dispatcher"))).toBe("allowed");
  });

  it("denies technicians, owners and members (they use the mobile app)", () => {
    expect(portalAccess(session("technician"))).toBe("denied");
    expect(portalAccess(session(null))).toBe("denied");
  });

  it("denies staff whose token has no tenant", () => {
    expect(portalAccess(session("admin", null))).toBe("denied");
  });
});
