"use client";

import { parseDateInput, parseTimeInput, toDateInput } from "@pcp/shared";
import type { ComponentProps, FocusEvent } from "react";
import { getMessages } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Input } from "./input";

// Date and time inputs that read and show dd.mm.yyyy and a 24-hour HH:mm whatever the browser's
// or the operating system's locale (decided 2026-12-15): a native type="date"/"time" follows the
// OS, and in 12-hour mode turned 2:26 PM into 02:26. They are text inputs; the form schemas
// (formDate, formTime in @pcp/shared) parse what was typed and report invalid input. On leaving
// the field, a value that parses is rewritten in the standard form (8.3.2027 → 08.03.2027,
// 1426 → 14:26), so the office sees how it was read before saving.

const t = getMessages();

type Props = Omit<ComponentProps<"input">, "type" | "defaultValue" | "value"> & {
  /** A stored YYYY-MM-DD, HH:mm or text typed earlier (shown again after a refused save). */
  defaultValue?: string | null;
};

const normalizeOnBlur =
  (parse: (text: string) => string | null, show: (value: string) => string) =>
  (event: FocusEvent<HTMLInputElement>) => {
    const parsed = parse(event.currentTarget.value);
    if (parsed !== null) event.currentTarget.value = show(parsed);
  };

/** dd.mm.yyyy */
export function DateInput({ defaultValue, onBlur, className, ...props }: Props) {
  const normalize = normalizeOnBlur(parseDateInput, toDateInput);
  return (
    <Input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      maxLength={14}
      placeholder={t.common.datePlaceholder}
      defaultValue={toDateInput(defaultValue ?? "")}
      className={cn("tabular-nums", className)}
      onBlur={(event) => {
        normalize(event);
        onBlur?.(event);
      }}
      {...props}
    />
  );
}

/** HH:mm, 24 hours */
export function TimeInput({ defaultValue, onBlur, className, ...props }: Props) {
  const normalize = normalizeOnBlur(parseTimeInput, (value) => value);
  return (
    <Input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      placeholder={t.common.timePlaceholder}
      defaultValue={defaultValue ?? ""}
      className={cn("tabular-nums", className)}
      onBlur={(event) => {
        normalize(event);
        onBlur?.(event);
      }}
      {...props}
    />
  );
}
