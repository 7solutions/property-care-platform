"use server";

import { redirect } from "next/navigation";
import { paths } from "@/lib/auth/access";
import {
  newPasswordErrorKey,
  newPasswordSchema,
  type NewPasswordErrorKey,
} from "@/lib/auth/password";
import { createClient } from "@/lib/supabase/server";

export type SetPasswordErrorKey = NewPasswordErrorKey | "weak" | "unavailable";
export type SetPasswordState = { error: SetPasswordErrorKey | null };

/** The invited staff member's first password; then on to two-factor login (portal staff). */
export async function setPassword(
  _previous: SetPasswordState,
  formData: FormData,
): Promise<SetPasswordState> {
  const parsed = newPasswordSchema.safeParse({
    password: formData.get("password") ?? undefined,
    confirmation: formData.get("confirmation") ?? undefined,
  });
  if (!parsed.success) return { error: newPasswordErrorKey(parsed.error) };

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims) redirect(paths.login);
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "weak_password") return { error: "weak" };
    console.error("Setting the first password failed", error.code ?? "", error.message);
    return { error: "unavailable" };
  }
  // Office staff at aal1 go on to set up two-factor login; anyone else lands on the start page.
  redirect(paths.enroll);
}
