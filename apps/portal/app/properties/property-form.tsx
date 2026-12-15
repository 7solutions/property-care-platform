"use client";

import Link from "next/link";

import { propertyFeatures, propertyStatuses, propertyTypes } from "@pcp/shared";
import { Card } from "@/components/layout/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { createProperty, updateProperty, type FormValues, type PropertyFormState } from "./actions";

const t = getMessages();
const p = t.properties;
const f = p.fields;

const str = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

/** Create or edit a property (AP-20). Values come back from the server on errors. */
export function PropertyForm({
  initial,
  customers,
  areas,
  edit,
  cancelHref,
}: {
  initial: FormValues;
  customers: { id: string; name: string }[];
  /** Areas to choose from (admins add them on the price list page). */
  areas: { id: string; name: string }[];
  edit?: { id: string; updatedAt: string; customerName: string };
  cancelHref: string;
}) {
  const [state, formAction, pending] = useGuardedActionState<PropertyFormState>(
    edit ? updateProperty : createProperty,
    { status: "idle" },
  );
  const values = state.status === "error" ? state.values : initial;
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  const error = (name: string) => {
    const key = fields[name];
    return key ? t.form.errors[key] : undefined;
  };
  const features = Array.isArray(values.features) ? values.features : [];

  return (
    <form action={formAction} className="flex flex-col gap-5" noValidate>
      {edit ? (
        <>
          <input type="hidden" name="id" value={edit.id} />
          <input type="hidden" name="updatedAt" value={edit.updatedAt} />
          {/* The owner of a property does not change; its history stays with them. */}
          <input type="hidden" name="customerId" value={str(values.customerId)} />
        </>
      ) : null}

      {state.status === "error" ? (
        <p role="alert" className="rounded-lg bg-danger-soft p-4 text-body-sm text-danger-ink">
          {state.error ? p.errors[state.error] : t.form.checkFields}
        </p>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={p.sections.location}>
          {edit ? (
            <div className="flex flex-col gap-2">
              <span className="text-label text-ink">{f.customerId}</span>
              <span className="text-body text-ink">{edit.customerName}</span>
            </div>
          ) : (
            <Field name="customerId" label={f.customerId} error={error("customerId")}>
              <Select defaultValue={str(values.customerId)}>
                <option value="">{p.chooseCustomer}</option>
                {customers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field name="name" label={f.name} error={error("name")}>
            <Input defaultValue={str(values.name)} autoComplete="off" maxLength={120} />
          </Field>
          <Field name="street" label={f.street} error={error("street")}>
            <Input defaultValue={str(values.street)} autoComplete="off" maxLength={200} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field name="postalCode" label={f.postalCode} error={error("postalCode")}>
              <Input defaultValue={str(values.postalCode)} autoComplete="off" maxLength={20} />
            </Field>
            <Field name="city" label={f.city} error={error("city")} className="sm:col-span-2">
              <Input defaultValue={str(values.city)} autoComplete="off" maxLength={100} />
            </Field>
          </div>
          <Field name="areaId" label={f.area} error={error("areaId")}>
            <Select defaultValue={str(values.areaId)}>
              <option value="">{p.chooseArea}</option>
              {areas.map((area) => (
                <option key={area.id} value={area.id}>
                  {area.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field name="gps" label={f.gps} hint={f.gpsHint} error={error("gps")}>
            <Input defaultValue={str(values.gps)} autoComplete="off" inputMode="decimal" />
          </Field>
        </Card>

        <Card title={p.sections.details}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="type" label={f.type} error={error("type")}>
              <Select defaultValue={str(values.type) || "house"}>
                {propertyTypes.map((type) => (
                  <option key={type} value={type}>
                    {p.type[type]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field name="status" label={f.status} error={error("status")}>
              <Select defaultValue={str(values.status) || "active"}>
                {propertyStatuses.map((status) => (
                  <option key={status} value={status}>
                    {p.status[status]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field name="livingAreaM2" label={f.livingAreaM2} error={error("livingAreaM2")}>
              <Input defaultValue={str(values.livingAreaM2)} inputMode="numeric" />
            </Field>
            <Field name="plotAreaM2" label={f.plotAreaM2} error={error("plotAreaM2")}>
              <Input defaultValue={str(values.plotAreaM2)} inputMode="numeric" />
            </Field>
          </div>
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-label text-ink">{f.features}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {propertyFeatures.map((feature) => (
                <label key={feature} className="flex items-center gap-3 text-body text-ink">
                  <input
                    type="checkbox"
                    name="features"
                    value={feature}
                    defaultChecked={features.includes(feature)}
                    className="size-5 accent-brand"
                  />
                  {p.feature[feature]}
                </label>
              ))}
            </div>
            {error("features") ? (
              <p className="text-body-sm text-danger">{error("features")}</p>
            ) : null}
          </fieldset>
        </Card>
      </div>

      <Card title={p.sections.notes}>
        <Field name="notes" label={f.notes} error={error("notes")}>
          <Textarea defaultValue={str(values.notes)} rows={4} maxLength={2000} />
        </Field>
      </Card>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? t.common.saving : edit ? p.form.update : p.form.create}
        </Button>
        <Link href={cancelHref} className={buttonVariants({ variant: "secondary" })}>
          {t.common.cancel}
        </Link>
      </div>
    </form>
  );
}
