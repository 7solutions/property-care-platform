"use client";

import { useActionState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { getMessages } from "@/lib/i18n";
import { CodeForm } from "../code-form";
import { confirmEnrollment, startEnrollment, type EnrollmentState } from "../second-factor-actions";

const t = getMessages().auth.secondFactor;

/**
 * Step 1: explain and start (a button, so the factor is created once, on purpose).
 * Step 2: scan the QR code (or type the key) and confirm with the first code.
 */
export function EnrollFlow({ next }: { next: string | undefined }) {
  const [state, start, starting] = useActionState<EnrollmentState>(startEnrollment, {
    status: "idle",
  });

  if (state.status !== "ready") {
    return (
      <form action={start} className="flex flex-col gap-4">
        <p className="text-body text-ink-secondary">{t.enroll.intro}</p>
        {state.status === "error" ? (
          <p role="alert" className="text-body-sm text-danger">
            {t.errors[state.error]}
          </p>
        ) : null}
        <Button type="submit" disabled={starting} className="w-full">
          {starting ? t.enroll.starting : t.enroll.start}
        </Button>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <p className="text-body text-ink-secondary">{t.enroll.scan}</p>
        {/* Supabase returns the QR code as an SVG data URL with its own light background;
            there is nothing for next/image to optimize. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={state.qrCode}
          alt={t.enroll.qrAlt}
          className="aspect-square w-full max-w-nav-width self-center rounded-md"
        />
        {state.uri ? (
          <div className="flex flex-col gap-2">
            <p className="text-body-sm text-ink-muted">{t.enroll.onThisPhone}</p>
            <a href={state.uri} className={buttonVariants({ variant: "secondary" })}>
              {t.enroll.openAuthenticator}
            </a>
          </div>
        ) : null}
        <p className="text-body-sm text-ink-muted">{t.enroll.manual}</p>
        <code className="rounded-md bg-surface-sunken px-3 py-2 text-body-sm break-all text-ink select-all">
          {state.secret}
        </code>
      </div>
      <p className="text-body text-ink-secondary">{t.enroll.confirm}</p>
      <CodeForm
        action={confirmEnrollment}
        next={next}
        factorId={state.factorId}
        submitLabel={t.enroll.submit}
        submittingLabel={t.enroll.submitting}
      />
    </div>
  );
}
