"use client";

import type { GeoPoint } from "@pcp/shared";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { saveFieldSettings, type FieldSettingsState } from "./actions";

const s = getMessages().fieldSettings;

export function FieldSettingsForm({
  officePhone,
  officeLocation,
  canManage,
}: {
  officePhone: string | null;
  officeLocation: GeoPoint | null;
  canManage: boolean;
}) {
  const [state, formAction, pending] = useGuardedActionState<FieldSettingsState>(
    saveFieldSettings,
    { status: "idle" },
  );
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <Field
        name="officePhone"
        label={s.officePhone}
        hint={s.officePhoneHint}
        error={
          state.status === "error" && state.error === "invalid" && state.field === "officePhone"
            ? s.errors.invalid
            : undefined
        }
      >
        <Input
          type="tel"
          inputMode="tel"
          autoComplete="off"
          maxLength={30}
          defaultValue={officePhone ?? ""}
          disabled={!canManage}
          className="max-w-sm"
        />
      </Field>
      <Field
        name="officeLocation"
        label={s.officeLocation}
        hint={s.officeLocationHint}
        error={
          state.status === "error" && state.error === "invalid" && state.field === "officeLocation"
            ? s.errors.invalidLocation
            : undefined
        }
      >
        <Input
          inputMode="decimal"
          autoComplete="off"
          maxLength={60}
          defaultValue={
            officeLocation ? `${officeLocation.latitude}, ${officeLocation.longitude}` : ""
          }
          disabled={!canManage}
          className="max-w-sm"
        />
      </Field>
      {state.status === "error" && state.error !== "invalid" ? (
        <p role="alert" className="text-body-sm text-danger">
          {s.errors[state.error]}
        </p>
      ) : state.status === "done" ? (
        <p role="status" className="text-body-sm text-success">
          {s.saved}
        </p>
      ) : null}
      {canManage ? (
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? s.saving : s.save}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
