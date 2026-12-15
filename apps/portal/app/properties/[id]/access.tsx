"use client";

import { useState } from "react";
import { Detail } from "@/components/layout/card";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { getMessages } from "@/lib/i18n";
import type { AccessRow } from "@/lib/properties/data";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { saveAccess, type DetailActionState } from "../actions";

const t = getMessages();
const a = t.properties.access;

/** Key, codes and neighbour; codes are hidden until asked for (office only, §12). */
export function AccessDetails({
  propertyId,
  access,
  canEdit,
}: {
  propertyId: string;
  access: AccessRow | null;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [showCodes, setShowCodes] = useState(false);
  const [state, formAction, pending] = useGuardedActionState<DetailActionState>(
    async (previous, formData) => {
      const result = await saveAccess(previous, formData);
      if (result.status === "done") setEditing(false);
      return result;
    },
    { status: "idle" },
  );

  if (editing) {
    const values =
      state.status === "error" && state.values
        ? (state.values as Record<string, string>)
        : {
            keyLocation: access?.key_location ?? "",
            doorCode: access?.door_code ?? "",
            alarmCode: access?.alarm_code ?? "",
            neighbourName: access?.neighbour_name ?? "",
            neighbourPhone: access?.neighbour_phone ?? "",
            notes: access?.notes ?? "",
          };
    const fields = state.status === "error" ? (state.fields ?? {}) : {};
    const error = (name: string) => {
      const key = fields[name];
      return key ? t.form.errors[key] : undefined;
    };
    return (
      <form action={formAction} noValidate className="flex flex-col gap-4">
        <input type="hidden" name="propertyId" value={propertyId} />
        <Field name="keyLocation" label={a.keyLocation} error={error("keyLocation")}>
          <Input defaultValue={values.keyLocation} autoComplete="off" maxLength={200} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="doorCode" label={a.doorCode} error={error("doorCode")}>
            <Input defaultValue={values.doorCode} autoComplete="off" maxLength={50} />
          </Field>
          <Field name="alarmCode" label={a.alarmCode} error={error("alarmCode")}>
            <Input defaultValue={values.alarmCode} autoComplete="off" maxLength={50} />
          </Field>
          <Field name="neighbourName" label={a.neighbourName} error={error("neighbourName")}>
            <Input defaultValue={values.neighbourName} autoComplete="off" maxLength={200} />
          </Field>
          <Field name="neighbourPhone" label={a.neighbourPhone} error={error("neighbourPhone")}>
            <Input type="tel" defaultValue={values.neighbourPhone} autoComplete="off" />
          </Field>
        </div>
        <Field name="notes" label={a.notes} error={error("notes")}>
          <Textarea defaultValue={values.notes} rows={3} maxLength={2000} />
        </Field>
        {state.status === "error" ? (
          <p role="alert" className="text-body-sm text-danger">
            {state.error ? t.properties.errors[state.error] : t.form.checkFields}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="secondary" disabled={pending}>
            {pending ? t.common.saving : a.save}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => setEditing(false)}
          >
            {t.common.cancel}
          </Button>
        </div>
      </form>
    );
  }

  const code = (value: string | null) =>
    value ? showCodes ? value : a.hidden : <span className="text-ink-muted">–</span>;

  return (
    <div className="flex flex-col gap-4">
      {access ? (
        <dl className="grid gap-4 sm:grid-cols-2">
          <Detail label={a.keyLocation}>
            {access.key_location ?? <span className="text-ink-muted">–</span>}
          </Detail>
          <Detail label={a.doorCode}>{code(access.door_code)}</Detail>
          <Detail label={a.alarmCode}>{code(access.alarm_code)}</Detail>
          <Detail label={a.neighbourName}>
            {access.neighbour_name || access.neighbour_phone ? (
              <span className="flex flex-col">
                {access.neighbour_name ? <span>{access.neighbour_name}</span> : null}
                {access.neighbour_phone ? (
                  <a
                    href={`tel:${access.neighbour_phone}`}
                    className="text-brand hover:text-brand-hover"
                  >
                    {access.neighbour_phone}
                  </a>
                ) : null}
              </span>
            ) : (
              <span className="text-ink-muted">–</span>
            )}
          </Detail>
          {access.notes ? (
            <div className="sm:col-span-2">
              <Detail label={a.notes}>
                <span className="whitespace-pre-line">{access.notes}</span>
              </Detail>
            </div>
          ) : null}
        </dl>
      ) : (
        <p className="text-body text-ink-muted">{a.empty}</p>
      )}
      {state.status === "done" ? (
        <p role="status" className="text-body-sm text-success">
          {a.saved}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {access && (access.door_code || access.alarm_code) ? (
          <Button type="button" variant="ghost" onClick={() => setShowCodes((shown) => !shown)}>
            {showCodes ? a.hide : a.show}
          </Button>
        ) : null}
        {canEdit ? (
          <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
            {access ? a.edit : a.add}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
