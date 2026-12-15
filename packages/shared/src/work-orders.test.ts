import { describe, expect, it } from "vitest";
import { fieldErrors } from "./fields";
import {
  addDays,
  assignInputSchema,
  cancelInputSchema,
  canCancelWorkOrder,
  canEditWorkOrder,
  canRestoreWorkOrder,
  checklistItemsFromForm,
  checklistTemplateInputSchema,
  localToUtc,
  moveWindow,
  nextMonthStart,
  planningStatus,
  utcToLocal,
  weekDays,
  weekStart,
  workOrderInputSchema,
  workOrderStatuses,
  workOrderTypes,
} from "./work-orders";

const uuid = "00000000-0000-4000-8000-000000000001";
const uuid2 = "00000000-0000-4000-8000-000000000002";
const tz = "Europe/Sarajevo";

describe("work order types and statuses (docs/fsd.md §4)", () => {
  it("has every type of field work", () => {
    expect(workOrderTypes).toEqual([
      "visit",
      "intervention",
      "arrival_preparation",
      "final_cleaning",
      "seasonal",
      "sensor_installation",
      "initial_inspection",
    ]);
  });

  it("has every status of the flow", () => {
    expect(workOrderStatuses).toEqual([
      "draft",
      "awaiting_approval",
      "scheduled",
      "in_progress",
      "completed",
      "reviewed",
      "invoiced",
      "cancelled",
      "rejected",
    ]);
  });
});

describe("planning status: Draft until both date and technician are set", () => {
  it("is scheduled only with a date and a technician", () => {
    expect(planningStatus({ windowFrom: "2027-01-05T07:00:00Z", technicianId: uuid })).toBe(
      "scheduled",
    );
    expect(planningStatus({ windowFrom: null, technicianId: uuid })).toBe("draft");
    expect(planningStatus({ windowFrom: "2027-01-05T07:00:00Z", technicianId: null })).toBe(
      "draft",
    );
  });

  it("the office edits drafts and scheduled orders, cancels open ones and restores cancelled ones", () => {
    expect(canEditWorkOrder("draft")).toBe(true);
    expect(canEditWorkOrder("scheduled")).toBe(true);
    for (const status of [
      "in_progress",
      "completed",
      "reviewed",
      "invoiced",
      "cancelled",
    ] as const) {
      expect(canEditWorkOrder(status), status).toBe(false);
    }
    expect(canCancelWorkOrder("draft")).toBe(true);
    expect(canCancelWorkOrder("scheduled")).toBe(true);
    expect(canCancelWorkOrder("awaiting_approval")).toBe(true);
    expect(canCancelWorkOrder("in_progress")).toBe(false);
    expect(canCancelWorkOrder("completed")).toBe(false);
    expect(canRestoreWorkOrder("cancelled")).toBe(true);
    expect(canRestoreWorkOrder("rejected")).toBe(false);
  });
});

describe("times in the properties' time zone (rule 6)", () => {
  it("converts a local date and time to UTC, across the daylight saving change", () => {
    expect(localToUtc("2026-12-08", "08:00", tz)).toBe("2026-12-08T07:00:00.000Z");
    expect(localToUtc("2027-03-28", "08:00", tz)).toBe("2027-03-28T06:00:00.000Z");
    expect(localToUtc("2027-03-27", "08:00", tz)).toBe("2027-03-27T07:00:00.000Z");
    expect(localToUtc("2027-10-31", "08:00", tz)).toBe("2027-10-31T07:00:00.000Z");
    expect(localToUtc("2027-07-01", "00:30", tz)).toBe("2027-06-30T22:30:00.000Z");
  });

  it("and back", () => {
    expect(utcToLocal("2026-12-08T07:00:00Z", tz)).toEqual({ date: "2026-12-08", time: "08:00" });
    expect(utcToLocal("2027-06-30T22:30:00Z", tz)).toEqual({ date: "2027-07-01", time: "00:30" });
  });

  it("weeks start on Monday", () => {
    expect(weekStart("2026-12-07")).toBe("2026-12-07");
    expect(weekStart("2026-12-13")).toBe("2026-12-07");
    expect(weekStart("2027-01-01")).toBe("2026-12-28");
    expect(weekDays("2026-12-07")).toEqual([
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
    ]);
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2026-12-07", -7)).toBe("2026-11-30");
  });

  it("the next month starts on its first day", () => {
    expect(nextMonthStart("2026-12-07")).toBe("2027-01-01");
    expect(nextMonthStart("2027-01-31")).toBe("2027-02-01");
  });
});

describe("moveWindow: dropping an order on another day", () => {
  it("keeps the local time of day and the length", () => {
    expect(
      moveWindow(
        { windowFrom: "2026-12-08T07:30:00Z", windowTo: "2026-12-08T09:00:00Z" },
        "2026-12-10",
        tz,
      ),
    ).toEqual({ windowFrom: "2026-12-10T07:30:00.000Z", windowTo: "2026-12-10T09:00:00.000Z" });
  });

  it("keeps the local time across the daylight saving change", () => {
    expect(
      moveWindow(
        { windowFrom: "2027-03-26T07:00:00Z", windowTo: "2027-03-26T08:00:00Z" },
        "2027-03-29",
        tz,
      ),
    ).toEqual({ windowFrom: "2027-03-29T06:00:00.000Z", windowTo: "2027-03-29T07:00:00.000Z" });
  });

  it("an order without a time gets 08:00–10:00", () => {
    expect(moveWindow({ windowFrom: null, windowTo: null }, "2026-12-09", tz)).toEqual({
      windowFrom: "2026-12-09T07:00:00.000Z",
      windowTo: "2026-12-09T09:00:00.000Z",
    });
  });
});

describe("workOrderInputSchema (AP-43)", () => {
  const valid = {
    propertyId: uuid,
    type: "intervention",
    priority: "high",
    description: "Curi slavina u kupatilu.",
    date: "2026-12-09",
    timeFrom: "08:30",
    timeTo: "10:00",
    technicianId: uuid2,
  };

  it("parses an order with a window in local time, stored in UTC", () => {
    expect(workOrderInputSchema.parse(valid)).toEqual({
      propertyId: uuid,
      type: "intervention",
      priority: "high",
      description: "Curi slavina u kupatilu.",
      windowFrom: "2026-12-09T07:30:00.000Z",
      windowTo: "2026-12-09T09:00:00.000Z",
      technicianId: uuid2,
      checklistTemplateId: null,
    });
  });

  it("without a date there is no window; priority defaults to normal", () => {
    const parsed = workOrderInputSchema.parse({ propertyId: uuid, type: "visit" });
    expect(parsed).toMatchObject({ windowFrom: null, windowTo: null, priority: "normal" });
    expect(parsed.technicianId).toBeNull();
  });

  it("a date without times gets 08:00–10:00", () => {
    expect(
      workOrderInputSchema.parse({ propertyId: uuid, type: "visit", date: "2026-12-09" }),
    ).toMatchObject({
      windowFrom: "2026-12-09T07:00:00.000Z",
      windowTo: "2026-12-09T09:00:00.000Z",
    });
  });

  it("checks the window and the fields", () => {
    const errors = (input: Record<string, unknown>) =>
      fieldErrors(workOrderInputSchema.safeParse({ ...valid, ...input }).error!);
    expect(errors({ timeTo: "08:00" })).toEqual({ timeTo: "outOfRange" });
    expect(errors({ timeFrom: "25:00" })).toEqual({ timeFrom: "invalidTime" });
    expect(errors({ timeFrom: "2:26 PM" })).toEqual({ timeFrom: "invalidTime" });
    expect(errors({ date: "", timeFrom: "08:00" })).toEqual({ date: "required" });
    expect(errors({ date: "2026-02-30" })).toEqual({ date: "invalidDate" });
    expect(errors({ date: "30.02.2026" })).toEqual({ date: "invalidDate" });
    expect(errors({ date: "12/09/2026" })).toEqual({ date: "invalidDate" });
    expect(errors({ type: "party" })).toEqual({ type: "invalid" });
    expect(errors({ propertyId: "x" })).toEqual({ propertyId: "invalid" });
  });

  it("reads the portal's dd.mm.yyyy and 24-hour times regardless of the browser", () => {
    expect(
      workOrderInputSchema.parse({
        ...valid,
        date: "15.12.2026",
        timeFrom: "14:26",
        timeTo: "1600",
      }),
    ).toMatchObject({
      windowFrom: "2026-12-15T13:26:00.000Z",
      windowTo: "2026-12-15T15:00:00.000Z",
    });
    expect(
      workOrderInputSchema.parse({ ...valid, date: "1.7.2027", timeFrom: "0:30", timeTo: "1.30" }),
    ).toMatchObject({
      windowFrom: "2027-06-30T22:30:00.000Z",
      windowTo: "2027-06-30T23:30:00.000Z",
    });
  });

  it("refuses a time skipped by the change to summer time", () => {
    const errors = (input: Record<string, unknown>) =>
      fieldErrors(workOrderInputSchema.safeParse({ ...valid, ...input }).error!);
    expect(errors({ date: "28.03.2027", timeFrom: "02:30", timeTo: "04:00" })).toEqual({
      timeFrom: "invalidTime",
    });
    expect(errors({ date: "28.03.2027", timeFrom: "01:00", timeTo: "02:15" })).toEqual({
      timeTo: "invalidTime",
    });
  });
});

describe("assign and cancel", () => {
  it("assigning sets technician and window; both may be cleared", () => {
    expect(
      assignInputSchema.parse({
        technicianId: uuid,
        date: "2026-12-09",
        timeFrom: "09:00",
        timeTo: "10:30",
      }),
    ).toEqual({
      technicianId: uuid,
      windowFrom: "2026-12-09T08:00:00.000Z",
      windowTo: "2026-12-09T09:30:00.000Z",
    });
    expect(assignInputSchema.parse({ technicianId: "", date: "" })).toEqual({
      technicianId: null,
      windowFrom: null,
      windowTo: null,
    });
  });

  it("cancelling needs a reason", () => {
    expect(cancelInputSchema.parse({ reason: " Vlasnik otkazao " })).toEqual({
      reason: "Vlasnik otkazao",
    });
    expect(fieldErrors(cancelInputSchema.safeParse({ reason: "" }).error!)).toEqual({
      reason: "required",
    });
  });
});

describe("checklist templates", () => {
  it("parses a template", () => {
    expect(
      checklistTemplateInputSchema.parse({
        name: "Obilazak Comfort",
        workOrderType: "visit",
        packageId: uuid,
        active: "on",
      }),
    ).toEqual({ name: "Obilazak Comfort", workOrderType: "visit", packageId: uuid, active: true });
    expect(
      checklistTemplateInputSchema.parse({
        name: "Obilazak",
        workOrderType: "visit",
        packageId: "",
      }).packageId,
    ).toBeNull();
  });

  it("reads the item rows of the form, skipping empty ones and keeping their ids", () => {
    expect(
      checklistItemsFromForm({
        item_text_0: "Provjetriti prostorije",
        item_room_0: "on",
        item_id_0: uuid,
        item_text_1: "  ",
        item_text_2: "Fotografisati brojila",
        item_photo_2: "on",
      }),
    ).toEqual({
      ok: true,
      items: [
        { id: uuid, text: "Provjetriti prostorije", photoRequired: false, perRoom: true },
        { id: null, text: "Fotografisati brojila", photoRequired: true, perRoom: false },
      ],
    });
  });

  it("refuses an item that is too long", () => {
    expect(checklistItemsFromForm({ item_text_0: "x".repeat(201) })).toEqual({
      ok: false,
      fields: { item_text_0: "tooLong" },
    });
  });
});
