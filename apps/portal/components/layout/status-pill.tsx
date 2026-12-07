import { cn } from "@/lib/utils";

/** Status pill tones from the design system; the word always carries the meaning, not the colour. */
const tones = {
  brand: "bg-brand-soft text-brand",
  neutral: "bg-surface-sunken text-ink-muted",
  info: "bg-info-soft text-info",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
} as const;
export type PillTone = keyof typeof tones;

export function StatusPill({ tone, children }: { tone: PillTone; children: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-pill px-2 py-0.5 text-caption font-semibold whitespace-nowrap",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}
