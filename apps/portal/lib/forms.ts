/** Text fields of a submitted form, for validation with the shared Zod schemas. */
export function formValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (key.startsWith("$ACTION") || typeof value !== "string") continue;
    values[key] = value;
  }
  return values;
}

/** Supabase Auth's answer when an account with this email already exists. */
export function isEmailTaken(error: { code?: string; status?: number } | null): boolean {
  return error?.code === "email_exists" || error?.code === "user_already_exists";
}
