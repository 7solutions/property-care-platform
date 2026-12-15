"use client";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { addArea, type AreaFormState } from "../actions";

const t = getMessages();
const a = t.priceList.areas;

/** Adds a service area (admins). The field clears after a successful add. */
export function AddArea() {
  const [state, formAction, pending] = useGuardedActionState<AreaFormState>(addArea, {
    status: "idle",
  });
  const fieldKey = state.status === "error" ? state.fields?.name : undefined;
  return (
    <form
      key={state.status === "done" ? state.at : "form"}
      action={formAction}
      className="flex flex-wrap items-end gap-3"
      noValidate
    >
      <Field
        id="area-name"
        name="name"
        label={a.name}
        error={fieldKey ? t.form.errors[fieldKey] : undefined}
      >
        <Input
          defaultValue={state.status === "error" ? (state.values.name ?? "") : ""}
          autoComplete="off"
          maxLength={80}
          className="sm:w-64"
        />
      </Field>
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? a.adding : a.add}
      </Button>
      {state.status === "error" && state.error ? (
        <p role="alert" className="w-full text-body-sm text-danger">
          {t.priceList.errors[state.error]}
        </p>
      ) : null}
    </form>
  );
}
