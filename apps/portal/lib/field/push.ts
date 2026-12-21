import "server-only";
import {
  canonicalJson,
  deviceSecretSchema,
  installationIdSchema,
  pushDeviceBodySchema,
} from "@pcp/shared";
import { errorResponse, parseBody, readJson } from "@/lib/reports/api";
import { idempotencyKey, sha256, withIdempotencyKey } from "@/lib/reports/commands";
import { ReportError, fromDbError } from "@/lib/reports/errors";
import type { ReportCaller } from "@/lib/reports/service";
import { createAdminClient } from "@/lib/supabase/admin";

// The phones that receive a user's push messages (decided 2026-12-17, migration 0035).
//
// POST /api/v1/push-devices registers this phone for the signed-in user through
// public.register_push_device with the caller's own token (a phone that changes hands moves to
// the new user). The device's secret is stored only as its SHA-256.
//
// DELETE /api/v1/push-devices/{installationId} removes it with the secret in x-device-secret and
// without a session: at sign-out the app may be offline, and it sends the removal later, when
// nobody is signed in. Always 204 (it never tells whether a device matched).

/** POST /api/v1/push-devices */
export async function registerDevice(
  caller: ReportCaller,
  request: Request,
): Promise<{ registered: true }> {
  const key = idempotencyKey(request);
  const body = parseBody(await readJson(request), pushDeviceBodySchema);
  const secretHash = sha256(body.secret);
  const write = async () => {
    const { error } = await caller.supabase.rpc("register_push_device", {
      p_installation: body.installationId,
      p_token: body.token,
      p_platform: body.platform,
      p_secret_hash: secretHash,
    });
    if (error) throw fromDbError("Push device registration failed", error);
    return { registered: true as const };
  };
  if (key === null) return write();
  // The key's request hash holds the secret's hash only, never the secret.
  return (await withIdempotencyKey(
    caller,
    key,
    {
      method: "POST",
      path: "/api/v1/push-devices",
      bodyHash: sha256(canonicalJson({ ...body, secret: secretHash })),
    },
    write,
  )) as { registered: true };
}

/** DELETE /api/v1/push-devices/{installationId} */
export async function unregisterDevice(
  request: Request,
  installationId: string,
  remove: (installationId: string, secretHash: string) => Promise<boolean> = removeWithServiceRole,
): Promise<Response> {
  const id = installationIdSchema.safeParse(installationId);
  const secret = deviceSecretSchema.safeParse(request.headers.get("x-device-secret"));
  if (!id.success || !secret.success) {
    return errorResponse(new ReportError("invalid", "The device or its secret is not valid"));
  }
  try {
    await remove(id.data, sha256(secret.data));
  } catch (error) {
    return errorResponse(error);
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

async function removeWithServiceRole(installationId: string, secretHash: string) {
  const { data, error } = await createAdminClient().rpc("unregister_push_device", {
    p_installation: installationId,
    p_secret_hash: secretHash,
  });
  if (error) throw fromDbError("Push device removal failed", error);
  return data === true;
}
