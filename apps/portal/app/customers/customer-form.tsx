"use client";

import Link from "next/link";

import { customerSources, customerStatuses, languages, residenceCountries } from "@pcp/shared";
import { Card } from "@/components/layout/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { countryName, languageName } from "@/lib/format";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { createCustomer, updateCustomer, type CustomerFormState } from "./actions";

const t = getMessages();
const f = t.customers.fields;

/** Create or edit a customer (AP-10, AP-11). Values come back from the server on errors. */
export function CustomerForm({
  initial,
  edit,
  cancelHref,
}: {
  initial: Record<string, string>;
  edit?: { id: string; updatedAt: string };
  cancelHref: string;
}) {
  const [state, formAction, pending] = useGuardedActionState<CustomerFormState>(
    edit ? updateCustomer : createCustomer,
    { status: "idle" },
  );
  const values = state.status === "error" ? state.values : initial;
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  const error = (name: string) => {
    const key = fields[name];
    return key ? t.form.errors[key] : undefined;
  };

  const countryOptions = (
    <>
      <option value="">{t.customers.chooseCountry}</option>
      {residenceCountries.map((code) => (
        <option key={code} value={code}>
          {countryName(code)}
        </option>
      ))}
    </>
  );

  return (
    <form action={formAction} className="flex flex-col gap-5" noValidate>
      {edit ? (
        <>
          <input type="hidden" name="id" value={edit.id} />
          <input type="hidden" name="updatedAt" value={edit.updatedAt} />
        </>
      ) : null}

      {state.status === "error" ? (
        <p role="alert" className="rounded-lg bg-danger-soft p-4 text-body-sm text-danger-ink">
          {state.error ? t.customers.errors[state.error] : t.form.checkFields}
        </p>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t.customers.sections.contact}>
          <Field name="name" label={f.name} error={error("name")}>
            <Input defaultValue={values.name} autoComplete="off" required maxLength={200} />
          </Field>
          <Field
            name="countryOfResidence"
            label={f.countryOfResidence}
            error={error("countryOfResidence")}
          >
            <Select defaultValue={values.countryOfResidence ?? ""}>{countryOptions}</Select>
          </Field>
          <Field name="language" label={f.language} error={error("language")}>
            <Select defaultValue={values.language || "bs"}>
              {languages.map((code) => (
                <option key={code} value={code}>
                  {languageName(code)}
                </option>
              ))}
            </Select>
          </Field>
          <Field name="phone" label={f.phone} error={error("phone")}>
            <Input type="tel" defaultValue={values.phone} autoComplete="off" />
          </Field>
          <Field name="email" label={f.email} error={error("email")}>
            <Input type="email" defaultValue={values.email} autoComplete="off" />
          </Field>
          <Field name="whatsapp" label={f.whatsapp} error={error("whatsapp")}>
            <Input type="tel" defaultValue={values.whatsapp} autoComplete="off" />
          </Field>
        </Card>

        <div className="flex flex-col gap-5">
          <Card title={t.customers.sections.crm}>
            <Field name="status" label={f.status} error={error("status")}>
              <Select defaultValue={values.status || "lead"}>
                {customerStatuses.map((status) => (
                  <option key={status} value={status}>
                    {t.customers.status[status]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field name="source" label={f.source} error={error("source")}>
              <Select defaultValue={values.source ?? ""}>
                <option value="">{t.customers.unknownSource}</option>
                {customerSources.map((source) => (
                  <option key={source} value={source}>
                    {t.customers.source[source]}
                  </option>
                ))}
              </Select>
            </Field>
          </Card>

          <Card title={t.customers.sections.billing}>
            <Field name="billingStreet" label={f.billingStreet} error={error("billingStreet")}>
              <Input defaultValue={values.billingStreet} autoComplete="off" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field
                name="billingPostalCode"
                label={f.billingPostalCode}
                error={error("billingPostalCode")}
              >
                <Input defaultValue={values.billingPostalCode} autoComplete="off" />
              </Field>
              <Field
                name="billingCity"
                label={f.billingCity}
                error={error("billingCity")}
                className="sm:col-span-2"
              >
                <Input defaultValue={values.billingCity} autoComplete="off" />
              </Field>
            </div>
            <Field name="billingCountry" label={f.billingCountry} error={error("billingCountry")}>
              <Select defaultValue={values.billingCountry ?? ""}>{countryOptions}</Select>
            </Field>
            <Field name="taxNumber" label={f.taxNumber} error={error("taxNumber")}>
              <Input defaultValue={values.taxNumber} autoComplete="off" />
            </Field>
          </Card>
        </div>
      </div>

      <Card title={t.customers.sections.notes}>
        <Field name="notes" label={f.notes} error={error("notes")}>
          <Textarea defaultValue={values.notes} rows={4} maxLength={2000} />
        </Field>
      </Card>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? t.common.saving : edit ? t.customers.form.update : t.customers.form.create}
        </Button>
        <Link href={cancelHref} className={buttonVariants({ variant: "secondary" })}>
          {t.common.cancel}
        </Link>
      </div>
    </form>
  );
}
