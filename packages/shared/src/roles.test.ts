import { describe, expect, it } from "vitest";
import { canUsePortal, isStaffRole } from "./roles";

describe("roles", () => {
  it("lets only admin and dispatcher use the portal", () => {
    expect(canUsePortal("admin")).toBe(true);
    expect(canUsePortal("dispatcher")).toBe(true);
    expect(canUsePortal("technician")).toBe(false);
    expect(canUsePortal(null)).toBe(false);
    expect(canUsePortal(undefined)).toBe(false);
  });

  it("recognises staff roles only", () => {
    expect(isStaffRole("admin")).toBe(true);
    expect(isStaffRole("owner")).toBe(false);
    expect(isStaffRole("superuser")).toBe(false);
    expect(isStaffRole(undefined)).toBe(false);
  });
});
