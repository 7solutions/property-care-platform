"use client";

import Link from "next/link";

import { serviceUnits } from "@pcp/shared";
import { Card } from "@/components/layout/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { saveCatalogItem, type SettingsFormState } from "../actions";

const t = getMessages();
const l = t.priceList;
const f = l.fields;

/** Create or edit an extra service with its price per area (AP-32); admins only. */
export function CatalogItemForm({
  initial,
  areas,
  edit,
}: {
  initial: Record<string, string>;
  areas: { id: string; name: string }[];
  edit?: { id: string; updatedAt: string };
}) {
  const [state, formAction, pending] = useGuardedActionState<SettingsFormState>(saveCatalogItem, {
    status: "idle",
  });
  const values = state.status === "error" ? state.values : initial;
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  const error = (name: string) => {
    const key = fields[name];
    return key ? t.form.errors[key] : undefined;
  };
  const value = (name: string) => values[name] ?? "";

  return (
    <form action={formAction} className="flex max-w-3xl flex-col gap-5" noValidate>
      {edit ? (
        <>
          <input type="hidden" name="id" value={edit.id} />
          <input type="hidden" name="updatedAt" value={edit.updatedAt} />
        </>
      ) : null}
      {state.status === "error" ? (
        <p role="alert" className="rounded-lg bg-danger-soft p-4 text-body-sm text-danger-ink">
          {state.error ? l.errors[state.error] : t.form.checkFields}
        </p>
      ) : null}

      <Card>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field name="name" label={f.name} error={error("name")} className="sm:col-span-2">
            <Input defaultValue={value("name")} autoComplete="off" maxLength={120} />
          </Field>
          <Field name="unit" label={f.unit} error={error("unit")}>
            <Select defaultValue={value("unit") || "flat"}>
              {serviceUnits.map((unit) => (
                <option key={unit} value={unit}>
                  {l.unit[unit]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field name="description" label={f.description} error={error("description")}>
          <Textarea defaultValue={value("description")} rows={2} maxLength={500} />
        </Field>
        <label className="flex items-center gap-3 text-body text-ink">
          <input
            type="checkbox"
            name="requiresApproval"
            defaultChecked={value("requiresApproval") === "on"}
            className="size-5 accent-brand"
          />
          {f.requiresApproval}
        </label>
        <label className="flex items-center gap-3 text-body text-ink">
          <input
            type="checkbox"
            name="active"
            defaultChecked={value("active") === "on"}
            className="size-5 accent-brand"
          />
          {f.active}
        </label>
      </Card>

      <Card title={f.prices} description={f.pricesHint}>
        {areas.length === 0 ? (
          <p className="text-body text-ink-muted">{l.noAreas}</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {areas.map((area) => (
              <Field
                key={area.id}
                name={`price_${area.id}`}
                label={area.name}
                error={error(`price_${area.id}`)}
              >
                <Input
                  defaultValue={value(`price_${area.id}`)}
                  inputMode="decimal"
                  autoComplete="off"
                />
              </Field>
            ))}
          </div>
        )}
      </Card>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? t.common.saving : edit ? l.form.update : l.form.create}
        </Button>
        <Link href="/settings/price-list" className={buttonVariants({ variant: "secondary" })}>
          {t.common.cancel}
        </Link>
      </div>
    </form>
  );
}
