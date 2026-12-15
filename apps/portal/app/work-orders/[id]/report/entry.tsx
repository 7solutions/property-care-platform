"use client";

import { useState, useTransition } from "react";
import {
  answerResults,
  findingUrgencies,
  type AnswerResult,
  type FindingUrgency,
} from "@pcp/shared";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { format, getMessages } from "@/lib/i18n";
import type { Report } from "@/lib/reports/service";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { cn } from "@/lib/utils";
import {
  saveAnswersAction,
  saveReadingsAction,
  startReportAction,
  submitReportAction,
  type ReportActionState,
} from "./actions";
import { PhotoAdder, PhotoStrip } from "./photos";

const t = getMessages();
const r = t.reports;
const idle: ReportActionState = { status: "idle" };

export function ErrorLine({ state }: { state: ReportActionState }) {
  if (state.status !== "error") return null;
  const message =
    state.error === "incomplete" && state.missing
      ? format(r.submit.incomplete, {
          answers: String(state.missing.answers),
          photos: String(state.missing.photos),
          meterPhotos: String(state.missing.meterPhotos),
        })
      : r.errors[state.error];
  return (
    <p role="alert" className="text-body-sm text-danger">
      {message}
    </p>
  );
}

/** Scheduled → in progress: the office names the technician who did the visit (pilot). */
export function StartForm({
  id,
  technicians,
  defaultTechnician,
}: {
  id: string;
  technicians: { id: string; full_name: string }[];
  defaultTechnician: string | null;
}) {
  const [state, formAction, pending] = useGuardedActionState(startReportAction, idle);
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />
      <p className="text-body-sm text-ink-secondary">{r.start.hint}</p>
      <Field
        id="report-performer"
        name="performedBy"
        label={r.start.performer}
        className="max-w-sm"
      >
        <Select defaultValue={defaultTechnician ?? ""} required>
          {technicians.map((technician) => (
            <option key={technician.id} value={technician.id}>
              {technician.full_name}
            </option>
          ))}
        </Select>
      </Field>
      <ErrorLine state={state} />
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? r.start.submitting : r.start.submit}
        </Button>
      </div>
    </form>
  );
}

type Row = {
  itemId: string;
  roomId: string | null;
  text: string;
  room: string | null;
  photoRequired: boolean;
};
type Draft = {
  result: AnswerResult | null;
  note: string;
  urgency: FindingUrgency;
  resolvedOnSite: boolean;
};

const rowKey = (row: { itemId: string; roomId: string | null }) =>
  `${row.itemId}/${row.roomId ?? ""}`;

/** One row per item, and per room for items checked in every room (FA-20). */
function rowsOf(report: Report): Row[] {
  return report.workOrder.checklist.flatMap((item): Row[] =>
    item.perRoom
      ? report.rooms.map((room) => ({
          itemId: item.id,
          roomId: room.id,
          text: item.text,
          room: room.name,
          photoRequired: item.photoRequired,
        }))
      : [
          {
            itemId: item.id,
            roomId: null,
            text: item.text,
            room: null,
            photoRequired: item.photoRequired,
          },
        ],
  );
}

/** The checklist while in progress: OK, issue or could-not-check per row, with photos. */
export function AnswersForm({ report }: { report: Report }) {
  const rows = rowsOf(report);
  const saved = new Map(report.answers.map((answer) => [rowKey(answer), answer]));
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(
      rows.map((row) => {
        const answer = saved.get(rowKey(row));
        return [
          rowKey(row),
          {
            result: answer?.result ?? null,
            note: answer?.note ?? "",
            urgency: answer?.urgency ?? "normal",
            resolvedOnSite: answer?.resolvedOnSite ?? false,
          },
        ];
      }),
    ),
  );
  const [state, setState] = useState<
    ReportActionState | { status: "invalid" } | { status: "nothing" }
  >(idle);
  const [pending, startTransition] = useTransition();
  const update = (key: string, change: Partial<Draft>) =>
    setDrafts((current) => ({ ...current, [key]: { ...current[key]!, ...change } }));

  const missingNote = (key: string) => {
    const draft = drafts[key]!;
    return draft.result === "issue" && draft.note.trim() === "";
  };

  function save() {
    const answers = rows
      .filter((row) => drafts[rowKey(row)]!.result !== null)
      .map((row) => {
        const draft = drafts[rowKey(row)]!;
        return {
          itemId: row.itemId,
          roomId: row.roomId,
          result: draft.result,
          note: draft.note,
          urgency: draft.result === "issue" ? draft.urgency : null,
          resolvedOnSite: draft.result === "issue" && draft.resolvedOnSite,
        };
      });
    if (answers.length === 0) return setState({ status: "nothing" });
    if (rows.some((row) => missingNote(rowKey(row)))) return setState({ status: "invalid" });
    startTransition(async () => setState(await saveAnswersAction(report.workOrder.id, answers)));
  }

  if (report.workOrder.checklist.length === 0) {
    return <p className="text-body text-ink-muted">{r.checklist.empty}</p>;
  }
  const hasRoomItems = report.workOrder.checklist.some((item) => item.perRoom);

  return (
    <div className="flex flex-col gap-4">
      {hasRoomItems && report.rooms.length === 0 ? (
        <p className="rounded-lg border border-warning-line bg-warning-soft p-4 text-body-sm text-ink">
          {r.checklist.noRooms}
        </p>
      ) : null}
      <ol className="flex flex-col">
        {rows.map((row) => {
          const key = rowKey(row);
          const draft = drafts[key]!;
          const answer = saved.get(key);
          const photos = answer
            ? report.photos.filter((photo) => photo.answerId === answer.id)
            : [];
          const name = `answer-${key}`;
          return (
            <li
              key={key}
              className="flex flex-col gap-3 border-t border-line py-4 first:border-t-0 first:pt-0"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-label text-ink">
                  {row.text}
                  {row.room ? <span className="text-ink-muted"> · {row.room}</span> : null}
                </span>
                {row.photoRequired ? (
                  <span className="text-caption text-ink-muted">{r.checklist.photoRequired}</span>
                ) : null}
              </div>
              <fieldset className="flex flex-wrap gap-2">
                <legend className="sr-only">
                  {row.text}
                  {row.room ? ` · ${row.room}` : ""}
                </legend>
                {answerResults.map((result) => (
                  <label
                    key={result}
                    className={cn(
                      "flex h-control-height cursor-pointer items-center gap-2 rounded-md border px-3 text-label",
                      draft.result === result
                        ? "border-brand bg-brand-soft text-ink"
                        : "border-line-strong bg-surface-raised text-ink-secondary hover:bg-surface-sunken",
                    )}
                  >
                    <input
                      type="radio"
                      name={name}
                      value={result}
                      checked={draft.result === result}
                      onChange={() => update(key, { result })}
                      className="accent-brand"
                    />
                    {r.result[result]}
                  </label>
                ))}
              </fieldset>
              {draft.result !== null ? (
                <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                  <Field
                    id={`note-${key}`}
                    name={`note-${key}`}
                    label={r.note}
                    error={
                      state.status === "invalid" && missingNote(key) ? r.noteRequired : undefined
                    }
                  >
                    <Textarea
                      value={draft.note}
                      maxLength={2000}
                      className="min-h-16"
                      onChange={(event) => update(key, { note: event.target.value })}
                    />
                  </Field>
                  {draft.result === "issue" ? (
                    <div className="flex flex-col gap-3">
                      <Field id={`urgency-${key}`} name={`urgency-${key}`} label={r.urgency}>
                        <Select
                          value={draft.urgency}
                          onChange={(event) =>
                            update(key, { urgency: event.target.value as FindingUrgency })
                          }
                        >
                          {findingUrgencies.map((urgency) => (
                            <option key={urgency} value={urgency}>
                              {r.urgencyLevels[urgency]}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <label className="flex items-start gap-2 text-body-sm text-ink">
                        <input
                          type="checkbox"
                          checked={draft.resolvedOnSite}
                          onChange={(event) =>
                            update(key, { resolvedOnSite: event.target.checked })
                          }
                          className="mt-1 accent-brand"
                        />
                        <span>
                          {r.resolvedOnSite}
                          <span className="block text-caption text-ink-muted">
                            {r.resolvedHint}
                          </span>
                        </span>
                      </label>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {answer ? (
                <div className="flex flex-col gap-2">
                  <PhotoStrip photos={photos} />
                  <PhotoAdder
                    workOrderId={report.workOrder.id}
                    roomId={row.roomId}
                    answerId={answer.id}
                  />
                </div>
              ) : row.photoRequired ? (
                <p className="text-caption text-ink-muted">{r.photos.saveFirst}</p>
              ) : null}
            </li>
          );
        })}
      </ol>
      {state.status === "nothing" ? (
        <p role="alert" className="text-body-sm text-danger">
          {r.checklist.nothing}
        </p>
      ) : state.status === "invalid" ? (
        <p role="alert" className="text-body-sm text-danger">
          {r.noteRequired}
        </p>
      ) : state.status === "error" ? (
        <ErrorLine state={state} />
      ) : state.status === "done" ? (
        <p role="status" className="text-body-sm text-success">
          {r.checklist.saved}
        </p>
      ) : null}
      <div>
        <Button type="button" onClick={save} disabled={pending}>
          {pending ? r.checklist.saving : r.checklist.save}
        </Button>
      </div>
    </div>
  );
}

/** Photos of the visit that belong to no answer. */
export function GeneralPhotos({ report }: { report: Report }) {
  // Meter photos (FA-26) are shown with their meter, not here.
  const meterPhotos = new Set(report.readings.map((reading) => reading.photoId));
  const photos = report.photos.filter(
    (photo) => photo.answerId === null && !meterPhotos.has(photo.id),
  );
  return (
    <div className="flex flex-col gap-3">
      {photos.length === 0 ? (
        <p className="text-body text-ink-muted">{r.photos.none}</p>
      ) : (
        <PhotoStrip photos={photos} />
      )}
      <PhotoAdder workOrderId={report.workOrder.id} roomId={null} answerId={null} />
    </div>
  );
}

/**
 * Meter readings (FA-26): one per active meter, each with a photo of the meter (required when
 * the report is sent). The database computes the warnings.
 */
export function ReadingsForm({ report }: { report: Report }) {
  const meters = report.meters.filter((meter) => meter.active);
  const existing = new Map(report.readings.map((reading) => [reading.meterId, reading]));
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      meters.map((meter) => {
        const reading = existing.get(meter.id);
        return [meter.id, reading ? String(reading.value).replace(".", ",") : ""];
      }),
    ),
  );
  const [photoIds, setPhotoIds] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(meters.map((meter) => [meter.id, existing.get(meter.id)?.photoId ?? null])),
  );
  const [state, setState] = useState<ReportActionState | { status: "nothing" }>(idle);
  const [pending, startTransition] = useTransition();

  if (meters.length === 0) return <p className="text-body text-ink-muted">{r.meters.empty}</p>;

  const readingOf = (meterId: string, photoId: string | null) => ({
    // The reading's id is kept, so saving again updates the same reading.
    id: existing.get(meterId)?.id ?? crypto.randomUUID(),
    meterId,
    value: values[meterId],
    photoId,
  });

  function save() {
    const readings = meters
      .filter((meter) => values[meter.id]!.trim() !== "")
      .map((meter) => readingOf(meter.id, photoIds[meter.id] ?? null));
    if (readings.length === 0) return setState({ status: "nothing" });
    startTransition(async () => setState(await saveReadingsAction(report.workOrder.id, readings)));
  }

  /** A new meter photo replaces the old one; a reading already typed is saved with it at once. */
  function photoAdded(meterId: string, photoId: string) {
    setPhotoIds((current) => ({ ...current, [meterId]: photoId }));
    if (values[meterId]!.trim() === "") return;
    startTransition(async () =>
      setState(await saveReadingsAction(report.workOrder.id, [readingOf(meterId, photoId)])),
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-6 sm:grid-cols-2">
        {meters.map((meter) => {
          const warning = existing.get(meter.id)?.warning;
          const photoId = photoIds[meter.id];
          const photo = report.photos.filter((p) => p.id === photoId);
          const needsPhoto = values[meter.id]!.trim() !== "" && !photoId;
          return (
            <div key={meter.id} className="flex flex-col gap-2">
              <Field
                id={`meter-${meter.id}`}
                name={`meter-${meter.id}`}
                label={`${meter.label} · ${format(r.meters.value, { unit: t.meters.units[meter.unit] })}`}
                error={warning ? r.meters.warning[warning] : undefined}
              >
                <Input
                  inputMode="decimal"
                  value={values[meter.id]}
                  onChange={(event) =>
                    setValues((current) => ({ ...current, [meter.id]: event.target.value }))
                  }
                />
              </Field>
              {photo.length > 0 ? (
                <div className="w-1/3">
                  <PhotoStrip photos={photo} />
                </div>
              ) : null}
              {needsPhoto ? (
                <p className="text-body-sm text-danger">{r.meters.photoRequired}</p>
              ) : null}
              <PhotoAdder
                workOrderId={report.workOrder.id}
                roomId={null}
                answerId={null}
                label={photoId ? r.meters.photo : r.meters.photoAdd}
                multiple={false}
                onUploaded={(id) => photoAdded(meter.id, id)}
              />
            </div>
          );
        })}
      </div>
      {state.status === "nothing" ? (
        <p role="alert" className="text-body-sm text-danger">
          {r.meters.nothing}
        </p>
      ) : state.status === "error" ? (
        <ErrorLine state={state} />
      ) : state.status === "done" ? (
        <p role="status" className="text-body-sm text-success">
          {r.meters.saved}
        </p>
      ) : null}
      <div>
        <Button type="button" variant="secondary" onClick={save} disabled={pending}>
          {pending ? r.meters.saving : r.meters.save}
        </Button>
      </div>
    </div>
  );
}

/** In progress → completed: time spent, then the database checks completeness (AP-44). */
export function SubmitForm({ id, timeSpent }: { id: string; timeSpent: number | null }) {
  const [state, formAction, pending] = useGuardedActionState(submitReportAction, idle);
  const timeError = state.status === "error" ? state.fields?.timeSpentMinutes : undefined;
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="id" value={id} />
      <Field
        id="report-time"
        name="timeSpentMinutes"
        label={r.submit.time}
        className="max-w-48"
        error={timeError ? t.form.errors[timeError] : undefined}
      >
        <Input inputMode="numeric" defaultValue={timeSpent ?? ""} required />
      </Field>
      <ErrorLine state={state} />
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? r.submit.submitting : r.submit.submit}
        </Button>
      </div>
    </form>
  );
}
