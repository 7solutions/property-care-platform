"use client";

import { parseDateInput, parseTimeInput, toDateInput } from "@pcp/shared";
import { CalendarIcon, ClockIcon } from "lucide-react";
import {
  useRef,
  useState,
  type ComponentProps,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  dayPickerLocale,
  inputFromPickerDate,
  nearestTimeOption,
  pickerDateFromInput,
  pickerToday,
  timeOptions,
} from "@/lib/date-picker";
import { defaultLocale, getMessages } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { buttonVariants } from "./button";
import { Calendar } from "./calendar";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

// Date and time inputs that read and show dd.mm.yyyy and a 24-hour HH:mm whatever the browser's
// or the operating system's locale (decided 2026-12-15): a native type="date"/"time" follows the
// OS, and in 12-hour mode turned 2:26 PM into 02:26. They are text inputs; the form schemas
// (formDate, formTime in @pcp/shared) parse what was typed and report invalid input. On leaving
// the field, a value that parses is rewritten in the standard form (8.3.2027 → 08.03.2027,
// 1426 → 14:26), so the office sees how it was read before saving.
//
// Next to each field a button opens a picker (shadcn/ui Calendar in a Popover; a list of times
// in 15-minute steps). Picking writes the field's text, so typing and picking give the same
// value. Base UI's Popover handles focus, Escape and clicks outside; the calendar's days and the
// time list are reached with the arrow keys.

const t = getMessages();
const calendarLocale = dayPickerLocale(defaultLocale);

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

/** Writes picked text into the field; the popover then gives the focus back to it. */
const writeInto = (input: RefObject<HTMLInputElement | null>, text: string) => {
  if (input.current) input.current.value = text;
};

// When a picker closes, the focus goes to the field after a pick, else (Escape, a click outside)
// to Base UI's default, the button that opened it.

const triggerClass = cn(buttonVariants({ variant: "secondary", size: "icon" }), "shrink-0");

/** dd.mm.yyyy, with a calendar */
export function DateInput({ defaultValue, onBlur, className, disabled, ...props }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Date | undefined>();
  const [today, setToday] = useState<Date>(() => pickerToday());
  const picked = useRef(false);
  const normalize = normalizeOnBlur(parseDateInput, toDateInput);
  return (
    <div className={cn("flex w-full gap-2", className)}>
      <Input
        ref={input}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        maxLength={14}
        placeholder={t.common.datePlaceholder}
        defaultValue={toDateInput(defaultValue ?? "")}
        disabled={disabled}
        className="min-w-0 flex-1 tabular-nums"
        onBlur={(event) => {
          normalize(event);
          onBlur?.(event);
        }}
        {...props}
      />
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) {
            picked.current = false;
            setSelected(pickerDateFromInput(input.current?.value ?? ""));
            setToday(pickerToday());
          }
          setOpen(next);
        }}
      >
        <PopoverTrigger className={triggerClass} aria-label={t.common.pickDate} disabled={disabled}>
          <CalendarIcon aria-hidden />
        </PopoverTrigger>
        <PopoverContent finalFocus={() => (picked.current ? input.current : true)}>
          <Calendar
            mode="single"
            locale={calendarLocale}
            weekStartsOn={1}
            today={today}
            selected={selected}
            defaultMonth={selected ?? today}
            autoFocus
            onSelect={(date) => {
              if (!date) return;
              picked.current = true;
              writeInto(input, inputFromPickerDate(date));
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** HH:mm (24 hours), with a list of times every 15 minutes; other minutes can be typed */
export function TimeInput({ defaultValue, onBlur, className, disabled, ...props }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const picked = useRef(false);
  const normalize = normalizeOnBlur(parseTimeInput, (value) => value);

  /** The option the list opens on: the typed time's step, else 08:00. */
  const startOption = () => {
    const options = [...(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const target = options.find((option) => option.value === current) ?? options[32];
    target?.scrollIntoView({ block: "center" });
    return target ?? true;
  };

  const onListKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const options = [...(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    const move: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      PageDown: index + 4,
      PageUp: index - 4,
      Home: 0,
      End: options.length - 1,
    };
    if (!(event.key in move)) return;
    event.preventDefault();
    const next = options[Math.max(0, Math.min(options.length - 1, move[event.key]!))];
    next?.focus();
    next?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div className={cn("flex w-full gap-2", className)}>
      <Input
        ref={input}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        placeholder={t.common.timePlaceholder}
        defaultValue={defaultValue ?? ""}
        disabled={disabled}
        className="min-w-0 flex-1 tabular-nums"
        onBlur={(event) => {
          normalize(event);
          onBlur?.(event);
        }}
        {...props}
      />
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) {
            picked.current = false;
            setCurrent(nearestTimeOption(input.current?.value ?? ""));
          }
          setOpen(next);
        }}
      >
        <PopoverTrigger className={triggerClass} aria-label={t.common.pickTime} disabled={disabled}>
          <ClockIcon aria-hidden />
        </PopoverTrigger>
        <PopoverContent
          initialFocus={startOption}
          finalFocus={() => (picked.current ? input.current : true)}
        >
          <div
            ref={list}
            role="group"
            aria-label={t.common.timeList}
            onKeyDown={onListKey}
            className="flex max-h-[calc(var(--spacing-control-height)*6)] flex-col overflow-y-auto p-1"
          >
            {timeOptions.map((time) => (
              <button
                key={time}
                type="button"
                value={time}
                aria-pressed={time === current}
                onClick={() => {
                  picked.current = true;
                  writeInto(input, time);
                  setOpen(false);
                }}
                className={cn(
                  "flex h-control-height shrink-0 items-center rounded-md px-4 text-body-sm tabular-nums outline-none hover:bg-surface-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
                  time === current && "bg-brand text-on-brand hover:bg-brand-hover",
                )}
              >
                {time}
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
