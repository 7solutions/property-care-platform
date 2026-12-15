"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { publishAction, reopenAction, saveNoteAction, type ReportActionState } from "./actions";
import { ErrorLine } from "./entry";

const r = getMessages().reports;
const idle: ReportActionState = { status: "idle" };

/** The owner note (editable until published) and "Objavi izvještaj vlasniku". */
export function PublishForm({
  id,
  ownerNote,
  canPublish,
}: {
  id: string;
  ownerNote: string | null;
  canPublish: boolean;
}) {
  const [noteState, noteAction, notePending] = useGuardedActionState(saveNoteAction, idle);
  const [publishState, publish, publishPending] = useGuardedActionState(publishAction, idle);
  const pending = notePending || publishPending;
  return (
    <form action={noteAction} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />
      <Field
        id="report-owner-note"
        name="ownerNote"
        label={r.review.ownerNote}
        hint={r.review.ownerNoteHint}
      >
        <Textarea defaultValue={ownerNote ?? ""} maxLength={4000} />
      </Field>
      <ErrorLine state={noteState} />
      <ErrorLine state={publishState} />
      {noteState.status === "done" ? (
        <p role="status" className="text-body-sm text-success">
          {r.review.noteSaved}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {canPublish ? (
          <Button type="submit" formAction={publish} disabled={pending}>
            {publishPending ? r.review.publishing : r.review.publish}
          </Button>
        ) : null}
        <Button type="submit" variant="secondary" disabled={pending}>
          {notePending ? r.review.savingNote : r.review.saveNote}
        </Button>
      </div>
    </form>
  );
}

/** "Vrati na ispravku": back to entry with a reason, before publishing. */
export function ReopenForm({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useGuardedActionState(reopenAction, idle);
  if (!open) {
    return (
      <div>
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
          {r.review.reopen}
        </Button>
      </div>
    );
  }
  const reasonError = state.status === "error" ? state.fields?.reason : undefined;
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-lg bg-surface-sunken p-4">
      <input type="hidden" name="id" value={id} />
      <p className="text-body-sm text-ink-secondary">{r.review.reopenHint}</p>
      <Field
        id="report-reopen-reason"
        name="reason"
        label={r.review.reopenReason}
        error={reasonError ? getMessages().form.errors[reasonError] : undefined}
      >
        <Input maxLength={500} required />
      </Field>
      <ErrorLine state={state} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={pending} onClick={() => setOpen(false)}>
          {getMessages().common.cancel}
        </Button>
        <Button type="submit" variant="destructive" disabled={pending}>
          {r.review.reopenConfirm}
        </Button>
      </div>
    </form>
  );
}
