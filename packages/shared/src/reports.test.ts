import { describe, expect, it } from "vitest";
import { fieldErrors } from "./fields";
import {
  answersBodySchema,
  defaultMeterUnit,
  meterInputSchema,
  meterReadingsBodySchema,
  noteBodySchema,
  photoConfirmBodySchema,
  publishBodySchema,
  reopenBodySchema,
  startBodySchema,
  submitBodySchema,
  uploadBodySchema,
} from "./reports";

const item = "00000000-0000-4000-8000-000000000001";
const room = "00000000-0000-4000-8000-000000000002";
const other = "00000000-0000-4000-8000-000000000003";

const issues = (result: { success: boolean; error?: unknown }) =>
  result.success ? {} : fieldErrors(result.error as never);

describe("checklist answers (FA-20, AP-44)", () => {
  it("parses OK, issue and could-not-check answers; only issues keep urgency and on-site", () => {
    expect(
      answersBodySchema.parse({
        answers: [
          { itemId: item, roomId: room, result: "ok", urgency: "urgent", resolvedOnSite: true },
          { itemId: item, result: "issue", note: " Vlaga na zidu ", urgency: "high" },
          { itemId: other, roomId: null, result: "not_possible", note: "Zaključano" },
        ],
      }).answers,
    ).toEqual([
      {
        itemId: item,
        roomId: room,
        result: "ok",
        note: null,
        urgency: null,
        resolvedOnSite: false,
      },
      {
        itemId: item,
        roomId: null,
        result: "issue",
        note: "Vlaga na zidu",
        urgency: "high",
        resolvedOnSite: false,
      },
      {
        itemId: other,
        roomId: null,
        result: "not_possible",
        note: "Zaključano",
        urgency: null,
        resolvedOnSite: false,
      },
    ]);
  });

  it("an issue needs a note; urgency defaults to normal; resolved on site is kept", () => {
    expect(
      issues(answersBodySchema.safeParse({ answers: [{ itemId: item, result: "issue" }] })),
    ).toEqual({ answers: "required" });
    expect(
      answersBodySchema.parse({
        answers: [{ itemId: item, result: "issue", note: "Kapa slavina", resolvedOnSite: true }],
      }).answers[0],
    ).toMatchObject({ urgency: "normal", resolvedOnSite: true });
  });

  it("refuses unknown results, duplicates and empty batches", () => {
    expect(
      answersBodySchema.safeParse({ answers: [{ itemId: item, result: "fine" }] }).success,
    ).toBe(false);
    expect(
      answersBodySchema.safeParse({
        answers: [
          { itemId: item, roomId: room, result: "ok" },
          { itemId: item, roomId: room, result: "issue", note: "x" },
        ],
      }).success,
    ).toBe(false);
    expect(answersBodySchema.safeParse({ answers: [] }).success).toBe(false);
  });
});

describe("meter readings (FA-26)", () => {
  it("takes numbers or Bosnian decimal text, the client's id and an optional photo", () => {
    expect(
      meterReadingsBodySchema.parse({
        readings: [
          { id: item, meterId: room, value: 18432.5 },
          {
            id: other,
            meterId: item,
            value: "1.205,125",
            photoId: room,
            readAt: "2027-01-05T08:00:00Z",
          },
        ],
      }).readings,
    ).toEqual([
      { id: item, meterId: room, value: 18432.5, photoId: null, readAt: null },
      { id: other, meterId: item, value: 1205.125, photoId: room, readAt: "2027-01-05T08:00:00Z" },
    ]);
  });

  it("refuses negative values, more than three decimals and the same meter twice", () => {
    const one = (value: unknown) =>
      meterReadingsBodySchema.safeParse({ readings: [{ id: item, meterId: room, value }] }).success;
    expect(one(-1)).toBe(false);
    expect(one("1,2345")).toBe(false);
    expect(
      meterReadingsBodySchema.safeParse({
        readings: [
          { id: item, meterId: room, value: 1 },
          { id: other, meterId: room, value: 2 },
        ],
      }).success,
    ).toBe(false);
  });
});

describe("meters on the property page", () => {
  it("parses a meter; the unit must fit the type", () => {
    expect(
      meterInputSchema.parse({
        meterType: "electricity",
        label: " Struja VT ",
        serialNumber: "",
        unit: "kWh",
        active: "on",
      }),
    ).toEqual({
      meterType: "electricity",
      label: "Struja VT",
      serialNumber: null,
      unit: "kWh",
      active: true,
    });
    expect(
      issues(meterInputSchema.safeParse({ meterType: "water", label: "Voda", unit: "kWh" })),
    ).toEqual({ unit: "invalid" });
    expect(
      meterInputSchema.safeParse({ meterType: "gas", label: "Plin", unit: "kWh" }).success,
    ).toBe(true);
    expect(defaultMeterUnit("electricity")).toBe("kWh");
    expect(defaultMeterUnit("water")).toBe("m3");
  });
});

describe("report steps", () => {
  it("start: optional technician and a GPS pair", () => {
    expect(startBodySchema.parse({})).toEqual({
      performedBy: null,
      latitude: null,
      longitude: null,
    });
    expect(startBodySchema.parse({ performedBy: item, latitude: 45.14, longitude: 17.25 })).toEqual(
      {
        performedBy: item,
        latitude: 45.14,
        longitude: 17.25,
      },
    );
    expect(startBodySchema.safeParse({ latitude: 45.14 }).success).toBe(false);
    expect(startBodySchema.safeParse({ latitude: 95, longitude: 17 }).success).toBe(false);
  });

  it("submit: time spent in minutes, 0 to 24 h", () => {
    expect(submitBodySchema.parse({ timeSpentMinutes: "45" })).toEqual({ timeSpentMinutes: 45 });
    expect(submitBodySchema.safeParse({ timeSpentMinutes: 1441 }).success).toBe(false);
    expect(submitBodySchema.safeParse({}).success).toBe(false);
  });

  it("owner note, publish, reopen", () => {
    expect(noteBodySchema.parse({ ownerNote: "  " })).toEqual({ ownerNote: null });
    expect(publishBodySchema.parse({})).toEqual({ ownerNote: undefined });
    expect(publishBodySchema.parse({ ownerNote: "Sve u redu." })).toEqual({
      ownerNote: "Sve u redu.",
    });
    expect(noteBodySchema.safeParse({ ownerNote: "x".repeat(4001) }).success).toBe(false);
    expect(issues(reopenBodySchema.safeParse({ reason: "" }))).toEqual({ reason: "required" });
  });

  it("uploads: the client chooses the photo id, so a retry is the same photo", () => {
    expect(uploadBodySchema.parse({ workOrderId: item, photoId: other })).toEqual({
      workOrderId: item,
      photoId: other,
    });
    expect(photoConfirmBodySchema.parse({ photoId: other })).toEqual({
      photoId: other,
      roomId: null,
      answerId: null,
      itemId: null,
      takenAt: null,
      latitude: null,
      longitude: null,
    });
    expect(photoConfirmBodySchema.safeParse({ photoId: other, takenAt: "yesterday" }).success).toBe(
      false,
    );
  });

  it("the field app names a photo's answer by item and room, with where it was taken (FA-22)", () => {
    expect(
      photoConfirmBodySchema.parse({
        photoId: other,
        itemId: item,
        roomId: room,
        takenAt: "2030-01-10T08:00:00+01:00",
        latitude: 45.1449,
        longitude: "17.2546",
      }),
    ).toEqual({
      photoId: other,
      itemId: item,
      roomId: room,
      answerId: null,
      takenAt: "2030-01-10T08:00:00+01:00",
      latitude: 45.1449,
      longitude: 17.2546,
    });
    // Either the answer id (portal) or the item (app), not both.
    expect(
      issues(photoConfirmBodySchema.safeParse({ photoId: other, itemId: item, answerId: room })),
    ).toEqual({ itemId: "invalid" });
    // Both coordinates or neither, in range.
    expect(issues(photoConfirmBodySchema.safeParse({ photoId: other, latitude: 45 }))).toEqual({
      latitude: "invalid",
    });
    expect(
      issues(photoConfirmBodySchema.safeParse({ photoId: other, latitude: 91, longitude: 17 })),
    ).toEqual({ latitude: "outOfRange" });
    expect(
      issues(photoConfirmBodySchema.safeParse({ photoId: other, latitude: 45, longitude: -181 })),
    ).toEqual({ longitude: "outOfRange" });
  });
});
