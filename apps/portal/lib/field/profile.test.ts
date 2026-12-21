import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/access";
import type { PasswordAuth } from "./profile";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const { changePassword, updateMe } = await import("./profile");

const tenant = "00000000-0000-4000-8000-000000000001";
const me = "00000000-0000-4000-8000-000000000002";

const session = (overrides: Partial<Session> = {}): Session => ({
  userId: me,
  email: "t@example.com",
  tenantId: tenant,
  staffRole: "technician",
  aal: "aal2",
  ...overrides,
});

type RpcResult = { data: unknown; error: { code?: string; message: string } | null };

/** A user-token client: rpc calls are recorded; the own profile is read back after a change. */
function userClient(rpcs: Record<string, RpcResult> = {}) {
  const calls: [string, unknown][] = [];
  const profile = {
    id: me,
    full_name: "Novo Ime",
    email: "t@example.com",
    role: "technician",
    tenant_id: tenant,
    phone: null,
    app_language: "de",
    push_enabled: true,
  };
  const builder = {
    select: () => builder,
    eq: () => builder,
    maybeSingle: () => Promise.resolve({ data: profile, error: null }),
  };
  const client = {
    from: () => builder,
    rpc: (name: string, args: unknown) => {
      calls.push([name, args]);
      if (name === "tenant_phones") return Promise.resolve({ data: { office: null }, error: null });
      return Promise.resolve(rpcs[name] ?? { data: null, error: null });
    },
  };
  return { client: client as never, calls };
}

const patch = (body: unknown, key?: string) =>
  new Request("http://localhost/api/v1/me", {
    method: "PATCH",
    headers: key ? { "idempotency-key": key } : {},
    body: JSON.stringify(body),
  });

describe("PATCH /api/v1/me: the own profile through public.update_my_profile", () => {
  it("sends only the fields given, as the database names them, and answers the profile", async () => {
    const { client, calls } = userClient();
    const result = await updateMe(
      { supabase: client, session: session() },
      patch({ fullName: " Novo Ime ", phone: "", appLanguage: "de" }),
    );
    expect(calls[0]).toEqual([
      "update_my_profile",
      { p_changes: { full_name: "Novo Ime", phone: null, app_language: "de" } },
    ]);
    expect(result).toMatchObject({ fullName: "Novo Ime", appLanguage: "de", pushEnabled: true });
  });

  it("the database's refusal comes back with a reason the app translates", async () => {
    const { client } = userClient({
      update_my_profile: {
        data: null,
        error: { code: "22023", message: "The phone number is not valid" },
      },
    });
    await expect(
      updateMe({ supabase: client, session: session() }, patch({ fullName: "Ana" })),
    ).rejects.toMatchObject({ code: "invalid", reason: "phone_invalid", status: 400 });
  });

  it("refuses unknown fields before the database (role, tenant)", async () => {
    const { client, calls } = userClient();
    for (const body of [{ role: "admin" }, { tenantId: tenant }, {}]) {
      await expect(
        updateMe({ supabase: client, session: session() }, patch(body)),
      ).rejects.toMatchObject({ code: "invalid" });
    }
    expect(calls).toEqual([]);
  });

  it("an Idempotency-Key used for another request is refused before any change", async () => {
    const stored = { id: me, fullName: "Stored" };
    const { client, calls } = userClient({
      idempotent_response: {
        data: [
          {
            method: "PATCH",
            path: "/api/v1/me",
            body_hash: "will not match",
            status: 200,
            response: stored,
          },
        ],
        error: null,
      },
    });
    await expect(
      updateMe({ supabase: client, session: session() }, patch({ fullName: "Ana" }, "k-1")),
    ).rejects.toMatchObject({ code: "idempotency_key_reused" });
    expect(calls.map(([name]) => name)).toEqual(["idempotent_response"]);
  });

  it("with a new Idempotency-Key the change runs and its answer is stored", async () => {
    const { client, calls } = userClient();
    await updateMe({ supabase: client, session: session() }, patch({ pushEnabled: false }, "k-2"));
    expect(calls.map(([name]) => name)).toEqual([
      "idempotent_response",
      "update_my_profile",
      "tenant_phones",
      "office_location",
      "save_idempotent_response",
    ]);
    expect(calls[4]![1]).toMatchObject({ p_method: "PATCH", p_path: "/api/v1/me", p_key: "k-2" });
  });
});

describe("POST /api/v1/me/password", () => {
  function fakeAuth(overrides: Partial<PasswordAuth> = {}) {
    const log: string[] = [];
    const auth: PasswordAuth = {
      allowed: async () => (log.push("allowed"), true),
      record: async (_user, ok) => void log.push(`record:${ok}`),
      verify: async (email, password) => (log.push(`verify:${email}:${password}`), "ok"),
      setPassword: async (token, password) => (log.push(`set:${token}:${password}`), "ok"),
      signOutOthers: async (token) => void log.push(`others:${token}`),
      ...overrides,
    };
    return { auth, log };
  }
  const body = { currentPassword: "staraLozinka", newPassword: "novaLozinka123" };
  const caller = (overrides: Partial<Session> = {}) => ({
    supabase: userClient().client,
    session: session(overrides),
  });
  const input = (extra: Partial<{ email: string | null; body: unknown }> = {}) => ({
    accessToken: "token-of-this-device",
    email: "t@example.com",
    body,
    ...extra,
  });

  it("checks the current password, sets the new one as this session, records it, signs out the others", async () => {
    const { auth, log } = fakeAuth();
    expect(await changePassword(caller(), input(), auth)).toEqual({ changed: true });
    expect(log).toEqual([
      "allowed",
      "verify:t@example.com:staraLozinka",
      "set:token-of-this-device:novaLozinka123",
      "record:true",
      "others:token-of-this-device",
    ]);
  });

  it("a wrong current password is counted and refused; nothing is set", async () => {
    const { auth, log } = fakeAuth({
      verify: async () => (log.push("verify"), "wrong"),
    });
    await expect(changePassword(caller(), input(), auth)).rejects.toMatchObject({
      code: "invalid",
      reason: "current_password_wrong",
    });
    expect(log).toEqual(["allowed", "verify", "record:false"]);
  });

  it("after 5 failures in 15 minutes: 429, the password is not even checked", async () => {
    const { auth, log } = fakeAuth({ allowed: async () => (log.push("allowed"), false) });
    await expect(changePassword(caller(), input(), auth)).rejects.toMatchObject({
      code: "rate_limited",
      status: 429,
      reason: "too_many_attempts",
    });
    expect(log).toEqual(["allowed"]);
  });

  it("a weak new password is refused and not counted as a failed attempt", async () => {
    const { auth, log } = fakeAuth({ setPassword: async () => (log.push("set"), "weak") });
    await expect(changePassword(caller(), input(), auth)).rejects.toMatchObject({
      code: "invalid",
      reason: "password_weak",
    });
    expect(log).toEqual(["allowed", "verify:t@example.com:staraLozinka", "set"]);
  });

  it("an outage while checking is a service error and counts nothing", async () => {
    const { auth, log } = fakeAuth({ verify: async () => (log.push("verify"), "failed") });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(changePassword(caller(), input(), auth)).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(log).toEqual(["allowed", "verify"]);
  });

  it("the new password still counts when signing out the others fails", async () => {
    const { auth } = fakeAuth({
      signOutOthers: async () => {
        throw new Error("down");
      },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await changePassword(caller(), input(), auth)).toEqual({ changed: true });
  });

  it("refuses a short new password, extra fields and an account without e-mail", async () => {
    const { auth, log } = fakeAuth();
    for (const bad of [
      { ...body, newPassword: "kratka" },
      { ...body, userId: me },
      { newPassword: body.newPassword },
    ]) {
      await expect(changePassword(caller(), input({ body: bad }), auth)).rejects.toMatchObject({
        code: "invalid",
      });
    }
    await expect(changePassword(caller(), input({ email: null }), auth)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(log).toEqual([]);
  });
});
