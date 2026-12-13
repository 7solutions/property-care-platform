import { getMe } from "@/lib/field/api";
import { handle, signedInCaller } from "@/lib/reports/api";

/** The caller's own profile: id, name, role and tenant (the field app checks the role). */
export function GET(request: Request) {
  return handle(request, getMe, signedInCaller);
}
