"use client";

import { useState } from "react";
import { installationKinds, installationStates, meterTypes, roomConditions } from "@pcp/shared";
import { Card } from "@/components/layout/card";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-time-input";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import {
  addAddendum,
  completeInspection,
  deletePhoto,
  saveInspection,
  saveRoomEntry,
  type InspectionActionState,
} from "./actions";

const t = getMessages();
const i = t.properties.inspection;

const idle: InspectionActionState = { status: "idle" };

type Ids = { propertyId: string; inspectionId: string };

function Hidden({ propertyId, inspectionId }: Ids) {
  return (
    <>
      <input type="hidden" name="propertyId" value={propertyId} />
      <input type="hidden" name="inspectionId" value={inspectionId} />
    </>
  );
}

function useFieldErrors(state: InspectionActionState) {
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  return (name: string) => {
    const key = fields[name];
    return key ? t.form.errors[key] : undefined;
  };
}

function Feedback({ state }: { state: InspectionActionState }) {
  if (state.status === "done") {
    return (
      <p role="status" className="text-body-sm text-success">
        {i.saved}
      </p>
    );
  }
  if (state.status === "error") {
    return (
      <p role="alert" className="text-body-sm text-danger">
        {state.error ? i.errors[state.error] : t.form.checkFields}
      </p>
    );
  }
  return null;
}

/** Date, installations, meters, risks and notes of a draft (AP-21). */
export function GeneralForm({ ids, initial }: { ids: Ids; initial: Record<string, string> }) {
  const [state, formAction, pending] = useGuardedActionState(saveInspection, idle);
  const values = state.status === "error" && state.values ? state.values : initial;
  const error = useFieldErrors(state);

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      <Hidden {...ids} />
      <Card title={i.sections.general}>
        <Field name="inspectedOn" label={i.fields.inspectedOn} error={error("inspectedOn")}>
          <DateInput defaultValue={values.inspectedOn} className="sm:w-56" />
        </Field>
      </Card>

      <Card title={i.sections.installations}>
        <div className="grid gap-5 sm:grid-cols-2">
          {installationKinds.map((kind) => (
            <fieldset key={kind} className="flex flex-col gap-3">
              <legend className="mb-1 text-label text-ink">{i.installation[kind]}</legend>
              <Field name={`${kind}State`} label={i.fields.state} error={error(`${kind}State`)}>
                <Select defaultValue={values[`${kind}State`] ?? ""}>
                  <option value="">{i.notRated}</option>
                  {installationStates.map((state) => (
                    <option key={state} value={state}>
                      {i.state[state]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field name={`${kind}Note`} label={i.fields.note} error={error(`${kind}Note`)}>
                <Input defaultValue={values[`${kind}Note`]} autoComplete="off" maxLength={1000} />
              </Field>
            </fieldset>
          ))}
        </div>
      </Card>

      <Card title={i.sections.meters}>
        <div className="grid gap-5 sm:grid-cols-3">
          {meterTypes.map((type) => (
            <fieldset key={type} className="flex flex-col gap-3">
              <legend className="mb-1 text-label text-ink">{i.meter[type]}</legend>
              <Field
                name={`${type}Meter`}
                label={i.fields.meterNumber}
                error={error(`${type}Meter`)}
              >
                <Input defaultValue={values[`${type}Meter`]} autoComplete="off" maxLength={50} />
              </Field>
              <Field
                name={`${type}Reading`}
                label={i.fields.reading}
                error={error(`${type}Reading`)}
              >
                <Input defaultValue={values[`${type}Reading`]} inputMode="decimal" />
              </Field>
            </fieldset>
          ))}
        </div>
      </Card>

      <Card title={i.sections.risks}>
        <Field name="risks" label={i.fields.risks} error={error("risks")}>
          <Textarea defaultValue={values.risks} rows={3} maxLength={2000} />
        </Field>
        <Field name="notes" label={i.fields.notes} error={error("notes")}>
          <Textarea defaultValue={values.notes} rows={3} maxLength={2000} />
        </Field>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? t.common.saving : i.save}
        </Button>
        <Feedback state={state} />
      </div>
    </form>
  );
}

/** Condition and note of one room in a draft. */
export function RoomEntryForm({
  ids,
  roomId,
  condition,
  note,
}: {
  ids: Ids;
  roomId: string;
  condition: string;
  note: string;
}) {
  const [state, formAction, pending] = useGuardedActionState(saveRoomEntry, idle);
  const values = state.status === "error" && state.values ? state.values : { condition, note };
  const error = useFieldErrors(state);

  return (
    <form action={formAction} noValidate className="flex flex-col gap-3">
      <Hidden {...ids} />
      <input type="hidden" name="roomId" value={roomId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field
          id={`room-${roomId}-condition`}
          name="condition"
          label={i.fields.condition}
          error={error("condition")}
        >
          <Select defaultValue={values.condition ?? ""}>
            <option value="">{i.notRated}</option>
            {roomConditions.map((value) => (
              <option key={value} value={value}>
                {i.condition[value]}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id={`room-${roomId}-note`}
          name="note"
          label={i.fields.note}
          error={error("note")}
          className="sm:col-span-2"
        >
          <Input defaultValue={values.note} autoComplete="off" maxLength={1000} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? t.common.saving : i.saveRoom}
        </Button>
        <Feedback state={state} />
      </div>
    </form>
  );
}

/** Removes a photo from the draft. */
export function DeletePhotoButton({ ids, photoId }: { ids: Ids; photoId: string }) {
  const [state, formAction, pending] = useGuardedActionState(deletePhoto, idle);
  return (
    <form action={formAction} className="flex flex-col gap-1">
      <Hidden {...ids} />
      <input type="hidden" name="photoId" value={photoId} />
      <Button type="submit" variant="ghost" disabled={pending}>
        {i.photos.remove}
      </Button>
      {state.status === "error" ? (
        <p role="alert" className="text-body-sm text-danger">
          {i.errors[state.error ?? "unavailable"]}
        </p>
      ) : null}
    </form>
  );
}

/** "Zaključi pregled" with a confirmation step: afterwards nothing can be changed. */
export function CompleteControl({ ids }: { ids: Ids }) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useGuardedActionState(completeInspection, idle);

  if (!confirming) {
    return (
      <div className="flex flex-col gap-2">
        <div>
          <Button type="button" onClick={() => setConfirming(true)}>
            {i.complete.button}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-lg bg-warning-soft p-4">
      <Hidden {...ids} />
      <p className="text-body-sm text-ink">{i.complete.question}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={() => setConfirming(false)}
        >
          {t.common.cancel}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? i.complete.confirming : i.complete.confirm}
        </Button>
      </div>
      {state.status === "error" ? (
        <p role="alert" className="text-body-sm text-danger">
          {i.errors[state.error ?? "unavailable"]}
        </p>
      ) : null}
    </form>
  );
}

/** An admin's correction below the completed inspection. */
export function AddendumForm({ ids }: { ids: Ids }) {
  const [state, formAction, pending] = useGuardedActionState(addAddendum, idle);
  const values = state.status === "error" && state.values ? state.values : {};
  const error = useFieldErrors(state);
  return (
    <form
      action={formAction}
      noValidate
      className="flex flex-col gap-3 border-t border-line pt-4"
      key={state.status === "done" ? state.at : "form"}
    >
      <Hidden {...ids} />
      <Field name="text" label={i.addenda.text} error={error("text")}>
        <Textarea defaultValue={values.text} rows={3} maxLength={2000} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? i.addenda.adding : i.addenda.add}
        </Button>
        {state.status === "error" ? (
          <p role="alert" className="text-body-sm text-danger">
            {state.error ? i.errors[state.error] : t.form.checkFields}
          </p>
        ) : null}
      </div>
    </form>
  );
}
