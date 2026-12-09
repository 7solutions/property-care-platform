import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/access";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("the tests inject the factor calls");
  },
}));

const { resetSecondFactorFor } = await import("./mfa-reset");

const tenant = "00000000-0000-4000-8000-000000000001";
const admin: Session = {
  userId: "00000000-0000-4000-8000-000000000011",
  email: null,
  tenantId: tenant,
  staffRole: "admin",
  aal: "aal2",
};
const otherAdmin = "00000000-0000-4000-8000-000000000021";

type RpcError = { code?: string; message: string };

function deps(authorize: { data: string | null; error: RpcError | null }) {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      supabase: {
        rpc: async (fn: string, args: unknown) => {
          calls.push(`rpc ${fn} ${JSON.stringify(args)}`);
          return authorize;
        },
      } as never,
      factors: {
        list: async (userId: string) => (calls.push(`list ${userId}`), { ids: ["f1"] as string[] }),
        remove: async (id: string, userId: string) => (calls.push(`delete ${id} ${userId}`), true),
        log: async (target: string, actor: string, ids: string[]) => (
          calls.push(`log ${target} ${actor} ${ids.join(",")}`),
          true
        ),
      },
    },
  };
}

describe("two-factor reset", () => {
  it("an admin cannot reset their own two-factor login: refused before anything is called", async () => {
    const d = deps({ data: "Me", error: null });
    expect(await resetSecondFactorFor(admin, admin.userId, d.deps)).toEqual({
      status: "error",
      error: "notAllowed",
    });
    expect(d.calls).toEqual([]);
  });

  it("the database checks with the admin's token before any factor is touched", async () => {
    const d = deps({ data: "Ana", error: null });
    expect(await resetSecondFactorFor(admin, otherAdmin, d.deps)).toEqual({
      status: "done",
      name: "Ana",
    });
    expect(d.calls).toEqual([
      `rpc authorize_mfa_reset {"p_target":"${otherAdmin}"}`,
      `list ${otherAdmin}`,
      `delete f1 ${otherAdmin}`,
      `log ${otherAdmin} ${admin.userId} f1`,
    ]);
  });

  it("an admin who is not active (no password or no verified TOTP) is refused and no factor is deleted", async () => {
    const d = deps({
      data: null,
      error: { code: "42501", message: "Only an active admin can reset two-factor login" },
    });
    expect(await resetSecondFactorFor(admin, otherAdmin, d.deps)).toEqual({
      status: "error",
      error: "notAllowed",
    });
    expect(d.calls).toEqual([`rpc authorize_mfa_reset {"p_target":"${otherAdmin}"}`]);
  });

  it("another tenant's user is not found; a database failure is 'unavailable'; nothing is deleted", async () => {
    const notFound = deps({
      data: null,
      error: { code: "P0002", message: "Staff member not found" },
    });
    expect(await resetSecondFactorFor(admin, otherAdmin, notFound.deps)).toMatchObject({
      error: "notAllowed",
    });
    const down = deps({ data: null, error: { code: "08006", message: "connection failure" } });
    expect(await resetSecondFactorFor(admin, otherAdmin, down.deps)).toMatchObject({
      error: "unavailable",
    });
    for (const d of [notFound, down])
      expect(d.calls.some((c) => c.startsWith("delete"))).toBe(false);
  });

  it("dispatchers and sessions without two-factor login are refused before the database", async () => {
    for (const session of [
      { ...admin, staffRole: "dispatcher" as const },
      { ...admin, aal: "aal1" as const },
      null,
    ]) {
      const d = deps({ data: "Ana", error: null });
      expect(await resetSecondFactorFor(session, otherAdmin, d.deps)).toMatchObject({
        error: "notAllowed",
      });
      expect(d.calls).toEqual([]);
    }
  });
});
