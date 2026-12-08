"use client";

import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { format, getMessages } from "@/lib/i18n";

const t = getMessages().common.loadError;

/**
 * Shown when a page could not read data it needs (a DataLoadError, or any other server error),
 * instead of a page with an empty list that looks like "there is nothing" (decided 2026-12-08).
 * In production the browser gets only the digest, which matches the server log line.
 */
export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest =
    error instanceof Error && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : null;
  return (
    <main className="flex min-h-screen items-start justify-center p-8">
      <section
        role="alert"
        className="flex max-w-xl flex-col gap-3 rounded-lg bg-danger-soft p-5 text-danger-ink"
      >
        <h1 className="text-heading-md">{t.title}</h1>
        <p className="text-body">{t.body}</p>
        {digest ? <p className="text-body-sm">{format(t.reference, { digest })}</p> : null}
        <div className="flex gap-2">
          <Button type="button" onClick={() => retry()}>
            {t.retry}
          </Button>
          <Link href="/" className={buttonVariants({ variant: "secondary" })}>
            {t.home}
          </Link>
        </div>
      </section>
    </main>
  );
}
