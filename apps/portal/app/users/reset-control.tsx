"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { format, getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { resetSecondFactor, type ResetState } from "./actions";

const t = getMessages().users.reset;

/** Reset button with an inline confirmation step. */
export function ResetControl({ profileId, name }: { profileId: string; name: string }) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useGuardedActionState<ResetState>(resetSecondFactor, {
    status: "idle",
  });

  if (state.status === "done") {
    return (
      <p role="status" className="text-body-sm text-success">
        {format(t.done, { name: state.name })}
      </p>
    );
  }

  return (
    <div className="flex flex-col items-end gap-2">
      {confirming ? (
        <form action={formAction} className="flex flex-col items-end gap-2">
          <input type="hidden" name="profileId" value={profileId} />
          <p className="text-body-sm text-ink-secondary">{format(t.question, { name })}</p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => setConfirming(false)}
            >
              {t.cancel}
            </Button>
            <Button type="submit" variant="destructive" disabled={pending}>
              {pending ? t.confirming : t.confirm}
            </Button>
          </div>
        </form>
      ) : (
        <Button type="button" variant="destructive" onClick={() => setConfirming(true)}>
          {t.button}
        </Button>
      )}
      {state.status === "error" ? (
        <p role="alert" className="text-body-sm text-danger">
          {t.errors[state.error]}
        </p>
      ) : null}
    </div>
  );
}
