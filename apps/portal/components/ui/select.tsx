import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

// Native select styled like the Input (docs/design-system/README.md): keyboard and screen
// reader behaviour come from the browser.
export function Select({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      data-slot="select"
      className={cn(
        "h-control-height w-full rounded-md border border-line-strong bg-surface-raised px-3 text-body text-ink outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring aria-invalid:border-danger",
        className,
      )}
      {...props}
    />
  );
}
