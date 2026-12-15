"use client";

import Link from "next/link";
import { useState } from "react";
import { workOrderPriorities, workOrderTypes, type WorkOrderType } from "@pcp/shared";
import { Card } from "@/components/layout/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { DateInput, TimeInput } from "@/components/ui/date-time-input";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import {
  createWorkOrder,
  updateWorkOrder,
  type FormValues,
  type WorkOrderFormState,
} from "./actions";

const t = getMessages();
const w = t.workOrders;
const f = w.fields;

export type TemplateOption = {
  id: string;
  name: string;
  type: WorkOrderType;
  packageName: string | null;
};

/** A new work order or changes to a draft or scheduled one (AP-43). */
export function WorkOrderForm({
  initial,
  properties,
  technicians,
  templates,
  fixedProperty,
  edit,
  cancelHref,
}: {
  initial: FormValues;
  properties: { id: string; label: string }[];
  technicians: { id: string; full_name: string }[];
  templates: TemplateOption[];
  fixedProperty?: { id: string; label: string };
  edit?: { id: string; updatedAt: string };
  cancelHref: string;
}) {
  const [state, formAction, pending] = useGuardedActionState<WorkOrderFormState>(
    edit ? updateWorkOrder : createWorkOrder,
    { status: "idle" },
  );
  const values = state.status === "error" ? state.values : initial;
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  const error = (name: string) => {
    const key = fields[name];
    return key ? t.form.errors[key] : undefined;
  };
  const value = (name: string) => values[name] ?? "";
  const [type, setType] = useState(value("type") || "intervention");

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
          {state.error ? w.errors[state.error] : t.form.checkFields}
        </p>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          {fixedProperty ? (
            <div className="flex flex-col gap-2">
              <span className="text-label text-ink">{f.property}</span>
              <span className="text-body text-ink">{fixedProperty.label}</span>
            </div>
          ) : (
            <Field name="propertyId" label={f.property} error={error("propertyId")}>
              <Select defaultValue={value("propertyId")}>
                <option value="">{w.chooseProperty}</option>
                {properties.map((property) => (
                  <option key={property.id} value={property.id}>
                    {property.label}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="type" label={f.type} error={error("type")}>
              <Select value={type} onChange={(event) => setType(event.target.value)}>
                {workOrderTypes.map((option) => (
                  <option key={option} value={option}>
                    {w.type[option]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field name="priority" label={f.priority} error={error("priority")}>
              <Select defaultValue={value("priority") || "normal"}>
                {workOrderPriorities.map((option) => (
                  <option key={option} value={option}>
                    {w.priority[option]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field name="description" label={f.description} error={error("description")}>
            <Textarea defaultValue={value("description")} rows={4} maxLength={2000} />
          </Field>
          <Field
            name="checklistTemplateId"
            label={f.checklistTemplate}
            hint={f.checklistHint}
            error={error("checklistTemplateId")}
          >
            <Select key={type} defaultValue={value("checklistTemplateId")}>
              <option value="">{w.noTemplate}</option>
              {templates
                .filter((template) => template.type === type)
                .map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.packageName
                      ? `${template.name} · ${template.packageName}`
                      : template.name}
                  </option>
                ))}
            </Select>
          </Field>
        </Card>

        <Card title={w.assign.title} description={w.assign.hint}>
          <Field name="technicianId" label={f.technician} error={error("technicianId")}>
            <Select defaultValue={value("technicianId")}>
              <option value="">{w.noTechnician}</option>
              {technicians.map((technician) => (
                <option key={technician.id} value={technician.id}>
                  {technician.full_name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field name="date" label={f.date} error={error("date")}>
              <DateInput defaultValue={value("date")} />
            </Field>
            <Field name="timeFrom" label={f.timeFrom} error={error("timeFrom")}>
              <TimeInput defaultValue={value("timeFrom")} />
            </Field>
            <Field name="timeTo" label={f.timeTo} error={error("timeTo")}>
              <TimeInput defaultValue={value("timeTo")} />
            </Field>
          </div>
          <p className="text-caption text-ink-muted">{f.timeHint}</p>
        </Card>
      </div>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? t.common.saving : edit ? w.form.update : w.form.create}
        </Button>
        <Link href={cancelHref} className={buttonVariants({ variant: "secondary" })}>
          {t.common.cancel}
        </Link>
      </div>
    </form>
  );
}
