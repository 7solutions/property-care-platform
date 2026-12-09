import { describe, expect, it } from "vitest";
import { activeAdminCount } from "./admins";

describe("activeAdminCount (the admins the last-admin rule counts, decided 2026-12-08)", () => {
  it("counts active admins (password and verified TOTP factor) who are not removed", () => {
    expect(
      activeAdminCount([
        { role: "admin", status: "active" },
        { role: "admin", status: "active" },
        { role: "dispatcher", status: "active" },
        { role: "technician", status: "active" },
      ]),
    ).toBe(2);
  });

  it("does not count invited, never-invited or removed admins", () => {
    expect(
      activeAdminCount([
        { role: "admin", status: "active" },
        { role: "admin", status: "invited" },
        { role: "admin", status: "no_access" },
        { role: "admin", status: "removed" },
      ]),
    ).toBe(1);
    expect(activeAdminCount([])).toBe(0);
  });
});
