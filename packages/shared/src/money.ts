import { z } from "zod";

/**
 * Money is always integer cents plus a currency code. Never use floats for amounts.
 * See CLAUDE.md, rule 5.
 */
export const currencies = ["EUR", "BAM"] as const;
export type Currency = (typeof currencies)[number];

export const currencySchema = z.enum(currencies);

export const moneySchema = z.object({
  amountCents: z.number().int().safe(),
  currency: currencySchema,
});

export type Money = z.infer<typeof moneySchema>;

/** Fixed rate of the convertible mark: 1 EUR = 1.95583 BAM. */
export const EUR_TO_BAM_RATE = "1.95583";
const RATE_NUMERATOR = 195_583n;
const RATE_DENOMINATOR = 100_000n;

export function money(amountCents: number, currency: Currency): Money {
  if (!Number.isSafeInteger(amountCents)) {
    throw new RangeError(`Money amount must be a safe integer number of cents, got ${amountCents}`);
  }
  return { amountCents, currency };
}

/**
 * The one rounding rule for money (decided 2026-12-09, provisional until the accountant
 * confirms): integer division rounding half up, i.e. half away from zero (for the non-negative
 * amounts of quotes this is plain half-up). The database mirrors it in app.round_money
 * (Postgres round(numeric) rounds half away from zero too); a test compares both.
 */
export function divideRounded(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new RangeError("The denominator must be positive");
  const negative = numerator < 0n;
  const abs = negative ? -numerator : numerator;
  const rounded = (2n * abs + denominator) / (2n * denominator);
  return negative ? -rounded : rounded;
}

export function convertMoney(value: Money, to: Currency): Money {
  if (value.currency === to) return value;
  const cents = BigInt(value.amountCents);
  const converted =
    to === "BAM"
      ? divideRounded(cents * RATE_NUMERATOR, RATE_DENOMINATOR)
      : divideRounded(cents * RATE_DENOMINATOR, RATE_NUMERATOR);
  return money(Number(converted), to);
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) {
    throw new Error(`Cannot add ${a.currency} and ${b.currency}: convert to one currency first`);
  }
  return money(a.amountCents + b.amountCents, a.currency);
}
