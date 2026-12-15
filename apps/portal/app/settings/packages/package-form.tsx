"use client";

import Link from "next/link";

import { currencies } from "@pcp/shared";
import { Card } from "@/components/layout/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { savePackage, type SettingsFormState } from "../actions";

const t = getMessages();
const k = t.packages;
const f = k.fields;

/** Create or edit a package (AP-31); admins only. */
export function PackageForm({
  initial,
  edit,
}: {
  initial: Record<string, string>;
  edit?: { id: string; updatedAt: string };
}) {
  const [state, formAction, pending] = useGuardedActionState<SettingsFormState>(savePackage, {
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
          {state.error ? k.errors[state.error] : t.form.checkFields}
        </p>
      ) : null}
      {edit ? (
        <p className="rounded-lg bg-surface-sunken p-4 text-body-sm text-ink-secondary">
          {k.form.priceNote}
        </p>
      ) : null}

      <Card>
        <Field name="name" label={f.name} error={error("name")}>
          <Input defaultValue={value("name")} autoComplete="off" maxLength={80} />
        </Field>
        <Field name="description" label={f.description} error={error("description")}>
          <Textarea defaultValue={value("description")} rows={2} maxLength={500} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field name="visitsPerMonth" label={f.visitsPerMonth} error={error("visitsPerMonth")}>
            <Input defaultValue={value("visitsPerMonth")} inputMode="numeric" />
          </Field>
          <Field name="price" label={f.price} hint={f.priceHint} error={error("price")}>
            <Input defaultValue={value("price")} inputMode="decimal" autoComplete="off" />
          </Field>
          <Field name="currency" label={f.currency} error={error("currency")}>
            <Select defaultValue={value("currency") || "EUR"}>
              {currencies.map((currency) => (
                <option key={currency} value={currency}>
                  {k.currency[currency]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field
          name="includedServices"
          label={f.includedServices}
          hint={f.includedServicesHint}
          error={error("includedServices")}
        >
          <Textarea defaultValue={value("includedServices")} rows={6} />
        </Field>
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

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? t.common.saving : edit ? k.form.update : k.form.create}
        </Button>
        <Link href="/settings/packages" className={buttonVariants({ variant: "secondary" })}>
          {t.common.cancel}
        </Link>
      </div>
    </form>
  );
}
