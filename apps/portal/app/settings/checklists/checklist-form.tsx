"use client";

import Link from "next/link";
import { useState } from "react";
import { maxChecklistItems, workOrderTypes } from "@pcp/shared";
import { Card } from "@/components/layout/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { format, getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { saveChecklistTemplate, type ChecklistFormState } from "./actions";

const t = getMessages();
const k = t.checklists;

export type ItemValues = { id: string; text: string; photoRequired: boolean; perRoom: boolean };

let rowKey = 0;
const withKey = (item: ItemValues) => ({ ...item, key: ++rowKey });

/** Name, type, package and the item rows of a checklist template (admins). */
export function ChecklistForm({
  initial,
  initialItems,
  packages,
  edit,
}: {
  initial: Record<string, string>;
  initialItems: ItemValues[];
  packages: { id: string; name: string }[];
  edit?: { id: string; updatedAt: string };
}) {
  const [state, formAction, pending] = useGuardedActionState<ChecklistFormState>(
    saveChecklistTemplate,
    { status: "idle" },
  );
  const values = state.status === "error" ? state.values : initial;
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  const error = (name: string) => {
    const key = fields[name];
    return key ? t.form.errors[key] : undefined;
  };
  const [items, setItems] = useState(() =>
    (initialItems.length > 0
      ? initialItems
      : [{ id: "", text: "", photoRequired: false, perRoom: false }]
    ).map(withKey),
  );
  // Rows live in state (React resets a form's fields after its action), so nothing typed is lost.
  const change = (key: number, patch: Partial<ItemValues>) =>
    setItems((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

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
          {state.error ? k.errors[state.error] : t.form.checkFields}
        </p>
      ) : null}

      <Card>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field name="name" label={k.fields.name} error={error("name")}>
            <Input defaultValue={values.name ?? ""} maxLength={120} />
          </Field>
          <Field name="workOrderType" label={k.fields.workOrderType} error={error("workOrderType")}>
            <Select defaultValue={values.workOrderType || "visit"}>
              {workOrderTypes.map((type) => (
                <option key={type} value={type}>
                  {t.workOrders.type[type]}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            name="packageId"
            label={k.fields.package}
            hint={k.fields.packageHint}
            error={error("packageId")}
          >
            <Select defaultValue={values.packageId ?? ""}>
              <option value="">{k.allPackages}</option>
              {packages.map((pkg) => (
                <option key={pkg.id} value={pkg.id}>
                  {pkg.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <label className="flex items-center gap-2 text-body text-ink">
          <input
            type="checkbox"
            name="active"
            defaultChecked={values.active === "on"}
            className="size-4 accent-brand"
          />
          {k.fields.active}
        </label>
      </Card>

      <Card title={k.fields.items} description={k.copyNote}>
        <ol className="flex flex-col gap-3">
          {items.map((item, index) => (
            <li key={item.key} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name={`item_id_${index}`} value={item.id} />
              <Field
                id={`item-text-${item.key}`}
                name={`item_text_${index}`}
                label={format(k.fields.itemText, { number: String(index + 1) })}
                error={error(`item_text_${index}`)}
                className="min-w-0 flex-1"
              >
                <Input
                  defaultValue={item.text}
                  maxLength={200}
                  onChange={(event) => change(item.key, { text: event.target.value })}
                />
              </Field>
              <label className="flex h-control-height items-center gap-2 text-body-sm text-ink">
                <input
                  type="checkbox"
                  name={`item_photo_${index}`}
                  checked={item.photoRequired}
                  onChange={(event) => change(item.key, { photoRequired: event.target.checked })}
                  className="size-4 accent-brand"
                />
                {k.fields.photoRequired}
              </label>
              <label className="flex h-control-height items-center gap-2 text-body-sm text-ink">
                <input
                  type="checkbox"
                  name={`item_room_${index}`}
                  checked={item.perRoom}
                  onChange={(event) => change(item.key, { perRoom: event.target.checked })}
                  className="size-4 accent-brand"
                />
                {k.fields.perRoom}
              </label>
              <Button
                type="button"
                variant="ghost"
                aria-label={`${k.removeItem} ${index + 1}`}
                onClick={() => setItems((rows) => rows.filter((row) => row.key !== item.key))}
              >
                {k.removeItem}
              </Button>
            </li>
          ))}
        </ol>
        {items.length < maxChecklistItems ? (
          <div>
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                setItems((rows) => [
                  ...rows,
                  withKey({ id: "", text: "", photoRequired: false, perRoom: false }),
                ])
              }
            >
              {k.addItem}
            </Button>
          </div>
        ) : null}
      </Card>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? t.common.saving : edit ? k.form.update : k.form.create}
        </Button>
        <Link href="/settings/checklists" className={buttonVariants({ variant: "secondary" })}>
          {t.common.cancel}
        </Link>
      </div>
    </form>
  );
}
