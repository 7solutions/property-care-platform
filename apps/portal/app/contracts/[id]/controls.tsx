"use client";

import { useState } from "react";
import { formatMoney, type Currency } from "@pcp/shared";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-time-input";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { format, getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import {
  activateContract,
  changeContractPackage,
  deleteContractDraft,
  endContract,
  type ContractActionState,
} from "../actions";

const t = getMessages();
const c = t.contracts;

type Action = (state: ContractActionState, formData: FormData) => Promise<ContractActionState>;

function useContractAction(action: Action) {
  return useGuardedActionState<ContractActionState>(action, { status: "idle" });
}

function ErrorLine({ state }: { state: ContractActionState }) {
  if (state.status !== "error") return null;
  return (
    <p role="alert" className="text-body-sm text-danger">
      {state.error ? c.errors[state.error] : t.form.checkFields}
    </p>
  );
}

const fieldError = (state: ContractActionState, name: string) => {
  const key = state.status === "error" ? state.fields?.[name] : undefined;
  return key ? t.form.errors[key] : undefined;
};

/** A button that asks once more before a step that cannot be undone. */
function ConfirmStep({
  id,
  action,
  button,
  question,
  confirm,
  confirming,
  destructive,
}: {
  id: string;
  action: Action;
  button: string;
  question: string;
  confirm: string;
  confirming: string;
  destructive?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useContractAction(action);
  const variant = destructive ? "destructive" : "primary";
  if (!open) {
    return (
      <Button type="button" variant={variant} onClick={() => setOpen(true)}>
        {button}
      </Button>
    );
  }
  return (
    <form
      action={formAction}
      className={
        destructive
          ? "flex w-full flex-col gap-3 rounded-lg bg-danger-soft p-4"
          : "flex w-full flex-col gap-3 rounded-lg bg-surface-sunken p-4"
      }
    >
      <input type="hidden" name="id" value={id} />
      <p className={destructive ? "text-body-sm text-danger-ink" : "text-body-sm text-ink"}>
        {question}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={pending} onClick={() => setOpen(false)}>
          {t.common.cancel}
        </Button>
        <Button type="submit" variant={variant} disabled={pending}>
          {pending ? confirming : confirm}
        </Button>
      </div>
      <ErrorLine state={state} />
    </form>
  );
}

export function ActivateControl({ id }: { id: string }) {
  return (
    <ConfirmStep
      id={id}
      action={activateContract}
      button={c.activate.button}
      question={c.activate.question}
      confirm={c.activate.confirm}
      confirming={c.activate.confirming}
    />
  );
}

export function DeleteDraftControl({ id, name }: { id: string; name: string }) {
  return (
    <ConfirmStep
      id={id}
      action={deleteContractDraft}
      button={c.delete.button}
      question={format(c.delete.question, { name })}
      confirm={c.delete.confirm}
      confirming={c.delete.confirming}
      destructive
    />
  );
}

/** The contract's last day (admins). */
export function EndControl({ id, defaultDate }: { id: string; defaultDate: string }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useContractAction(endContract);
  if (!open) {
    return (
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        {c.end.button}
      </Button>
    );
  }
  return (
    <form
      action={formAction}
      className="flex w-full flex-col gap-3 rounded-lg bg-surface-sunken p-4"
    >
      <input type="hidden" name="id" value={id} />
      <Field
        id="end-date"
        name="endDate"
        label={c.fields.endDate}
        hint={c.end.hint}
        error={fieldError(state, "endDate")}
      >
        <DateInput defaultValue={defaultDate} className="sm:w-56" />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={pending} onClick={() => setOpen(false)}>
          {t.common.cancel}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? c.end.confirming : c.end.confirm}
        </Button>
      </div>
      <ErrorLine state={state} />
    </form>
  );
}

/** "Promijeni paket": ends this contract and opens a draft for the new package (admins). */
export function ChangePackageControl({
  id,
  currentPackageId,
  packages,
  defaultDate,
}: {
  id: string;
  currentPackageId: string;
  packages: { id: string; name: string; price_cents: number; currency: Currency }[];
  defaultDate: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useContractAction(changeContractPackage);
  if (!open) {
    return (
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        {c.changePackage.button}
      </Button>
    );
  }
  return (
    <form
      action={formAction}
      className="flex w-full flex-col gap-3 rounded-lg bg-surface-sunken p-4"
    >
      <input type="hidden" name="id" value={id} />
      <p className="text-body-sm text-ink-secondary">{c.changePackage.hint}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="change-package"
          name="packageId"
          label={c.fields.package}
          error={fieldError(state, "packageId")}
        >
          <Select defaultValue="">
            <option value="">{c.choosePackage}</option>
            {packages
              .filter((pkg) => pkg.id !== currentPackageId)
              .map((pkg) => (
                <option key={pkg.id} value={pkg.id}>
                  {pkg.name} · {formatMoney(pkg.price_cents, pkg.currency)}
                </option>
              ))}
          </Select>
        </Field>
        <Field
          id="change-start"
          name="startDate"
          label={c.changePackage.startDate}
          error={fieldError(state, "startDate")}
        >
          <DateInput defaultValue={defaultDate} />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={pending} onClick={() => setOpen(false)}>
          {t.common.cancel}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? c.changePackage.submitting : c.changePackage.submit}
        </Button>
      </div>
      <ErrorLine state={state} />
    </form>
  );
}
