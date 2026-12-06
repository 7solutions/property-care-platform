import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

// Input (docs/design-system/README.md): surface-raised, line-strong border, radius-md, control-height.
export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      data-slot="input"
      className={cn(
        "h-control-height w-full rounded-md border border-line-strong bg-surface-raised px-3 text-body text-ink outline-none placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring aria-invalid:border-danger",
        className,
      )}
      {...props}
    />
  );
}
