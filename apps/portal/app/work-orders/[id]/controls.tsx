"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DateInput, TimeInput } from "@/components/ui/date-time-input";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import {
  assignWorkOrder,
  cancelWorkOrder,
  restoreWorkOrder,
  type WorkOrderActionState,
} from "../actions";

const t = getMessages();
const w = t.workOrders;

type Action = (state: WorkOrderActionState, formData: FormData) => Promise<WorkOrderActionState>;

const useOrderAction = (action: Action) =>
  useGuardedActionState<WorkOrderActionState>(action, { status: "idle" });

function ErrorLine({ state }: { state: WorkOrderActionState }) {
  if (state.status !== "error") return null;
  return (
    <p role="alert" className="text-body-sm text-danger">
      {state.error ? w.errors[state.error] : t.form.checkFields}
    </p>
  );
}

const fieldError = (state: WorkOrderActionState, name: string) => {
  const key = state.status === "error" ? state.fields?.[name] : undefined;
  return key ? t.form.errors[key] : undefined;
};

/** "Rasporedi": technician, date and time; a time and a technician make it scheduled. */
export function AssignControl({
  id,
  technicians,
  initial,
}: {
  id: string;
  technicians: { id: string; full_name: string }[];
  initial: { technicianId: string; date: string; timeFrom: string; timeTo: string };
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useOrderAction(async (previous, formData) => {
    const result = await assignWorkOrder(previous, formData);
    if (result.status === "done") setOpen(false);
    return result;
  });
  if (!open) {
    return (
      <Button type="button" onClick={() => setOpen(true)}>
        {w.assign.button}
      </Button>
    );
  }
  return (
    <form
      action={formAction}
      className="flex w-full flex-col gap-3 rounded-lg bg-surface-sunken p-4"
    >
      <input type="hidden" name="id" value={id} />
      <p className="text-body-sm text-ink-secondary">{w.assign.hint}</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field
          id="assign-technician"
          name="technicianId"
          label={w.fields.technician}
          error={fieldError(state, "technicianId")}
        >
          <Select defaultValue={initial.technicianId}>
            <option value="">{w.noTechnician}</option>
            {technicians.map((technician) => (
              <option key={technician.id} value={technician.id}>
                {technician.full_name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="assign-date" name="date" label={w.fields.date} error={fieldError(state, "date")}>
          <DateInput defaultValue={initial.date} />
        </Field>
        <Field
          id="assign-from"
          name="timeFrom"
          label={w.fields.timeFrom}
          error={fieldError(state, "timeFrom")}
        >
          <TimeInput defaultValue={initial.timeFrom} />
        </Field>
        <Field
          id="assign-to"
          name="timeTo"
          label={w.fields.timeTo}
          error={fieldError(state, "timeTo")}
        >
          <TimeInput defaultValue={initial.timeTo} />
        </Field>
      </div>
      <p className="text-caption text-ink-muted">{w.fields.timeHint}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={pending} onClick={() => setOpen(false)}>
          {t.common.cancel}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? w.assign.submitting : w.assign.submit}
        </Button>
      </div>
      <ErrorLine state={state} />
    </form>
  );
}

/** Cancelling asks for the reason, which is kept (and audited). */
export function CancelControl({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useOrderAction(cancelWorkOrder);
  if (!open) {
    return (
      <Button type="button" variant="destructive" onClick={() => setOpen(true)}>
        {w.cancel.button}
      </Button>
    );
  }
  return (
    <form action={formAction} className="flex w-full flex-col gap-3 rounded-lg bg-danger-soft p-4">
      <input type="hidden" name="id" value={id} />
      <p className="text-body-sm text-danger-ink">{w.cancel.question}</p>
      <Field
        id="cancel-reason"
        name="reason"
        label={w.fields.cancelReason}
        error={fieldError(state, "reason")}
      >
        <Textarea rows={2} maxLength={500} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={pending} onClick={() => setOpen(false)}>
          {t.common.cancel}
        </Button>
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? w.cancel.confirming : w.cancel.confirm}
        </Button>
      </div>
      <ErrorLine state={state} />
    </form>
  );
}

export function RestoreControl({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useOrderAction(restoreWorkOrder);
  if (!open) {
    return (
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        {w.restore.button}
      </Button>
    );
  }
  return (
    <form
      action={formAction}
      className="flex w-full flex-col gap-3 rounded-lg bg-surface-sunken p-4"
    >
      <input type="hidden" name="id" value={id} />
      <p className="text-body-sm text-ink">{w.restore.question}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={pending} onClick={() => setOpen(false)}>
          {t.common.cancel}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? w.restore.confirming : w.restore.confirm}
        </Button>
      </div>
      <ErrorLine state={state} />
    </form>
  );
}
