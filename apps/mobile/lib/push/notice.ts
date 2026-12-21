import { pushDataSchema } from "@pcp/shared";
import { z } from "zod";

/**
 * Where a tapped notification leads: a push about an order the technician still has (assigned,
 * rescheduled) and the app's own notices open the order; an order taken away or cancelled
 * opens the list (its detail is no longer theirs).
 */
export function noticeTarget(
  data: unknown,
): { screen: "order"; orderId: string } | { screen: "list" } | null {
  const push = pushDataSchema.safeParse(data);
  if (push.success) {
    return push.data.kind === "unassigned" || push.data.kind === "cancelled"
      ? { screen: "list" }
      : { screen: "order", orderId: push.data.orderId };
  }
  const local = z.object({ orderId: z.string().min(1) }).safeParse(data);
  return local.success ? { screen: "order", orderId: local.data.orderId } : null;
}

/** Whether a notification is one of the server's push messages (the app then syncs at once). */
export function isPushMessage(data: unknown): boolean {
  return pushDataSchema.safeParse(data).success;
}
