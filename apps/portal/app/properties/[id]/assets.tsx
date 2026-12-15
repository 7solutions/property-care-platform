"use client";

import { useState } from "react";
import { assetTypes } from "@pcp/shared";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-time-input";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatDate } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";
import type { AssetRow } from "@/lib/properties/data";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { removeAsset, saveAsset, type DetailActionState } from "../actions";

const t = getMessages();
const a = t.properties.assets;

const idle: DetailActionState = { status: "idle" };

const assetName = (asset: AssetRow) =>
  asset.make_model ? `${a.types[asset.type]} · ${asset.make_model}` : a.types[asset.type];

/** Equipment of a property with year, warranty and last service (AP-22). */
export function Assets({
  propertyId,
  assets,
  canEdit,
}: {
  propertyId: string;
  assets: AssetRow[];
  canEdit: boolean;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      {assets.length === 0 ? (
        <p className="text-body text-ink-muted">{a.empty}</p>
      ) : (
        <ul className="flex flex-col">
          {assets.map((asset) => (
            <AssetItem key={asset.id} propertyId={propertyId} asset={asset} canEdit={canEdit} />
          ))}
        </ul>
      )}
      {canEdit ? (
        adding ? (
          <div className="border-t border-line pt-4">
            <AssetForm propertyId={propertyId} onDone={() => setAdding(false)} />
          </div>
        ) : (
          <div>
            <Button type="button" variant="secondary" onClick={() => setAdding(true)}>
              {a.add}
            </Button>
          </div>
        )
      ) : null}
    </div>
  );
}

function AssetItem({
  propertyId,
  asset,
  canEdit,
}: {
  propertyId: string;
  asset: AssetRow;
  canEdit: boolean;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "remove">("view");
  const [removeState, removeAction, removePending] = useGuardedActionState(removeAsset, idle);
  const facts = [
    asset.installed_year ? format(a.installed, { year: String(asset.installed_year) }) : null,
    asset.warranty_until ? format(a.warranty, { date: formatDate(asset.warranty_until) }) : null,
    asset.last_service_on ? format(a.service, { date: formatDate(asset.last_service_on) }) : null,
  ].filter(Boolean);

  return (
    <li className="flex flex-col gap-3 border-t border-line py-3 first:border-t-0 first:pt-0">
      {mode === "edit" ? (
        <AssetForm propertyId={propertyId} asset={asset} onDone={() => setMode("view")} />
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-label text-ink">{assetName(asset)}</span>
            {facts.length ? (
              <span className="text-body-sm text-ink-muted">{facts.join(" · ")}</span>
            ) : null}
            {asset.notes ? (
              <span className="text-body-sm whitespace-pre-line text-ink-secondary">
                {asset.notes}
              </span>
            ) : null}
          </div>
          {canEdit && mode === "view" ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={() => setMode("edit")}>
                {a.edit}
              </Button>
              <Button type="button" variant="destructive" onClick={() => setMode("remove")}>
                {a.remove}
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {mode === "remove" ? (
        <form action={removeAction} className="flex flex-col gap-3 rounded-lg bg-danger-soft p-4">
          <input type="hidden" name="propertyId" value={propertyId} />
          <input type="hidden" name="assetId" value={asset.id} />
          <p className="text-body-sm text-danger-ink">
            {format(a.removeQuestion, { name: assetName(asset) })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={removePending}
              onClick={() => setMode("view")}
            >
              {t.common.cancel}
            </Button>
            <Button type="submit" variant="destructive" disabled={removePending}>
              {a.remove}
            </Button>
          </div>
        </form>
      ) : null}
      {removeState.status === "error" ? (
        <p role="alert" className="text-body-sm text-danger">
          {t.properties.errors[removeState.error ?? "unavailable"]}
        </p>
      ) : null}
    </li>
  );
}

function AssetForm({
  propertyId,
  asset,
  onDone,
}: {
  propertyId: string;
  asset?: AssetRow;
  onDone: () => void;
}) {
  const [state, formAction, pending] = useGuardedActionState<DetailActionState>(
    async (previous, formData) => {
      const result = await saveAsset(previous, formData);
      if (result.status === "done") onDone();
      return result;
    },
    idle,
  );
  const prefix = asset ? `asset-${asset.id}` : "asset-new";
  const values =
    state.status === "error" && state.values
      ? (state.values as Record<string, string>)
      : {
          type: asset?.type ?? "",
          makeModel: asset?.make_model ?? "",
          installedYear: asset?.installed_year ? String(asset.installed_year) : "",
          warrantyUntil: asset?.warranty_until ?? "",
          lastServiceOn: asset?.last_service_on ?? "",
          notes: asset?.notes ?? "",
        };
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  const error = (name: string) => {
    const key = fields[name];
    return key ? t.form.errors[key] : undefined;
  };

  return (
    <form action={formAction} noValidate className="flex flex-col gap-4">
      <input type="hidden" name="propertyId" value={propertyId} />
      {asset ? <input type="hidden" name="assetId" value={asset.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${prefix}-type`} name="type" label={a.type} error={error("type")}>
          <Select defaultValue={values.type}>
            <option value="">{a.chooseType}</option>
            {assetTypes.map((type) => (
              <option key={type} value={type}>
                {a.types[type]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id={`${prefix}-makeModel`}
          name="makeModel"
          label={a.makeModel}
          error={error("makeModel")}
        >
          <Input defaultValue={values.makeModel} autoComplete="off" maxLength={120} />
        </Field>
        <Field
          id={`${prefix}-installedYear`}
          name="installedYear"
          label={a.installedYear}
          error={error("installedYear")}
        >
          <Input defaultValue={values.installedYear} inputMode="numeric" maxLength={4} />
        </Field>
        <Field
          id={`${prefix}-warrantyUntil`}
          name="warrantyUntil"
          label={a.warrantyUntil}
          error={error("warrantyUntil")}
        >
          <DateInput defaultValue={values.warrantyUntil} />
        </Field>
        <Field
          id={`${prefix}-lastServiceOn`}
          name="lastServiceOn"
          label={a.lastServiceOn}
          error={error("lastServiceOn")}
        >
          <DateInput defaultValue={values.lastServiceOn} />
        </Field>
      </div>
      <Field id={`${prefix}-notes`} name="notes" label={a.notes} error={error("notes")}>
        <Textarea defaultValue={values.notes} rows={2} maxLength={1000} />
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
        <Button type="button" variant="ghost" disabled={pending} onClick={onDone}>
          {t.common.cancel}
        </Button>
      </div>
    </form>
  );
}
