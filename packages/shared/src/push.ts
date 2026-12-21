import { z } from "zod";

// Push notifications to the field app (decided 2026-12-17, migration 0035). The server sends
// what the technician sees of an order: assigned, rescheduled, unassigned or cancelled. The
// message carries only the order's id, the kind and the localized time window; never the
// property, the owner or the address.

export const pushKinds = ["assigned", "rescheduled", "unassigned", "cancelled"] as const;
export type PushKind = (typeof pushKinds)[number];

export const pushStatuses = ["pending", "sending", "sent", "failed", "skipped"] as const;

export const pushPlatforms = ["android", "ios"] as const;

/** Expo's push token, e.g. ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx] (checked in the database too). */
export const expoPushTokenSchema = z
  .string()
  .max(200)
  .regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$/);

/** The device's secret: 32 random bytes, base64url. Only its SHA-256 is stored. */
export const deviceSecretSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/);

/** The installation's own id (a UUID the app makes once and keeps). */
export const installationIdSchema = z.string().uuid();

/** POST /api/v1/push-devices: this phone receives the signed-in user's push messages. */
export const pushDeviceBodySchema = z
  .object({
    installationId: installationIdSchema,
    token: expoPushTokenSchema,
    platform: z.enum(pushPlatforms),
    secret: deviceSecretSchema,
  })
  .strict();
export type PushDeviceBody = z.infer<typeof pushDeviceBodySchema>;

/** What a push message carries for the app (tapping it opens the order or the list). */
export const pushDataSchema = z.object({
  orderId: z.string().uuid(),
  kind: z.enum(pushKinds),
});
export type PushData = z.infer<typeof pushDataSchema>;
