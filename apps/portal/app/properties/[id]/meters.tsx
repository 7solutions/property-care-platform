"use client";

import { useState } from "react";
import { defaultMeterUnit, meterTypes, meterTypeUnits, type MeterType } from "@pcp/shared";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { getMessages } from "@/lib/i18n";
import type { MeterRow } from "@/lib/properties/data";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { saveMeter, type MeterActionState } from "./meter-actions";

const t = getMessages();
const m = t.meters;
const idle: MeterActionState = { status: "idle" };

/** Meters of a property ("Struja VT", "Voda kupatilo"); read at every visit (FA-26). */
export function Meters({
  propertyId,
  meters,
  canEdit,
}: {
  propertyId: string;
  meters: MeterRow[];
  canEdit: boolean;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      {meters.length === 0 ? (
        <p className="text-body text-ink-muted">{m.empty}</p>
      ) : (
        <ul className="flex flex-col">
          {meters.map((meter) => (
            <MeterItem key={meter.id} propertyId={propertyId} meter={meter} canEdit={canEdit} />
          ))}
        </ul>
      )}
      {canEdit ? (
        adding ? (
          <div className="border-t border-line pt-4">
            <MeterForm propertyId={propertyId} onDone={() => setAdding(false)} />
          </div>
        ) : (
          <div>
            <Button type="button" variant="secondary" onClick={() => setAdding(true)}>
              {m.add}
            </Button>
          </div>
        )
      ) : null}
    </div>
  );
}

function MeterItem({
  propertyId,
  meter,
  canEdit,
}: {
  propertyId: string;
  meter: MeterRow;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <li className="border-t border-line py-3 first:border-t-0 first:pt-0">
        <MeterForm propertyId={propertyId} meter={meter} onDone={() => setEditing(false)} />
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 border-t border-line py-3 first:border-t-0 first:pt-0">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-label text-ink">
          {meter.label}
          {meter.active ? null : <span className="text-ink-muted"> · {m.inactive}</span>}
        </span>
        <span className="text-body-sm text-ink-muted">
          {[m.types[meter.meter_type], m.units[meter.unit], meter.serial_number]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      {canEdit ? (
        <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
          {m.edit}
        </Button>
      ) : null}
    </li>
  );
}

function MeterForm({
  propertyId,
  meter,
  onDone,
}: {
  propertyId: string;
  meter?: MeterRow;
  onDone: () => void;
}) {
  const [type, setType] = useState<MeterType>(meter?.meter_type ?? "electricity");
  const [unit, setUnit] = useState(meter?.unit ?? defaultMeterUnit(type));
  const [active, setActive] = useState(meter?.active ?? true);
  const [state, formAction, pending] = useGuardedActionState<MeterActionState>(
    async (previous, formData) => {
      const result = await saveMeter(previous, formData);
      if (result.status === "done") onDone();
      return result;
    },
    idle,
  );
  const error = (name: string) => {
    const key = state.status === "error" ? state.fields?.[name] : undefined;
    return key ? t.form.errors[key] : undefined;
  };
  const prefix = meter ? `meter-${meter.id}` : "meter-new";
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="propertyId" value={propertyId} />
      {meter ? <input type="hidden" name="meterId" value={meter.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`${prefix}-type`} name="meterType" label={m.type} error={error("meterType")}>
          <Select
            value={type}
            onChange={(event) => {
              const next = event.target.value as MeterType;
              setType(next);
              if (!meterTypeUnits[next].includes(unit)) setUnit(defaultMeterUnit(next));
            }}
          >
            {meterTypes.map((value) => (
              <option key={value} value={value}>
                {m.types[value]}
              </option>
            ))}
          </Select>
        </Field>
        <Field id={`${prefix}-unit`} name="unit" label={m.unit} error={error("unit")}>
          <Select value={unit} onChange={(event) => setUnit(event.target.value as typeof unit)}>
            {meterTypeUnits[type].map((value) => (
              <option key={value} value={value}>
                {m.units[value]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id={`${prefix}-label`}
          name="label"
          label={m.label}
          hint={m.labelHint}
          error={error("label")}
        >
          <Input defaultValue={meter?.label ?? ""} maxLength={60} required />
        </Field>
        <Field
          id={`${prefix}-serial`}
          name="serialNumber"
          label={m.serial}
          error={error("serialNumber")}
        >
          <Input defaultValue={meter?.serial_number ?? ""} maxLength={60} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-body-sm text-ink">
        <input
          type="checkbox"
          name="active"
          checked={active}
          onChange={(event) => setActive(event.target.checked)}
          className="accent-brand"
        />
        {m.active}
      </label>
      {state.status === "error" && state.error ? (
        <p role="alert" className="text-body-sm text-danger">
          {m.errors[state.error]}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={pending} onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? m.saving : m.save}
        </Button>
      </div>
    </form>
  );
}
