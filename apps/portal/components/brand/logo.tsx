import { getMessages } from "@/lib/i18n";

/** Logo: the mark (mono house outline on a brand square) plus the product name. */
export function Logo() {
  const t = getMessages();
  return (
    <span className="inline-flex items-center gap-2">
      <span className="inline-flex size-touch-target items-center justify-center rounded-lg bg-brand text-on-brand">
        <svg viewBox="0 0 64 64" aria-hidden="true" className="size-3/4">
          <path
            d="M14 30.5 32 16.5l18 14V48a2 2 0 0 1-2 2H38V38H26v12H16a2 2 0 0 1-2-2z"
            fill="none"
            stroke="currentColor"
            strokeWidth="4.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span className="text-heading-sm text-ink">{t.app.name}</span>
    </span>
  );
}
