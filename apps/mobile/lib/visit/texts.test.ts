import { rejectionReasons } from "@pcp/shared";
import { describe, expect, it } from "vitest";
import { getMessages, locales } from "../i18n";
import { localNotices, officeChangeNotice } from "../offline/notice";
import { rejectionText } from "./rejection";
import type { CommandError } from "./store";

const refusal = (reason: string | null, kind: CommandError["kind"] = "conflict"): CommandError => ({
  kind,
  status: 409,
  code: "conflict",
  reason,
  message: "Server text in English",
  details: null,
});

describe("why the server refused a command, in the technician's language", () => {
  it("every reason the server can give has a text in bs, de and en", () => {
    for (const locale of locales) {
      const messages = getMessages(locale);
      for (const reason of rejectionReasons) {
        const text = rejectionText(refusal(reason), messages);
        expect(text, `${locale}: ${reason}`).not.toBe(messages.visit.rejection.general);
        expect(text).not.toContain("Server text");
      }
    }
  });

  it("an unknown or missing reason gets the general text, never the server's message", () => {
    const bs = getMessages("bs");
    expect(rejectionText(refusal("something_new"), bs)).toBe(bs.visit.rejection.general);
    expect(rejectionText(refusal(null), bs)).toBe(bs.visit.rejection.general);
    expect(rejectionText(null, bs)).toBe(bs.visit.rejection.general);
    expect(rejectionText(refusal("constructor"), bs)).toBe(bs.visit.rejection.general);
  });

  it("a photo file gone from the phone says so", () => {
    const bs = getMessages("bs");
    expect(rejectionText(refusal(null, "file"), bs)).toBe(bs.visit.rejection.file);
  });
});

describe("the office changed an order", () => {
  it("names the property and what changed", () => {
    const bs = getMessages("bs");
    const notice = officeChangeNotice(
      { orderId: "a", propertyName: "Kuća Kozara", fields: ["window", "description"] },
      bs,
    );
    expect(notice.title).toBe("Kancelarija je promijenila nalog: Kuća Kozara");
    expect(notice.body).toBe(
      `${bs.order.officeChange.changed} ${bs.order.officeChange.window}, ${bs.order.officeChange.description}`,
    );
  });

  it("the app notifies only description and priority; a new window comes as push", () => {
    expect(
      localNotices([
        { orderId: "a", propertyName: "A", fields: ["window"] },
        { orderId: "b", propertyName: "B", fields: ["window", "priority"] },
        { orderId: "c", propertyName: "C", fields: ["description"] },
      ]),
    ).toEqual([
      { orderId: "b", propertyName: "B", fields: ["priority"] },
      { orderId: "c", propertyName: "C", fields: ["description"] },
    ]);
  });
});
