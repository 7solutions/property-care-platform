"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getMessages } from "@/lib/i18n";
import type { CodeState } from "./second-factor-actions";

const t = getMessages().auth.secondFactor;

/** Six-digit code form for verifying and for confirming a new authenticator. */
export function CodeForm({
  action,
  next,
  factorId,
  submitLabel,
  submittingLabel,
}: {
  action: (previous: CodeState, formData: FormData) => Promise<CodeState>;
  next: string | undefined;
  factorId?: string;
  submitLabel: string;
  submittingLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, { error: null });

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      {next ? <input type="hidden" name="next" value={next} /> : null}
      {factorId ? <input type="hidden" name="factorId" value={factorId} /> : null}
      <div className="flex flex-col gap-1">
        <Label htmlFor="code">{t.code}</Label>
        <Input
          id="code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          required
          maxLength={7}
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? "code-error" : undefined}
          className="tracking-widest"
        />
      </div>
      {state.error ? (
        <p id="code-error" role="alert" className="text-body-sm text-danger">
          {t.errors[state.error]}
        </p>
      ) : null}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? submittingLabel : submitLabel}
      </Button>
    </form>
  );
}
