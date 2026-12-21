import { fieldCaller } from "@/lib/field/api";
import { registerDevice } from "@/lib/field/push";
import { handle } from "@/lib/reports/api";

/**
 * This phone receives the signed-in user's push messages (migration 0035). Body: installationId,
 * Expo push token, platform and the device's secret (stored as its SHA-256). Idempotency-Key.
 */
export function POST(request: Request) {
  return handle(request, (caller) => registerDevice(caller, request), fieldCaller);
}
