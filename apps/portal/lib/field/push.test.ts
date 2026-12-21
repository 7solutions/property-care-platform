import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/access";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const { registerDevice, unregisterDevice } = await import("./push");

const session: Session = {
  userId: "00000000-0000-4000-8000-000000000002",
  email: "t@example.com",
  tenantId: "00000000-0000-4000-8000-000000000001",
  staffRole: "technician",
  aal: "aal2",
};
const installationId = "6f1c1f3e-8a43-4c35-9d55-1d6b7a0f3c11";
const secret = "A".repeat(43);
const secretHash = createHash("sha256").update(secret).digest("hex");
const body = {
  installationId,
  token: "ExponentPushToken[abcdefghij0123456789]",
  platform: "android",
  secret,
};

type RpcResult = { data: unknown; error: { code?: string; message: string } | null };

function client(result: RpcResult = { data: null, error: null }) {
  const calls: [string, unknown][] = [];
  return {
    calls,
    supabase: {
      rpc: (name: string, args: unknown) => {
        calls.push([name, args]);
        return Promise.resolve(result);
      },
    } as never,
  };
}

const post = (value: unknown) =>
  new Request("http://localhost/api/v1/push-devices", {
    method: "POST",
    body: JSON.stringify(value),
  });

describe("POST /api/v1/push-devices: this phone receives the user's push messages", () => {
  it("registers with the caller's token; only the secret's SHA-256 leaves the API", async () => {
    const { supabase, calls } = client();
    expect(await registerDevice({ supabase, session }, post(body))).toEqual({ registered: true });
    expect(calls).toEqual([
      [
        "register_push_device",
        {
          p_installation: installationId,
          p_token: body.token,
          p_platform: "android",
          p_secret_hash: secretHash,
        },
      ],
    ]);
    expect(JSON.stringify(calls)).not.toContain(secret);
  });

  it("refuses a bad token, platform, secret or an extra field before the database", async () => {
    for (const wrong of [
      { ...body, token: "not-a-token" },
      { ...body, platform: "windows" },
      { ...body, secret: "short" },
      { ...body, installationId: "x" },
      { ...body, userId: session.userId },
    ]) {
      const { supabase, calls } = client();
      await expect(registerDevice({ supabase, session }, post(wrong))).rejects.toMatchObject({
        code: "invalid",
      });
      expect(calls).toEqual([]);
    }
  });

  it("the database's refusal comes back as forbidden", async () => {
    const { supabase } = client({ data: null, error: { code: "42501", message: "Not allowed" } });
    await expect(registerDevice({ supabase, session }, post(body))).rejects.toMatchObject({
      code: "forbidden",
    });
  });
});

describe("DELETE /api/v1/push-devices/{installationId}: removed with the device's secret", () => {
  const request = (headers: Record<string, string> = {}) =>
    new Request(`http://localhost/api/v1/push-devices/${installationId}`, {
      method: "DELETE",
      headers,
    });

  it("passes the secret's hash to the service role; 204 whether or not a device matched", async () => {
    for (const matched of [true, false]) {
      const calls: [string, string][] = [];
      const response = await unregisterDevice(
        request({ "x-device-secret": secret }),
        installationId,
        async (installation, hash) => {
          calls.push([installation, hash]);
          return matched;
        },
      );
      expect(response.status).toBe(204);
      expect(calls).toEqual([[installationId, secretHash]]);
    }
  });

  it("without a valid secret or id nothing is asked", async () => {
    const calls: unknown[] = [];
    const remove = async (...args: unknown[]) => (calls.push(args), true);
    expect((await unregisterDevice(request(), installationId, remove)).status).toBe(400);
    expect(
      (await unregisterDevice(request({ "x-device-secret": "short" }), installationId, remove))
        .status,
    ).toBe(400);
    expect(
      (await unregisterDevice(request({ "x-device-secret": secret }), "not-a-uuid", remove)).status,
    ).toBe(400);
    expect(calls).toEqual([]);
  });

  it("a failing database answers 500, never the details", async () => {
    const response = await unregisterDevice(
      request({ "x-device-secret": secret }),
      installationId,
      async () => {
        throw new Error("connection refused at db.internal");
      },
    );
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("db.internal");
  });
});
