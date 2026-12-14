import { z } from "zod";
import { blankToNull, checkbox, optional, requiredText, text } from "./fields";
import { meterTypes, type MeterType } from "./properties";

/**
 * Visit reports (docs/fsd.md §4.1 steps 4–6, §5 E AP-44/AP-45, §6 FA-20–FA-26, §8): checklist
 * answers, meter readings and photos, entered by the office in the pilot and by the field app
 * later, through the same API (/api/v1/work-orders/{id}/…). The bodies below are that API's.
 */

export const answerResults = ["ok", "issue", "not_possible"] as const;
export type AnswerResult = (typeof answerResults)[number];

/** A finding's urgency; it becomes the proposed intervention's priority. */
export const findingUrgencies = ["normal", "high", "urgent"] as const;
export type FindingUrgency = (typeof findingUrgencies)[number];

export const meterUnits = ["kWh", "m3"] as const;
export type MeterUnit = (typeof meterUnits)[number];

/** Units each meter type may use: gas is billed in m³ or kWh. */
export const meterTypeUnits: Record<MeterType, readonly MeterUnit[]> = {
  electricity: ["kWh"],
  water: ["m3"],
  gas: ["m3", "kWh"],
};
export const defaultMeterUnit = (type: MeterType): MeterUnit => meterTypeUnits[type][0]!;

/** FA-26: lower than the last reading, or more than three times the previous daily use. */
export const meterWarnings = ["decreased", "unusual"] as const;
export type MeterWarning = (typeof meterWarnings)[number];

/** A meter reading in thousandths (the database keeps three decimals), as an exact integer. */
const thousandths = (value: number) => BigInt(Math.round(value * 1000));

/**
 * The rule of app.meter_warning (migration 0015, made exact in 0028), for the app to warn at
 * once (FA-26): "decreased" below the previous reading; "unusual" when the daily use since the
 * previous reading is more than three times the daily use between the two readings before it,
 * or any use after a period without use; null otherwise and without enough history. Only
 * readings before `readAt` count. Integer arithmetic, so the boundary (exactly three times) is
 * decided the same way as in the database.
 */
export function meterWarning(
  value: number,
  readAt: string,
  history: readonly { value: number; readAt: string }[],
): MeterWarning | null {
  const at = Date.parse(readAt);
  const earlier = history
    .map((reading) => ({ value: thousandths(reading.value), at: Date.parse(reading.readAt) }))
    .filter((reading) => reading.at < at)
    .sort((a, b) => b.at - a.at);
  const previous = earlier[0];
  if (!previous) return null;
  const current = thousandths(value);
  if (current < previous.value) return "decreased";
  const before = earlier.find((reading) => reading.at < previous.at);
  if (!before) return null;

  const useNow = current - previous.value;
  const usePrevious = previous.value - before.value;
  const elapsedNow = BigInt(at - previous.at);
  const elapsedPrevious = BigInt(previous.at - before.at);
  const zero = BigInt(0);
  if (usePrevious === zero) return useNow > zero ? "unusual" : null;
  // useNow / elapsedNow > 3 · usePrevious / elapsedPrevious, without dividing.
  if (usePrevious > zero && useNow * elapsedPrevious > BigInt(3) * usePrevious * elapsedNow) {
    return "unusual";
  }
  return null;
}

export const reportEntryChannels = ["portal", "field_app"] as const;
export type ReportEntryChannel = (typeof reportEntryChannels)[number];

const id = z.uuid({ error: "invalid" });
const nullableId = z.preprocess(blankToNull, id.nullable());
const instant = z.preprocess(blankToNull, z.iso.datetime({ offset: true }).nullable());
const numberText = (value: unknown) => (typeof value === "number" ? String(value) : value);

// --- Checklist answers -----------------------------------------------------------------------

const answerSchema = z
  .object({
    itemId: id,
    roomId: nullableId,
    result: z.enum(answerResults, { error: "invalid" }),
    note: optional(text(2000)),
    urgency: z.preprocess(blankToNull, z.enum(findingUrgencies, { error: "invalid" }).nullable()),
    resolvedOnSite: checkbox,
  })
  .superRefine((answer, context) => {
    if (answer.result === "issue" && answer.note === null) {
      context.addIssue({ code: "custom", path: ["note"], message: "required" });
    }
  })
  .transform((answer) =>
    answer.result === "issue"
      ? { ...answer, urgency: answer.urgency ?? ("normal" as const) }
      : { ...answer, urgency: null, resolvedOnSite: false },
  );
export type ChecklistAnswerInput = z.output<typeof answerSchema>;

/** One batch of answers; an answer is the item, and the room for items checked per room. */
export const answersBodySchema = z.object({
  answers: z
    .array(answerSchema)
    .min(1, { error: "required" })
    .max(500, { error: "tooLong" })
    .superRefine((answers, context) => {
      const seen = new Set<string>();
      answers.forEach((answer, index) => {
        const key = `${answer.itemId}/${answer.roomId ?? ""}`;
        if (seen.has(key)) context.addIssue({ code: "custom", path: [index], message: "invalid" });
        seen.add(key);
      });
    }),
});

// --- Meters and readings ---------------------------------------------------------------------

/** A meter reading: up to three decimals, never negative (numeric(14,3) in the database). */
export const meterValue = z.preprocess(
  (value) =>
    typeof value === "string"
      ? value.trim().replace(/[\s.]/g, "").replace(",", ".")
      : numberText(value),
  z
    .string({ error: "required" })
    .regex(/^[0-9]{1,11}(\.[0-9]{1,3})?$/, { error: "invalidNumber" })
    .transform(Number),
);

export const meterReadingsBodySchema = z.object({
  readings: z
    .array(
      z.object({
        /** Chosen by the client, so a retried batch updates the same reading. */
        id,
        meterId: id,
        value: meterValue,
        photoId: nullableId,
        readAt: instant,
      }),
    )
    .min(1, { error: "required" })
    .max(50, { error: "tooLong" })
    .superRefine((readings, context) => {
      const seen = new Set<string>();
      readings.forEach((reading, index) => {
        if (seen.has(reading.meterId)) {
          context.addIssue({ code: "custom", path: [index], message: "invalid" });
        }
        seen.add(reading.meterId);
      });
    }),
});
export type MeterReadingInput = z.output<typeof meterReadingsBodySchema>["readings"][number];

/** A meter on the property page ("Struja VT", "Voda kupatilo"). */
export const meterInputSchema = z
  .object({
    meterType: z.enum(meterTypes, { error: "invalid" }),
    label: requiredText(60),
    serialNumber: optional(text(60)),
    unit: z.enum(meterUnits, { error: "invalid" }),
    active: checkbox,
  })
  .superRefine((meter, context) => {
    if (!meterTypeUnits[meter.meterType].includes(meter.unit)) {
      context.addIssue({ code: "custom", path: ["unit"], message: "invalid" });
    }
  });
export type MeterInput = z.output<typeof meterInputSchema>;

// --- Report steps ----------------------------------------------------------------------------

const coordinate = (limit: number) =>
  z.preprocess(
    (value) => blankToNull(numberText(value)),
    z.coerce
      .number({ error: "invalidNumber" })
      .min(-limit, { error: "outOfRange" })
      .max(limit, {
        error: "outOfRange",
      })
      .nullable(),
  );

/** In progress: the office names the technician who did the visit; the app sends its GPS. */
export const startBodySchema = z
  .object({
    performedBy: nullableId,
    latitude: coordinate(90),
    longitude: coordinate(180),
  })
  .superRefine((start, context) => {
    if ((start.latitude === null) !== (start.longitude === null)) {
      context.addIssue({ code: "custom", path: ["latitude"], message: "invalid" });
    }
  });

export const submitBodySchema = z.object({
  timeSpentMinutes: z.preprocess(
    (value) => (typeof value === "string" ? value.trim() : numberText(value)),
    z
      .string({ error: "required" })
      .regex(/^[0-9]+$/, { error: "invalidNumber" })
      .transform(Number)
      .refine((value) => value <= 1440, { error: "outOfRange" }),
  ),
});

/** The owner note, shown with the published report; blank clears it. */
export const noteBodySchema = z.object({ ownerNote: optional(text(4000)) });

/** Publishing may save the note in the same step; without one the saved note stays. */
export const publishBodySchema = z.object({
  ownerNote: z.preprocess(
    (value) => (value === undefined ? undefined : blankToNull(value)),
    text(4000).nullable().optional(),
  ),
});

export const reopenBodySchema = z.object({ reason: requiredText(500) });

/** A signed upload URL; the client chooses the photo id, so a retry is the same photo. */
export const uploadBodySchema = z.object({ workOrderId: id, photoId: id });

/**
 * Step 2 of a photo. The portal names the answer by its id; the field app, which makes its ids
 * on the phone, names it by item and room (`itemId` + `roomId`), and the server finds the
 * answer (public.work_order_photo_answer checks item and room against the order).
 */
export const photoConfirmBodySchema = z
  .object({
    photoId: id,
    roomId: nullableId,
    answerId: nullableId,
    itemId: nullableId,
    /** The capture time: EXIF first, else when the app took it. */
    takenAt: instant,
    /** Where it was taken (FA-22): both or neither. */
    latitude: coordinate(90),
    longitude: coordinate(180),
  })
  .superRefine((photo, context) => {
    if (photo.itemId !== null && photo.answerId !== null) {
      context.addIssue({ code: "custom", path: ["itemId"], message: "invalid" });
    }
    if ((photo.latitude === null) !== (photo.longitude === null)) {
      context.addIssue({ code: "custom", path: ["latitude"], message: "invalid" });
    }
  });
