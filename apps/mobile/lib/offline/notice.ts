import { interpolate } from "../format";
import type { Messages } from "../i18n";
import type { OfficeField } from "./orders";
import type { OfficeChange } from "./sync";

/** What changed, in words: "Promijenjeno: termin, opis". */
export function officeFieldsText(fields: readonly OfficeField[], messages: Messages): string {
  const texts = messages.order.officeChange;
  return `${texts.changed} ${fields.map((field) => texts[field]).join(", ")}`;
}

/** The local notification for an order the office changed. */
export function officeChangeNotice(
  change: OfficeChange,
  messages: Messages,
): { title: string; body: string } {
  return {
    title: interpolate(messages.order.officeChange.notificationTitle, {
      property: change.propertyName,
    }),
    body: officeFieldsText(change.fields, messages),
  };
}

/**
 * The office changes the app notifies about itself: description and priority. The time window
 * is left to the server's push (decided 2026-12-17); an order with only a new window gets none.
 */
export function localNotices(changes: readonly OfficeChange[]): OfficeChange[] {
  return changes
    .map((change) => ({ ...change, fields: change.fields.filter((field) => field !== "window") }))
    .filter((change) => change.fields.length > 0);
}
