import { describe, expect, it } from "vitest";
import { canSendInvite, staffInputSchema, staffRoleChangeSchema, staffStatuses } from "./staff";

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

describe("can an invite be (re)sent", () => {
  const never = { lastSignInAt: null };
  const signedIn = { lastSignInAt: "2026-12-08T10:00:00Z" };

  it("to an admin or dispatcher who is invited or not yet invited and has never signed in", () => {
    for (const role of ["admin", "dispatcher"] as const) {
      expect(canSendInvite({ role, status: "invited", ...never })).toBe(true);
      expect(canSendInvite({ role, status: "no_access", ...never })).toBe(true);
    }
  });

  it("not once the invite link was opened: Supabase refuses an invite to such an account", () => {
    expect(canSendInvite({ role: "admin", status: "invited", ...signedIn })).toBe(false);
  });

  it("not to active or removed staff, and never to technicians (no technician access yet)", () => {
    expect(canSendInvite({ role: "dispatcher", status: "active", ...signedIn })).toBe(false);
    expect(canSendInvite({ role: "dispatcher", status: "removed", ...never })).toBe(false);
    expect(canSendInvite({ role: "technician", status: "no_access", ...never })).toBe(false);
    expect(canSendInvite({ role: "technician", status: "invited", ...never })).toBe(false);
  });
});
