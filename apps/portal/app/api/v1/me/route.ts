import { fieldCaller, getMe } from "@/lib/field/api";
import { updateMe } from "@/lib/field/profile";
import { handle, signedInCaller } from "@/lib/reports/api";

/** The caller's own profile: id, name, role and tenant (the field app checks the role). */
export function GET(request: Request) {
  return handle(request, getMe, signedInCaller);
}

/**
 * The own name, phone, app language and notification setting (technician profile, migration
 * 0034); only the fields given change. Idempotency-Key. Answers with the whole profile.
 */
export function PATCH(request: Request) {
  return handle(request, (caller) => updateMe(caller, request), fieldCaller);
}
