"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { loginErrorKey, type LoginErrorKey } from "@/lib/auth/errors";
import { safeRedirectPath } from "@/lib/auth/redirect";
import { createClient } from "@/lib/supabase/server";

export type LoginState = { error: LoginErrorKey | null; email: string };

const credentials = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export async function signIn(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "");
  const parsed = credentials.safeParse({ email, password: formData.get("password") });
  if (!parsed.success) return { error: "missingFields", email };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: loginErrorKey(error), email };

  redirect(safeRedirectPath(formData.get("next")));
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
