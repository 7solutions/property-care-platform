"use client";

import Link from "next/link";

import { formatMoney, type Currency } from "@pcp/shared";
import { Card } from "@/components/layout/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-time-input";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { createContract, updateContract, type ContractFormState, type FormValues } from "./actions";

const t = getMessages();
const c = t.contracts;
const f = c.fields;

export type PackageOption = { id: string; name: string; price_cents: number; currency: Currency };
export type PropertyOption = { id: string; name: string; customerName: string };

/**
 * A new draft, an existing draft, or only the terms of an active contract (AP-30). The price
 * field is for admins; dispatchers see the package price in the package choice.
 */
export function ContractForm({
  initial,
  packages,
  properties,
  fixedProperty,
  edit,
  canSetPrice,
  cancelHref,
}: {
  initial: FormValues;
  packages: PackageOption[];
  properties: PropertyOption[];
  fixedProperty?: { id: string; label: string };
  edit?: { id: string; updatedAt: string; termsOnly: boolean };
  canSetPrice: boolean;
  cancelHref: string;
}) {
  const [state, formAction, pending] = useGuardedActionState<ContractFormState>(
    edit ? updateContract : createContract,
    { status: "idle" },
  );
  const values = state.status === "error" ? state.values : initial;
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  const error = (name: string) => {
    const key = fields[name];
    return key ? t.form.errors[key] : undefined;
  };
  const value = (name: string) => values[name] ?? "";
  const termsOnly = edit?.termsOnly ?? false;

  return (
    <form action={formAction} className="flex flex-col gap-5" noValidate>
      {edit ? (
        <>
          <input type="hidden" name="id" value={edit.id} />
          <input type="hidden" name="updatedAt" value={edit.updatedAt} />
        </>
      ) : null}
      {fixedProperty && !edit ? (
        <input type="hidden" name="propertyId" value={fixedProperty.id} />
      ) : null}

      {state.status === "error" ? (
        <p role="alert" className="rounded-lg bg-danger-soft p-4 text-body-sm text-danger-ink">
          {state.error ? c.errors[state.error] : t.form.checkFields}
        </p>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={c.sections.contract}>
          {fixedProperty ? (
            <div className="flex flex-col gap-2">
              <span className="text-label text-ink">{f.property}</span>
              <span className="text-body text-ink">{fixedProperty.label}</span>
            </div>
          ) : (
            <Field name="propertyId" label={f.property} error={error("propertyId")}>
              <Select defaultValue={value("propertyId")}>
                <option value="">{c.chooseProperty}</option>
                {properties.map((property) => (
                  <option key={property.id} value={property.id}>
                    {property.name} · {property.customerName}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {termsOnly ? (
            <p className="rounded-lg bg-surface-sunken p-4 text-body-sm text-ink-secondary">
              {c.form.termsOnly}
            </p>
          ) : (
            <>
              <Field name="packageId" label={f.package} error={error("packageId")}>
                <Select defaultValue={value("packageId")}>
                  <option value="">{c.choosePackage}</option>
                  {packages.map((pkg) => (
                    <option key={pkg.id} value={pkg.id}>
                      {pkg.name} · {formatMoney(pkg.price_cents, pkg.currency)}
                    </option>
                  ))}
                </Select>
              </Field>
              {canSetPrice ? (
                <Field name="price" label={f.price} hint={f.priceHint} error={error("price")}>
                  <Input defaultValue={value("price")} inputMode="decimal" autoComplete="off" />
                </Field>
              ) : null}
              <Field name="startDate" label={f.startDate} error={error("startDate")}>
                <DateInput defaultValue={value("startDate")} />
              </Field>
            </>
          )}
        </Card>

        <Card title={c.sections.terms}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              name="limitWithoutApproval"
              label={f.limitWithoutApproval}
              hint={f.limitHint}
              error={error("limitWithoutApproval")}
            >
              <Input defaultValue={value("limitWithoutApproval")} inputMode="decimal" />
            </Field>
            <Field
              name="emergencyLimit"
              label={f.emergencyLimit}
              hint={f.emergencyHint}
              error={error("emergencyLimit")}
            >
              <Input defaultValue={value("emergencyLimit")} inputMode="decimal" />
            </Field>
            <Field
              name="responseDeadlineHours"
              label={f.responseDeadlineHours}
              error={error("responseDeadlineHours")}
            >
              <Input defaultValue={value("responseDeadlineHours")} inputMode="numeric" />
            </Field>
            <Field
              name="noticePeriodDays"
              label={f.noticePeriodDays}
              error={error("noticePeriodDays")}
            >
              <Input defaultValue={value("noticePeriodDays")} inputMode="numeric" />
            </Field>
          </div>
          <Field
            name="scopeOfAuthority"
            label={f.scopeOfAuthority}
            error={error("scopeOfAuthority")}
          >
            <Textarea defaultValue={value("scopeOfAuthority")} rows={3} maxLength={2000} />
          </Field>
          <Field name="notes" label={f.notes} error={error("notes")}>
            <Textarea defaultValue={value("notes")} rows={3} maxLength={2000} />
          </Field>
        </Card>
      </div>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? t.common.saving : edit ? c.form.update : c.form.create}
        </Button>
        <Link href={cancelHref} className={buttonVariants({ variant: "secondary" })}>
          {t.common.cancel}
        </Link>
      </div>
    </form>
  );
}
