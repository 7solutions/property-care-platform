import { z } from "zod";
import {
  checkbox,
  email,
  enumWithDefault,
  optional,
  phone,
  requiredText,
  text,
  upper,
  blankToUndefined,
} from "./fields";
import { customerRoles } from "./roles";

export { fieldErrors, type FieldErrorKey } from "./fields";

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

const country = z.preprocess(upper, z.enum(residenceCountries, { error: "invalid" }));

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
