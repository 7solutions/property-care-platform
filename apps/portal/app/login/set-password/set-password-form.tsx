"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getMessages } from "@/lib/i18n";
import { setPassword, type SetPasswordState } from "./actions";

const t = getMessages().auth.setPassword;

export function SetPasswordForm() {
  const [state, formAction, pending] = useActionState<SetPasswordState, FormData>(setPassword, {
    error: null,
  });
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="password">{t.password}</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={72}
        />
        <p className="text-body-sm text-ink-muted">{t.hint}</p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="confirmation">{t.confirmation}</Label>
        <Input
          id="confirmation"
          name="confirmation"
          type="password"
          autoComplete="new-password"
          required
        />
      </div>
      {state.error ? (
        <p role="alert" className="text-body-sm text-danger">
          {t.errors[state.error]}
        </p>
      ) : null}
      <Button type="submit" disabled={pending}>
        {pending ? t.submitting : t.submit}
      </Button>
    </form>
  );
}
