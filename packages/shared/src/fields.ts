import { z } from "zod";

// Building blocks for the form schemas (customers, properties, inspections). Error messages
// are keys that the UI translates (locales/*.json, form.errors).

export type FieldErrorKey =
  | "required"
  | "tooLong"
  | "invalid"
  | "invalidEmail"
  | "invalidPhone"
  | "invalidNumber"
  | "outOfRange"
  | "invalidDate"
  | "invalidTime";

const keys: readonly string[] = [
  "required",
  "tooLong",
  "invalid",
  "invalidEmail",
  "invalidPhone",
  "invalidNumber",
  "outOfRange",
  "invalidDate",
  "invalidTime",
] satisfies FieldErrorKey[];

export const blankToNull = (value: unknown) => {
  if (typeof value === "string") return value.trim() === "" ? null : value.trim();
  return value ?? null;
};
export const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;
export const upper = (value: unknown) => (typeof value === "string" ? value.toUpperCase() : value);

export const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(blankToNull, schema.nullable());
export const text = (max: number) => z.string().max(max, { error: "tooLong" });
export const requiredText = (max: number) =>
  z
    .string({ error: "required" })
    .trim()
    .min(1, { error: "required" })
    .max(max, { error: "tooLong" });
export const email = z
  .email({ error: "invalidEmail" })
  .max(254, { error: "tooLong" })
  .transform((value) => value.toLowerCase());
export const phone = z
  .string()
  .regex(/^\+?[0-9 ()/-]+$/, { error: "invalidPhone" })
  .refine((value) => (value.match(/[0-9]/g) ?? []).length >= 6, { error: "invalidPhone" })
  .refine((value) => value.length <= 30, { error: "invalidPhone" });
export const enumWithDefault = <const T extends readonly [string, ...string[]]>(
  values: T,
  fallback: T[number],
) => z.preprocess(blankToUndefined, z.enum(values, { error: "invalid" }).default(fallback));
export const checkbox = z.preprocess(
  (value) => value === true || value === "on" || value === "true",
  z.boolean(),
);

/**
 * A decimal number in the Bosnian format of the UI: dot for thousands, comma for decimals
 * ("18.432,5" is 18432.5; "1.205" is 1205).
 */
export const decimal = (min: number, max: number) =>
  z.preprocess(
    (value) =>
      typeof value === "string" ? value.trim().replace(/[\s.]/g, "").replace(",", ".") : value,
    z
      .string()
      .regex(/^-?[0-9]+(\.[0-9]+)?$/, { error: "invalidNumber" })
      .transform(Number)
      .refine((value) => value >= min && value <= max, { error: "outOfRange" }),
  );

/** A whole number in a range. */
export const integer = (min: number, max: number) =>
  z.preprocess(
    (value) => (typeof value === "string" ? value.trim().replace(/[\s.]/g, "") : value),
    z
      .string()
      .regex(/^-?[0-9]+$/, { error: "invalidNumber" })
      .transform(Number)
      .refine((value) => value >= min && value <= max, { error: "outOfRange" }),
  );

/** A calendar date (YYYY-MM-DD) in the API; portal forms use formDate (date-input.ts). */
export const isoDate = z
  .string()
  .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/, { error: "invalidDate" })
  .refine(
    (value) =>
      !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
      new Date(`${value}T00:00:00Z`).toISOString().startsWith(value),
    {
      error: "invalidDate",
    },
  );

/** The first error of each field, as a message key. */
export function fieldErrors(error: z.ZodError): Record<string, FieldErrorKey> {
  const result: Record<string, FieldErrorKey> = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (typeof field !== "string" || field in result) continue;
    result[field] = keys.includes(issue.message) ? (issue.message as FieldErrorKey) : "invalid";
  }
  return result;
}
