import { describe, expect, it } from "vitest";
import { staffInputSchema, staffRoleChangeSchema, staffStatuses } from "./staff";

describe("staff invite input", () => {
  it("name, email and role; the email is trimmed and lower-cased", () => {
    expect(
      staffInputSchema.parse({
        fullName: "  Ana Nova ",
        email: " Ana.Nova@Example.COM ",
        role: "dispatcher",
      }),
    ).toEqual({ fullName: "Ana Nova", email: "ana.nova@example.com", role: "dispatcher" });
  });

  it("never carries a tenant: extra fields from the client are dropped", () => {
    const parsed = staffInputSchema.parse({
      fullName: "Ana",
      email: "ana@example.com",
      role: "technician",
      tenantId: "00000000-0000-4000-8000-000000000002",
      tenant_id: "00000000-0000-4000-8000-000000000002",
    });
    expect(Object.keys(parsed).sort()).toEqual(["email", "fullName", "role"]);
  });

  it("rejects a missing name, a bad email and a role that is not a staff role", () => {
    const result = staffInputSchema.safeParse({ fullName: " ", email: "nope", role: "owner" });
    expect(result.success).toBe(false);
    const fields = new Set(result.error?.issues.map((issue) => issue.path[0]));
    expect(fields).toEqual(new Set(["fullName", "email", "role"]));
  });

  it("a role change names a staff member and a staff role", () => {
    const id = "00000000-0000-4000-8000-000000000012";
    expect(staffRoleChangeSchema.parse({ id, role: "admin" })).toEqual({ id, role: "admin" });
    expect(staffRoleChangeSchema.safeParse({ id: "x", role: "owner" }).success).toBe(false);
  });

  it("statuses as the database reports them", () => {
    expect(staffStatuses).toEqual(["active", "invited", "no_access", "removed"]);
  });
});
