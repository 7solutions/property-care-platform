import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Card (design system): surface-raised, radius-lg, portal padding space-5, no border or shadow. */
export function Card({
  title,
  description,
  action,
  className,
  children,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={cn("flex min-w-0 flex-col gap-4 rounded-lg bg-surface-raised p-5", className)}
    >
      {title ? (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-heading-sm text-ink">{title}</h2>
            {description ? <p className="text-body-sm text-ink-muted">{description}</p> : null}
          </div>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** Label and value pair inside a card. */
export function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-caption text-ink-muted">{label}</dt>
      <dd className="text-body text-ink">{children}</dd>
    </div>
  );
}
