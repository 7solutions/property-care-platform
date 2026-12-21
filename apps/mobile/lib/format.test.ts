import type { FieldOrderSummary } from "@pcp/shared";
import { describe, expect, it } from "vitest";
import { formatDay, formatWindow, interpolate, isOverdue, navigationUrl, telUrl } from "./format";

describe("formatWindow", () => {
  it("shows the window in Sarajevo time", () => {
    // 07:00Z is 08:00 in winter (CET)
    expect(formatWindow("2026-12-09T07:00:00Z", "2026-12-09T09:30:00Z")).toBe("08:00–10:30");
    // 06:00Z is 08:00 in summer (CEST)
    expect(formatWindow("2026-07-01T06:00:00Z", null)).toBe("08:00");
    expect(formatWindow(null, null)).toBeNull();
  });
});

describe("formatDay", () => {
  it("names the weekday in the user's language, for the local date itself", () => {
    expect(formatDay("2026-12-10", "de")).toMatch(/Donnerstag/);
    expect(formatDay("2026-12-10", "en")).toMatch(/Thursday/);
    expect(formatDay("2026-12-10", "bs")).toMatch(/10/);
  });
});

const order = (patch: Partial<FieldOrderSummary>): FieldOrderSummary => ({
  id: "7b1d2c3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
  type: "visit",
  status: "scheduled",
  priority: "normal",
  windowFrom: "2026-12-09T07:00:00Z",
  windowTo: "2026-12-09T09:00:00Z",
  property: {
    id: "1b1d2c3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
    name: "K",
    street: "S",
    city: "C",
    latitude: null,
    longitude: null,
  },
  updatedAt: "2026-12-08T12:00:00Z",
  ...patch,
});

describe("isOverdue", () => {
  const now = new Date("2026-12-09T10:00:00Z");
  it("is a scheduled order whose window has ended", () => {
    expect(isOverdue(order({}), now)).toBe(true);
    expect(isOverdue(order({ windowTo: "2026-12-09T11:00:00Z" }), now)).toBe(false);
    expect(isOverdue(order({ windowTo: null }), now)).toBe(true);
    expect(isOverdue(order({ windowFrom: null, windowTo: null }), now)).toBe(false);
    expect(isOverdue(order({ status: "in_progress" }), now)).toBe(false);
  });
});

describe("interpolate", () => {
  it("fills placeholders and leaves unknown ones", () => {
    expect(interpolate("Verzija {version} ({x})", { version: "1.0.0" })).toBe(
      "Verzija 1.0.0 ({x})",
    );
  });
});

describe("navigationUrl", () => {
  it("uses coordinates when known", () => {
    expect(
      navigationUrl({ latitude: 45.14, longitude: 17.25, street: "S", city: "Gradiška" }),
    ).toBe("https://www.google.com/maps/dir/?api=1&destination=45.14%2C17.25");
  });

  it("falls back to the address", () => {
    expect(
      navigationUrl({
        latitude: null,
        longitude: null,
        street: "Vidovdanska 1",
        postalCode: "78400",
        city: "Gradiška",
      }),
    ).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=Vidovdanska%201%2C%2078400%20Gradi%C5%A1ka",
    );
  });
});

describe("telUrl", () => {
  it("keeps digits and an international prefix", () => {
    expect(telUrl("+387 65 123-456")).toBe("tel:+38765123456");
    expect(telUrl("00387 65 123 456")).toBe("tel:+38765123456");
    expect(telUrl("065/123-456")).toBe("tel:065123456");
    expect(telUrl("  ")).toBeNull();
    expect(telUrl(null)).toBeNull();
  });
});
