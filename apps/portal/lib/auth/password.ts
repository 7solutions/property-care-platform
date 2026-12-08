import { z } from "zod";

/**
 * A new staff member's password (after the invite link). 12 to 72 characters: long enough for a
 * portal with customer data; 72 is bcrypt's limit in Supabase Auth. Supabase may refuse more
 * (leaked-password check), which the action reports as "weak".
 */
export const newPasswordSchema = z
  .object({
    password: z.string({ error: "tooShort" }).min(12, "tooShort").max(72, "tooLong"),
    confirmation: z.string({ error: "mismatch" }),
  })
  .refine((value) => value.password === value.confirmation, {
    message: "mismatch",
    path: ["confirmation"],
  });

export type NewPasswordErrorKey = "tooShort" | "tooLong" | "mismatch";

export function newPasswordErrorKey(error: z.ZodError): NewPasswordErrorKey {
  const message = error.issues[0]?.message;
  return message === "tooLong" || message === "mismatch" ? message : "tooShort";
}
