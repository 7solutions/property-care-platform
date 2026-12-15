"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { format, getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { deleteProperty, type SimpleActionState } from "../actions";

const t = getMessages();
const p = t.properties;

/** Delete button with an inline confirmation step (admins only). */
export function DeletePropertyControl({ id, name }: { id: string; name: string }) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useGuardedActionState<SimpleActionState>(deleteProperty, {
    status: "idle",
  });

  if (!confirming) {
    return (
      <Button type="button" variant="destructive" onClick={() => setConfirming(true)}>
        {p.delete.button}
      </Button>
    );
  }

  return (
    <form action={formAction} className="flex w-full flex-col gap-3 rounded-lg bg-danger-soft p-4">
      <input type="hidden" name="id" value={id} />
      <p className="text-body-sm text-danger-ink">{format(p.delete.question, { name })}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={() => setConfirming(false)}
        >
          {t.common.cancel}
        </Button>
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? p.delete.confirming : p.delete.confirm}
        </Button>
      </div>
      {state.status === "error" ? (
        <p role="alert" className="text-body-sm text-danger">
          {p.errors[state.error]}
        </p>
      ) : null}
    </form>
  );
}
