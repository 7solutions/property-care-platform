"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useRef, type ComponentProps } from "react";
import { DayPicker, getDefaultClassNames, type DayButton } from "react-day-picker";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// shadcn/ui Calendar (react-day-picker), restyled with the design tokens
// (docs/design-system/README.md): surface-raised, ink, brand for the chosen day, brand-soft
// for today, focus-ring for keyboard focus. Day cells are control-height squares. Single-date
// use only; the range styles of the original are left out.
function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  components,
  ...props
}: ComponentProps<typeof DayPicker>) {
  const defaults = getDefaultClassNames();
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn("bg-surface-raised p-2 text-ink", className)}
      classNames={{
        root: cn("w-fit", defaults.root),
        months: cn("relative flex flex-col gap-4", defaults.months),
        month: cn("flex w-full flex-col gap-2", defaults.month),
        nav: cn(
          "absolute inset-x-0 top-0 flex w-full items-center justify-between gap-1",
          defaults.nav,
        ),
        button_previous: cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          "aria-disabled:opacity-60",
          defaults.button_previous,
        ),
        button_next: cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          "aria-disabled:opacity-60",
          defaults.button_next,
        ),
        month_caption: cn(
          "flex h-control-height w-full items-center justify-center px-control-height",
          defaults.month_caption,
        ),
        caption_label: cn("text-label select-none", defaults.caption_label),
        month_grid: cn("w-full border-collapse", defaults.month_grid),
        weekdays: cn("flex", defaults.weekdays),
        weekday: cn("w-control-height text-caption text-ink-muted select-none", defaults.weekday),
        week: cn("mt-1 flex w-full", defaults.week),
        day: cn("relative p-0 text-center select-none", defaults.day),
        today: defaults.today,
        outside: cn("text-ink-muted", defaults.outside),
        disabled: cn("opacity-60", defaults.disabled),
        hidden: cn("invisible", defaults.hidden),
        ...classNames,
      }}
      components={{
        Chevron: ({ className: chevronClass, orientation, ...rest }) =>
          orientation === "left" ? (
            <ChevronLeftIcon className={cn("size-4", chevronClass)} {...rest} />
          ) : (
            <ChevronRightIcon className={cn("size-4", chevronClass)} {...rest} />
          ),
        DayButton: CalendarDayButton,
        ...components,
      }}
      {...props}
    />
  );
}

function CalendarDayButton({
  className,
  day: _day,
  modifiers,
  ...props
}: ComponentProps<typeof DayButton>) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (modifiers.focused) ref.current?.focus();
  }, [modifiers.focused]);
  return (
    <button
      ref={ref}
      type="button"
      data-today={(modifiers.today && !modifiers.selected) || undefined}
      data-selected={modifiers.selected || undefined}
      className={cn(
        "flex size-control-height items-center justify-center rounded-md text-body-sm text-inherit tabular-nums outline-none hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        "data-today:bg-brand-soft data-today:text-brand",
        "data-selected:bg-brand data-selected:text-on-brand data-selected:hover:bg-brand-hover",
        className,
      )}
      {...props}
    />
  );
}

export { Calendar, CalendarDayButton };
