import { fieldCaller } from "@/lib/field/api";
import { changePasswordRequest } from "@/lib/field/profile";
import { handle } from "@/lib/reports/api";

/**
 * The own password, with the current one (technician profile, migration 0034): at most 5 failed
 * attempts in 15 minutes; the other devices are signed out. Idempotency-Key. { changed: true }.
 */
export function POST(request: Request) {
  return handle(request, (caller) => changePasswordRequest(caller, request), fieldCaller);
}
