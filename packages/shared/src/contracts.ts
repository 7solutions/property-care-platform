import { z } from "zod";
import { formDate } from "./date-input";
import {
  blankToUndefined,
  checkbox,
  enumWithDefault,
  integer,
  optional,
  requiredText,
  text,
} from "./fields";
import { convertMoney, currencies, money, type Currency } from "./money";

/** Contracts, packages and the price list (docs/fsd.md §5 D, AP-30 to AP-32; §8). */

export const contractStatuses = ["draft", "active", "ended"] as const;
export type ContractStatus = (typeof contractStatuses)[number];

export const serviceUnits = ["piece", "hour", "visit", "m2", "km", "flat"] as const;
export type ServiceUnit = (typeof serviceUnits)[number];

/** Highest amount accepted in a form: 100.000,00 (in cents). */
export const maxAmountCents = 10_000_000;

const moneyPattern = /^(?:[0-9]{1,3}(?:\.[0-9]{3})+|[0-9]+)(?:,[0-9]{1,2})?$/;

/**
 * An amount typed in the Bosnian format ("1.250,50": dot for thousands, comma for decimals,
 * at most two decimals), as integer cents. Parsed as text, never through floating point
 * (rule 5). A dot is accepted only between groups of three digits, so "79.5" is refused
 * instead of being read as 795.
 */
export const centsField = (min: number, max: number) =>
  z
    .string({ error: "required" })
    .trim()
    .min(1, { error: "required" })
    .regex(moneyPattern, { error: "invalidNumber" })
    .refine((value) => value.split(",")[0]!.replace(/\./g, "").length <= 13, {
      error: "outOfRange",
    })
    .transform((value) => {
      const [whole, fraction = ""] = value.split(",");
      return Number(whole!.replace(/\./g, "")) * 100 + Number(fraction.padEnd(2, "0"));
    })
    .refine((cents) => cents >= min && cents <= max, { error: "outOfRange" });

function centsParts(cents: number) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return { sign, whole: Math.floor(abs / 100), fraction: String(abs % 100).padStart(2, "0") };
}

/** "1.250,00 €", "293,37 KM": formatted from the exact decimal text, not a float. */
export function formatMoney(cents: number, currency: Currency, locale = "bs"): string {
  const { sign, whole, fraction } = centsParts(money(cents, currency).amountCents);
  const exact = `${sign}${whole}.${fraction}` as unknown as number;
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(exact);
}

/** Cents back into the form's format: 125099 → "1.250,99". */
export function centsToInput(cents: number): string {
  const { sign, whole, fraction } = centsParts(cents);
  const grouped = String(whole).replace(/\B(?=([0-9]{3})+(?![0-9]))/g, ".");
  return `${sign}${grouped},${fraction}`;
}

/**
 * Contract defaults (decided 2026-12-07): 50 € without approval, 150 € emergency limit,
 * 48 hours for the owner to respond, 30 days notice. In marks at the fixed rate.
 * Tenant-level defaults come with the company settings (AP-115).
 */
export function defaultContractTerms(currency: Currency) {
  return {
    limitWithoutApprovalCents: convertMoney(money(5000, "EUR"), currency).amountCents,
    emergencyLimitCents: convertMoney(money(15000, "EUR"), currency).amountCents,
    responseDeadlineHours: 48,
    noticePeriodDays: 30,
  };
}

/**
 * The end date is the contract's last day: it counts as ended from the next day, or once
 * marked ended. Until a daily job updates the status, queries derive it with this rule
 * (the database has the same rule in app.contract_effective_status).
 */
export function effectiveContractStatus(
  contract: { status: ContractStatus; endDate: string | null },
  today: string,
): ContractStatus {
  if (contract.status === "draft") return "draft";
  if (contract.status === "ended") return "ended";
  return contract.endDate !== null && contract.endDate < today ? "ended" : "active";
}

/** Today's calendar date (YYYY-MM-DD) in a time zone, e.g. the properties' Europe/Sarajevo. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
}

const requiredDate = z
  .string({ error: "required" })
  .trim()
  .min(1, { error: "required" })
  .pipe(formDate);

const amount = centsField(0, maxAmountCents);

const includedServices = z.preprocess(
  (value) => {
    const list =
      typeof value === "string" ? value.split(/\r?\n/) : Array.isArray(value) ? value : [];
    return [...new Set(list.map((item) => String(item).trim()).filter(Boolean))];
  },
  z.array(z.string().max(120, { error: "tooLong" })).max(30, { error: "tooLong" }),
);

/** A package of the catalogue (AP-31); included services one per line in the form. */
export const packageInputSchema = z
  .object({
    name: requiredText(80),
    description: optional(text(500)),
    visitsPerMonth: integer(1, 31),
    includedServices,
    price: amount,
    currency: enumWithDefault(currencies, "EUR"),
    active: checkbox,
  })
  .transform(({ price, ...rest }) => ({ ...rest, priceCents: price }));
export type PackageInput = z.output<typeof packageInputSchema>;

const termFields = {
  noticePeriodDays: integer(0, 365),
  limitWithoutApproval: amount,
  emergencyLimit: amount,
  responseDeadlineHours: integer(1, 720),
  scopeOfAuthority: optional(text(2000)),
  notes: optional(text(2000)),
};

type TermsIn = {
  noticePeriodDays: number;
  limitWithoutApproval: number;
  emergencyLimit: number;
  responseDeadlineHours: number;
  scopeOfAuthority: string | null;
  notes: string | null;
};

const termsOut = (v: TermsIn) => ({
  noticePeriodDays: v.noticePeriodDays,
  limitWithoutApprovalCents: v.limitWithoutApproval,
  emergencyLimitCents: v.emergencyLimit,
  responseDeadlineHours: v.responseDeadlineHours,
  scopeOfAuthority: v.scopeOfAuthority,
  notes: v.notes,
});

/**
 * A draft contract (AP-30). The price is optional: without one the package price is used, and
 * only an admin may send a different one (the database enforces it too).
 */
export const contractInputSchema = z
  .object({
    propertyId: z.uuid({ error: "invalid" }),
    packageId: z.uuid({ error: "invalid" }),
    price: z.preprocess(blankToUndefined, amount.optional()),
    startDate: requiredDate,
    ...termFields,
  })
  .transform((v) => ({
    propertyId: v.propertyId,
    packageId: v.packageId,
    priceCents: v.price ?? null,
    startDate: v.startDate,
    ...termsOut(v),
  }));
export type ContractInput = z.output<typeof contractInputSchema>;

/** What may still change on an active contract (admins only). */
export const contractTermsInputSchema = z.object(termFields).transform(termsOut);
export type ContractTermsInput = z.output<typeof contractTermsInputSchema>;

/** Ending a contract: its last day. */
export const endContractInputSchema = z.object({ endDate: requiredDate });

/** "Promijeni paket": the new package and the first day of the new contract. */
export const changePackageInputSchema = z.object({
  packageId: z.uuid({ error: "invalid" }),
  startDate: requiredDate,
});

/** An extra service of the price list (AP-32). */
export const catalogItemInputSchema = z.object({
  name: requiredText(120),
  description: optional(text(500)),
  unit: z.enum(serviceUnits, { error: "invalid" }),
  requiresApproval: checkbox,
  active: checkbox,
});
export type CatalogItemInput = z.output<typeof catalogItemInputSchema>;

export const areaInputSchema = z.object({ name: requiredText(80) });

/**
 * Prices of a service per area from the form fields price_<areaId>. An empty field means the
 * service is not offered in that area.
 */
export function servicePricesFromForm(
  values: Record<string, string | undefined>,
  areaIds: readonly string[],
):
  | { ok: true; prices: Record<string, number | null> }
  | { ok: false; fields: Record<string, "invalidNumber" | "outOfRange" | "required"> } {
  const prices: Record<string, number | null> = {};
  const fields: Record<string, "invalidNumber" | "outOfRange" | "required"> = {};
  for (const areaId of areaIds) {
    const name = `price_${areaId}`;
    const raw = (values[name] ?? "").trim();
    if (raw === "") {
      prices[areaId] = null;
      continue;
    }
    const parsed = amount.safeParse(raw);
    if (parsed.success) prices[areaId] = parsed.data;
    else fields[name] = parsed.error.issues[0]!.message as "invalidNumber" | "outOfRange";
  }
  return Object.keys(fields).length > 0 ? { ok: false, fields } : { ok: true, prices };
}
