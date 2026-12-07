import { z } from "zod";
import { customerRoles } from "./roles";

/** Customer fields from docs/fsd.md §5 B (AP-10, AP-11) and §8 (customer, customer_member). */
export const languages = ["bs", "de", "en"] as const;
export type Language = (typeof languages)[number];

export const customerStatuses = ["lead", "active", "paused", "cancelled"] as const;
export type CustomerStatus = (typeof customerStatuses)[number];

export const customerSources = ["facebook", "referral", "agency", "other"] as const;
export type CustomerSource = (typeof customerSources)[number];

/**
 * Countries offered for residence and billing addresses (ISO 3166-1 alpha-2): the diaspora
 * countries first, then the rest of Europe and the usual overseas destinations. Names come
 * from Intl.DisplayNames in the UI language.
 */
export const residenceCountries = [
  "DE",
  "AT",
  "CH",
  "SI",
  "BA",
  "HR",
  "RS",
  "ME",
  "MK",
  "IT",
  "FR",
  "NL",
  "BE",
  "LU",
  "DK",
  "SE",
  "NO",
  "FI",
  "IS",
  "IE",
  "GB",
  "ES",
  "PT",
  "PL",
  "CZ",
  "SK",
  "HU",
  "RO",
  "BG",
  "GR",
  "LI",
  "MT",
  "CY",
  "EE",
  "LV",
  "LT",
  "AL",
  "TR",
  "US",
  "CA",
  "AU",
  "NZ",
] as const;
export type ResidenceCountry = (typeof residenceCountries)[number];

/** Message keys for field errors; the UI translates them (locales/*.json, form.errors). */
export type FieldErrorKey = "required" | "tooLong" | "invalid" | "invalidEmail" | "invalidPhone";

const blankToNull = (value: unknown) => {
  if (typeof value === "string") return value.trim() === "" ? null : value.trim();
  return value ?? null;
};
const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;
const upper = (value: unknown) => (typeof value === "string" ? value.toUpperCase() : value);

const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToNull, schema.nullable());
const text = (max: number) => z.string().max(max, { error: "tooLong" });
const requiredText = (max: number) =>
  z
    .string({ error: "required" })
    .trim()
    .min(1, { error: "required" })
    .max(max, { error: "tooLong" });
const email = z
  .email({ error: "invalidEmail" })
  .max(254, { error: "tooLong" })
  .transform((value) => value.toLowerCase());
const phone = z
  .string()
  .regex(/^\+?[0-9 ()/-]+$/, { error: "invalidPhone" })
  .refine((value) => (value.match(/[0-9]/g) ?? []).length >= 6, { error: "invalidPhone" })
  .refine((value) => value.length <= 30, { error: "invalidPhone" });
const country = z.preprocess(upper, z.enum(residenceCountries, { error: "invalid" }));
const enumWithDefault = <const T extends readonly [string, ...string[]]>(
  values: T,
  fallback: T[number],
) => z.preprocess(blankToUndefined, z.enum(values, { error: "invalid" }).default(fallback));
const checkbox = z.preprocess(
  (value) => value === true || value === "on" || value === "true",
  z.boolean(),
);

/**
 * A customer from the portal form. Empty fields become null; the billing address is stored
 * as one object (null when every part is empty).
 */
export const customerInputSchema = z
  .object({
    name: requiredText(200),
    countryOfResidence: optional(country),
    language: enumWithDefault(languages, "bs"),
    phone: optional(phone),
    email: optional(email),
    whatsapp: optional(phone),
    billingStreet: optional(text(200)),
    billingPostalCode: optional(text(20)),
    billingCity: optional(text(100)),
    billingCountry: optional(country),
    taxNumber: optional(text(50)),
    notes: optional(text(2000)),
    status: enumWithDefault(customerStatuses, "lead"),
    source: optional(z.enum(customerSources, { error: "invalid" })),
  })
  .transform(({ billingStreet, billingPostalCode, billingCity, billingCountry, ...rest }) => {
    const address = {
      street: billingStreet,
      postalCode: billingPostalCode,
      city: billingCity,
      country: billingCountry,
    };
    const hasAddress = Object.values(address).some((part) => part !== null);
    return {
      name: rest.name,
      countryOfResidence: rest.countryOfResidence,
      language: rest.language,
      phone: rest.phone,
      email: rest.email,
      whatsapp: rest.whatsapp,
      billingAddress: hasAddress ? address : null,
      taxNumber: rest.taxNumber,
      notes: rest.notes,
      status: rest.status,
      source: rest.source,
    };
  });
export type CustomerInput = z.output<typeof customerInputSchema>;
export type BillingAddress = NonNullable<CustomerInput["billingAddress"]>;

/** A family member added by the office (AP-12). An owner can always approve costs (§3). */
export const memberInputSchema = z
  .object({
    fullName: requiredText(200),
    email: z.preprocess(blankToUndefined, z.string({ error: "required" }).trim().pipe(email)),
    phone: optional(phone),
    role: z.enum(customerRoles, { error: "invalid" }),
    canApprove: checkbox,
  })
  .transform((member) => ({
    ...member,
    canApprove: member.role === "owner" ? true : member.canApprove,
  }));
export type MemberInput = z.output<typeof memberInputSchema>;

/** The first error of each field, as a message key. */
export function fieldErrors(error: z.ZodError): Record<string, FieldErrorKey> {
  const result: Record<string, FieldErrorKey> = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if (typeof field !== "string" || field in result) continue;
    result[field] = toKey(issue.message);
  }
  return result;
}

const keys: readonly string[] = [
  "required",
  "tooLong",
  "invalid",
  "invalidEmail",
  "invalidPhone",
] satisfies FieldErrorKey[];
const toKey = (message: string): FieldErrorKey =>
  keys.includes(message) ? (message as FieldErrorKey) : "invalid";
