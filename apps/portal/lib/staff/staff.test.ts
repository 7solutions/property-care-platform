import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/access";
import type { StaffAuthAdmin } from "./auth-admin";

vi.mock("server-only", () => ({}));
const adminCalls: string[] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () =>
    new Proxy(
      {},
      {
        get(_target, property) {
          if (property !== "auth") throw new Error(`service role used for ${String(property)}`);
          return new Proxy(
            {},
            {
              get(_auth, sub) {
                if (sub !== "admin") throw new Error(`service role used for auth.${String(sub)}`);
                return new Proxy(
                  {},
                  {
                    get(_admin, method) {
                      adminCalls.push(String(method));
                      return async () => ({ data: { user: { id: "u1" } }, error: null });
                    },
                  },
                );
              },
            },
          );
        },
      },
    ),
}));

// The password link goes through the public recovery endpoint: a client with the anon key only.
const publicClients: { url: string; key: string; methods: string[] }[] = [];
vi.mock("@/lib/env", () => ({
  supabaseEnv: () => ({ url: "https://project.example.supabase.co", anonKey: "anon-key" }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (url: string, key: string) => {
    const record = { url, key, methods: [] as string[] };
    publicClients.push(record);
    return {
      auth: new Proxy(
        {},
        {
          get(_auth, method) {
            record.methods.push(String(method));
            return async () => ({ data: {}, error: null });
          },
        },
      ),
    };
  },
}));

const { staffAuthAdmin } = await import("./auth-admin");
const {
  inviteStaff,
  changeStaffRole,
  removeStaff,
  resendInvite,
  listStaff,
  listNeedingPassword,
  sendPasswordLink,
  StaffError,
} = await import("./service");

const tenant = "00000000-0000-4000-8000-000000000001";
const admin: Session = {
  userId: "00000000-0000-4000-8000-000000000011",
  email: null,
  tenantId: tenant,
  staffRole: "admin",
  aal: "aal2",
};
const dispatcher: Session = {
  ...admin,
  userId: "00000000-0000-4000-8000-000000000012",
  staffRole: "dispatcher",
};
const target = "00000000-0000-4000-8000-000000000099";

type RpcResult = {
  data: unknown;
  error: { code?: string; message: string; details?: string } | null;
};

/** A user-token client recording rpc calls; answers per function name. */
function userClient(answers: Record<string, RpcResult | RpcResult[]>) {
  const calls: [string, unknown][] = [];
  const queues = new Map(
    Object.entries(answers).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]]),
  );
  return {
    calls,
    client: {
      rpc: async (fn: string, args?: unknown) => {
        calls.push([fn, args]);
        const queue = queues.get(fn);
        if (!queue?.length) throw new Error(`unexpected rpc ${fn}`);
        return queue.length > 1 ? queue.shift() : queue[0];
      },
    } as never,
  };
}

function fakeAuth(overrides: Partial<Record<keyof StaffAuthAdmin, unknown>> = {}) {
  const calls: string[] = [];
  const auth: StaffAuthAdmin = {
    createWithoutPassword: async (email) => (
      calls.push(`create ${email}`),
      (overrides.createWithoutPassword as never) ?? { id: target }
    ),
    invite: async (email, redirectTo) => (
      calls.push(`invite ${email} ${redirectTo}`),
      (overrides.invite as never) ?? { ok: true }
    ),
    deleteUser: async (id) => void calls.push(`delete ${id}`),
    ban: async (id) => (calls.push(`ban ${id}`), (overrides.ban as never) ?? true),
    sendPasswordLink: async (email, redirectTo) => (
      calls.push(`password-link ${email} ${redirectTo}`),
      (overrides.sendPasswordLink as never) ?? { ok: true }
    ),
  };
  return { auth, calls };
}

const ok = (data: unknown = null): RpcResult => ({ data, error: null });
const input = { fullName: "Ana Nova", email: "Ana@Example.com", role: "dispatcher" };
const portalUrl = "https://portal.example.com";

describe("inviting staff", () => {
  it("admin or dispatcher: account without password, profile with the admin's token, then the invite", async () => {
    const user = userClient({ staff_email_in_use: ok(false), create_staff_profile: ok(target) });
    const { auth, calls } = fakeAuth();
    const result = await inviteStaff(
      { supabase: user.client, session: admin, auth, portalUrl },
      input,
    );
    expect(result).toEqual({ id: target, status: "invited" });
    expect(user.calls).toEqual([
      ["staff_email_in_use", { p_email: "ana@example.com" }],
      [
        "create_staff_profile",
        {
          p_user_id: target,
          p_full_name: "Ana Nova",
          p_email: "ana@example.com",
          p_role: "dispatcher",
        },
      ],
    ]);
    expect(calls).toEqual([
      "create ana@example.com",
      `invite ana@example.com ${portalUrl}/auth/confirm`,
    ]);
  });

  it("technician: invited like office staff (password and two-factor on the web, then the field app)", async () => {
    const user = userClient({ staff_email_in_use: ok(false), create_staff_profile: ok(target) });
    const { auth, calls } = fakeAuth();
    const result = await inviteStaff(
      { supabase: user.client, session: admin, auth, portalUrl },
      { ...input, role: "technician" },
    );
    expect(result).toEqual({ id: target, status: "invited" });
    expect(calls).toEqual([
      "create ana@example.com",
      `invite ana@example.com ${portalUrl}/auth/confirm`,
    ]);
  });

  it("the tenant never comes from the client", async () => {
    const user = userClient({ staff_email_in_use: ok(false), create_staff_profile: ok(target) });
    const { auth } = fakeAuth();
    await inviteStaff(
      { supabase: user.client, session: admin, auth, portalUrl },
      {
        ...input,
        tenantId: "00000000-0000-4000-8000-000000000002",
        tenant_id: "00000000-0000-4000-8000-000000000002",
      },
    );
    for (const [, args] of user.calls) expect(JSON.stringify(args)).not.toContain("000000000002");
  });

  it("an email in use (owner, member, staff of any tenant) is refused before anything is created", async () => {
    const user = userClient({ staff_email_in_use: ok(true) });
    const { auth, calls } = fakeAuth();
    await expect(
      inviteStaff({ supabase: user.client, session: admin, auth, portalUrl }, input),
    ).rejects.toMatchObject({ code: "emailInUse" });
    expect(calls).toEqual([]);
  });

  it("the account API reporting the email as taken is the same refusal", async () => {
    const user = userClient({ staff_email_in_use: ok(false) });
    const { auth } = fakeAuth({ createWithoutPassword: { error: "emailTaken" } });
    await expect(
      inviteStaff({ supabase: user.client, session: admin, auth, portalUrl }, input),
    ).rejects.toMatchObject({ code: "emailInUse" });
  });

  it("if the profile cannot be created, the new account is deleted and no invite is sent", async () => {
    const user = userClient({
      staff_email_in_use: ok(false),
      create_staff_profile: {
        data: null,
        error: { code: "42501", message: "This account cannot get a staff profile" },
      },
    });
    const { auth, calls } = fakeAuth();
    await expect(
      inviteStaff({ supabase: user.client, session: admin, auth, portalUrl }, input),
    ).rejects.toMatchObject({ code: "emailInUse" });
    expect(calls).toEqual(["create ana@example.com", `delete ${target}`]);
  });

  it("if the invite email fails, the staff member exists and the admin is told to send it again", async () => {
    const user = userClient({ staff_email_in_use: ok(false), create_staff_profile: ok(target) });
    const { auth } = fakeAuth({ invite: { error: "failed" } });
    const result = await inviteStaff(
      { supabase: user.client, session: admin, auth, portalUrl },
      input,
    );
    expect(result).toEqual({ id: target, status: "no_access", inviteFailed: true });
  });

  it("dispatchers and invalid input are refused without any call", async () => {
    const user = userClient({});
    const { auth, calls } = fakeAuth();
    await expect(
      inviteStaff({ supabase: user.client, session: dispatcher, auth, portalUrl }, input),
    ).rejects.toMatchObject({ code: "notAllowed" });
    await expect(
      inviteStaff(
        { supabase: user.client, session: admin, auth, portalUrl },
        { fullName: "", email: "x", role: "owner" },
      ),
    ).rejects.toMatchObject({ code: "invalid" });
    expect(user.calls).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe("role changes, removal and resending", () => {
  it("database refusals become localisable codes", async () => {
    const cases: [RpcResult["error"], string, number?][] = [
      [{ code: "42501", message: "Only an admin can manage staff" }, "notAllowed"],
      [{ code: "42501", message: "You cannot change your own role" }, "self"],
      [
        {
          code: "42501",
          message: "The last active admin of a tenant cannot be demoted or removed",
        },
        "lastAdmin",
      ],
      [{ code: "P0002", message: "Staff member not found" }, "notFound"],
      [
        {
          code: "55000",
          message: "The technician has open work orders",
          details: '{"openOrders": 3}',
        },
        "openOrders",
        3,
      ],
      [{ code: "XX000", message: "boom" }, "unavailable"],
    ];
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [error, code, openOrders] of cases) {
      const user = userClient({ change_staff_role: { data: null, error } });
      const thrown = await changeStaffRole(
        { supabase: user.client, session: admin },
        { id: target, role: "admin" },
      ).catch((e: unknown) => e);
      expect(thrown, code).toBeInstanceOf(StaffError);
      expect(thrown).toMatchObject({ code, ...(openOrders ? { openOrders } : {}) });
    }
  });

  it("removal: soft delete with the admin's token, then the account is banned (no session can be refreshed)", async () => {
    const user = userClient({ remove_staff: ok() });
    const { auth, calls } = fakeAuth();
    expect(await removeStaff({ supabase: user.client, session: admin, auth }, target)).toEqual({
      banned: true,
    });
    expect(user.calls).toEqual([["remove_staff", { p_id: target }]]);
    expect(calls).toEqual([`ban ${target}`]);
  });

  it("removal refused by the database bans nobody", async () => {
    const user = userClient({
      remove_staff: { data: null, error: { code: "42501", message: "You cannot remove yourself" } },
    });
    const { auth, calls } = fakeAuth();
    await expect(
      removeStaff({ supabase: user.client, session: admin, auth }, target),
    ).rejects.toMatchObject({ code: "self" });
    expect(calls).toEqual([]);
  });

  const listed = (status: string, role = "dispatcher", lastSignInAt: string | null = null) =>
    ok([
      {
        id: target,
        full_name: "Ana",
        email: "ana@example.com",
        role,
        status,
        last_sign_in_at: lastSignInAt,
      },
    ]);

  it("resend: only to invited or not-yet-invited staff of the admin's tenant, technicians too", async () => {
    for (const [status, role] of [
      ["invited", "dispatcher"],
      ["no_access", "dispatcher"],
      ["no_access", "technician"],
    ]) {
      const user = userClient({ staff_list: listed(status!, role) });
      const { auth, calls } = fakeAuth();
      await resendInvite({ supabase: user.client, session: admin, auth, portalUrl }, target);
      expect(calls).toEqual([`invite ana@example.com ${portalUrl}/auth/confirm`]);
    }
    for (const [status, role] of [
      ["active", "dispatcher"],
      ["removed", "dispatcher"],
      ["active", "technician"],
    ]) {
      const user = userClient({ staff_list: listed(status!, role) });
      const { auth, calls } = fakeAuth();
      await expect(
        resendInvite({ supabase: user.client, session: admin, auth, portalUrl }, target),
        `${status} ${role}`,
      ).rejects.toMatchObject({ code: "notInvitable" });
      expect(calls).toEqual([]);
    }
    const user = userClient({ staff_list: ok([]) });
    const { auth } = fakeAuth();
    await expect(
      resendInvite({ supabase: user.client, session: admin, auth, portalUrl }, target),
    ).rejects.toMatchObject({ code: "notFound" });
  });

  it("resend: not once the invite link was opened (still 'invited' until two-factor is set up)", async () => {
    const user = userClient({ staff_list: listed("invited", "admin", "2026-12-08T10:00:00Z") });
    const { auth, calls } = fakeAuth();
    await expect(
      resendInvite({ supabase: user.client, session: admin, auth, portalUrl }, target),
    ).rejects.toMatchObject({ code: "notInvitable" });
    expect(calls).toEqual([]);
  });

  it("the list maps the database rows", async () => {
    const user = userClient({ staff_list: listed("invited") });
    expect(await listStaff({ supabase: user.client, session: admin })).toEqual([
      {
        id: target,
        fullName: "Ana",
        email: "ana@example.com",
        role: "dispatcher",
        status: "invited",
        lastSignInAt: null,
      },
    ]);
  });
});

describe("the service role is used for the account API only", () => {
  it("the helper exposes five account calls; the service role touches nothing but auth.admin", async () => {
    const helper = staffAuthAdmin();
    expect(Object.keys(helper).sort()).toEqual([
      "ban",
      "createWithoutPassword",
      "deleteUser",
      "invite",
      "sendPasswordLink",
    ]);
    await helper.createWithoutPassword("a@example.com");
    await helper.invite("a@example.com", `${portalUrl}/auth/confirm`);
    await helper.deleteUser(target);
    await helper.ban(target);
    expect(new Set(adminCalls)).toEqual(
      new Set(["createUser", "inviteUserByEmail", "deleteUser", "updateUserById"]),
    );
    // The password link: the anon key and the recovery endpoint only, no service role.
    const before = adminCalls.length;
    expect(await helper.sendPasswordLink("a@example.com", `${portalUrl}/auth/confirm`)).toEqual({
      ok: true,
    });
    expect(adminCalls.length).toBe(before);
    expect(publicClients).toEqual([
      {
        url: "https://project.example.supabase.co",
        key: "anon-key",
        methods: ["resetPasswordForEmail"],
      },
    ]);
  });

  it("no staff code imports the service-role client except the helper", () => {
    const root = join(import.meta.dirname, "../..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(path);
      }
    };
    walk(join(root, "lib/staff"));
    walk(join(root, "app/users"));
    walk(join(root, "app/auth"));
    walk(join(root, "lib/users"));
    const importing = files
      .filter((file) =>
        /supabase\/admin|SUPABASE_SERVICE_ROLE_KEY|serviceRoleKey/.test(readFileSync(file, "utf8")),
      )
      .map((file) => relative(root, file).replaceAll("\\", "/"));
    // lib/users/mfa-reset.ts: the two-factor reset (factors and log_mfa_reset, decided 2026-12-07),
    // after public.authorize_mfa_reset has passed with the admin's token. The page reads two-factor
    // state from public.staff_list's status (migration 0021).
    expect(importing.sort()).toEqual(["lib/staff/auth-admin.ts", "lib/users/mfa-reset.ts"]);
  });
});

describe("password link for staff who opened the invite link but never set a password", () => {
  const caller = (
    session: Session,
    answers: Record<string, RpcResult | RpcResult[]>,
    overrides: Partial<Record<keyof StaffAuthAdmin, unknown>> = {},
    url: string | null = portalUrl,
  ) => {
    const user = userClient(answers);
    const { auth, calls } = fakeAuth(overrides);
    return { user, calls, caller: { supabase: user.client, session, auth, portalUrl: url } };
  };

  it("the admin's token decides first (and audits); the link goes to the email the database returns", async () => {
    const c = caller(admin, { request_password_link: ok("ana@example.com") });
    await sendPasswordLink(c.caller, target);
    expect(c.user.calls).toEqual([["request_password_link", { p_id: target }]]);
    expect(c.calls).toEqual([`password-link ana@example.com ${portalUrl}/auth/confirm`]);
  });

  it("dispatchers, invalid ids and a missing PORTAL_URL stop before the database and send nothing", async () => {
    const asDispatcher = caller(dispatcher, {});
    await expect(sendPasswordLink(asDispatcher.caller, target)).rejects.toMatchObject({
      code: "notAllowed",
    });
    const invalid = caller(admin, {});
    await expect(sendPasswordLink(invalid.caller, "x")).rejects.toMatchObject({ code: "invalid" });
    const noUrl = caller(admin, {}, {}, null);
    await expect(sendPasswordLink(noUrl.caller, target)).rejects.toMatchObject({
      code: "unavailable",
    });
    for (const c of [asDispatcher, invalid, noUrl]) {
      expect(c.user.calls).toEqual([]);
      expect(c.calls).toEqual([]);
    }
  });

  it("database refusals map to localised errors and nothing is sent", async () => {
    for (const [error, code] of [
      [
        { code: "55000", message: "This staff member does not need a password link" },
        "passwordLinkNotNeeded",
      ],
      [{ code: "42501", message: "You cannot send yourself a password link" }, "self"],
      [{ code: "42501", message: "Only an admin can manage staff" }, "notAllowed"],
      [{ code: "P0002", message: "Staff member not found" }, "notFound"],
    ] as const) {
      const c = caller(admin, { request_password_link: { data: null, error } });
      await expect(sendPasswordLink(c.caller, target), code).rejects.toMatchObject({ code });
      expect(c.calls).toEqual([]);
    }
  });

  it("Supabase's resend limit says 'try again shortly'; other send failures say unavailable", async () => {
    const tooSoon = caller(
      admin,
      { request_password_link: ok("ana@example.com") },
      { sendPasswordLink: { error: "tooSoon" } },
    );
    await expect(sendPasswordLink(tooSoon.caller, target)).rejects.toMatchObject({
      code: "tooSoon",
    });
    const failed = caller(
      admin,
      { request_password_link: ok("ana@example.com") },
      { sendPasswordLink: { error: "failed" } },
    );
    await expect(sendPasswordLink(failed.caller, target)).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("who needs one comes from the database, with the admin's token", async () => {
    const c = caller(admin, { staff_needing_password: ok([{ id: target }]) });
    expect(await listNeedingPassword(c.caller)).toEqual(new Set([target]));
    const d = caller(dispatcher, {});
    expect(await listNeedingPassword(d.caller)).toEqual(new Set());
    expect(d.user.calls).toEqual([]);
  });
});
