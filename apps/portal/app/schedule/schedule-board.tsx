"use client";

import Link from "next/link";
import { toDateInput } from "@pcp/shared";
import { startTransition, useActionState, useState, type DragEvent } from "react";
import { Card } from "@/components/layout/card";
import { Button } from "@/components/ui/button";
import { TimeInput } from "@/components/ui/date-time-input";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { format, getMessages, plural } from "@/lib/i18n";
import type { ScheduleCard, ScheduleRow } from "@/lib/schedule/grid";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { workOrderTypeCard, workOrderTypeText } from "@/lib/work-orders/display";
import { cn } from "@/lib/utils";
import {
  acceptSuggestedTechnician,
  assignWorkOrder,
  generateVisits,
  moveWorkOrder,
  type WorkOrderActionState,
} from "../work-orders/actions";

const t = getMessages();
const s = t.schedule;
const w = t.workOrders;

type Day = { date: string; label: string; isToday: boolean; isWeekend: boolean };

const dragType = "application/x-work-order";

/** Dan / Sedmica / Mapa: only the week view exists for now (AP-42 brings the others). */
export function ViewSwitch() {
  const views = [
    { key: "day", label: s.views.day, active: false },
    { key: "week", label: s.views.week, active: true },
    { key: "map", label: s.views.map, active: false },
  ];
  return (
    <div
      role="group"
      aria-label={s.views.label}
      className="inline-flex rounded-md border border-line bg-surface-sunken p-1"
    >
      {views.map((view) => (
        <button
          key={view.key}
          type="button"
          aria-pressed={view.active}
          disabled={!view.active}
          title={view.active ? undefined : s.views.soon}
          className={cn(
            "rounded-sm px-3 py-1 text-label",
            view.active ? "bg-surface-raised text-ink" : "text-ink-muted disabled:opacity-60",
          )}
        >
          {view.label}
        </button>
      ))}
    </div>
  );
}

/** "Generiši posjete za <mjesec>": next month's package visits as drafts; safe to repeat. */
export function GenerateVisitsButton({ month }: { month: string }) {
  const [state, formAction, pending] = useGuardedActionState<WorkOrderActionState>(generateVisits, {
    status: "idle",
  });
  return (
    <form action={formAction} className="flex flex-col items-end gap-1">
      <Button type="submit" disabled={pending}>
        {pending ? s.generate.generating : format(s.generate.button, { month })}
      </Button>
      {state.status === "done" ? (
        <p role="status" className="text-caption text-ink-muted">
          {state.count ? plural(s.generate.done, state.count) : format(s.generate.none, { month })}
        </p>
      ) : null}
      {state.status === "error" ? (
        <p role="alert" className="text-caption text-danger">
          {w.errors[state.error ?? "unavailable"]}
        </p>
      ) : null}
    </form>
  );
}

function OrderCard({
  card,
  draggable,
  onDragStart,
}: {
  card: ScheduleCard;
  draggable: boolean;
  onDragStart: (event: DragEvent, card: ScheduleCard) => void;
}) {
  return (
    <Link
      href={`/work-orders/${card.id}`}
      draggable={draggable}
      onDragStart={(event) => onDragStart(event, card)}
      className={cn(
        "block rounded-sm px-2 py-1.5 hover:outline-2 hover:outline-line-strong",
        workOrderTypeCard[card.type],
      )}
    >
      <span className="block text-caption font-semibold">
        {format(s.cardTime, { time: card.time ?? "", type: w.type[card.type] })}
      </span>
      <span className="block truncate text-caption">{card.propertyName}</span>
    </Link>
  );
}

/** One click turns a generated visit's suggested technician into its technician. */
function AcceptSuggestion({ id, name }: { id: string; name: string }) {
  const [state, formAction, pending] = useGuardedActionState<WorkOrderActionState>(
    acceptSuggestedTechnician,
    { status: "idle" },
  );
  return (
    <form action={formAction} className="flex flex-col gap-1">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" variant="secondary" disabled={pending}>
        {pending ? s.suggestion.assigning : format(s.suggestion.button, { name })}
      </Button>
      {state.status === "error" ? (
        <p role="alert" className="text-caption text-danger">
          {w.errors[state.error ?? "unavailable"]}
        </p>
      ) : null}
    </form>
  );
}

function UnassignedCard({
  card,
  draggable,
  onDragStart,
  canAcceptSuggestion,
}: {
  card: ScheduleCard;
  draggable: boolean;
  onDragStart: (event: DragEvent, card: ScheduleCard) => void;
  canAcceptSuggestion: boolean;
}) {
  const suggestion =
    !card.technicianId && card.suggestedTechnicianId && card.suggestedTechnicianName
      ? { id: card.suggestedTechnicianId, name: card.suggestedTechnicianName }
      : null;
  const subline =
    card.packageName && card.visitNumber
      ? format(s.visitSubline, { package: card.packageName, number: String(card.visitNumber) })
      : card.description;
  return (
    <li>
      <Link
        href={`/work-orders/${card.id}`}
        draggable={draggable}
        onDragStart={(event) => onDragStart(event, card)}
        className="flex flex-col gap-1 rounded-md border border-line bg-surface-raised p-3 hover:border-line-strong"
      >
        <span className={cn("text-caption font-semibold", workOrderTypeText[card.type])}>
          {w.type[card.type]}
        </span>
        <span className="text-label font-semibold text-ink">{card.propertyName}</span>
        {subline ? <span className="truncate text-caption text-ink-muted">{subline}</span> : null}
        {suggestion ? (
          <span className="text-caption text-ink-secondary">
            {format(s.suggestion.label, { name: suggestion.name })}
          </span>
        ) : null}
      </Link>
      {suggestion && canAcceptSuggestion ? (
        <div className="mt-1">
          <AcceptSuggestion id={card.id} name={suggestion.name} />
        </div>
      ) : null}
    </li>
  );
}

/**
 * The week grid and the unassigned list (schedule mockup). Orders are dragged onto a technician
 * and day (native drag and drop); the form below does the same without dragging (keyboard,
 * touch). The database decides the status: with a technician and a time it is scheduled.
 */
export function ScheduleBoard({
  days,
  rows,
  unassigned,
  technicians,
  canManage,
}: {
  days: Day[];
  rows: ScheduleRow[];
  unassigned: ScheduleCard[];
  technicians: { id: string; full_name: string }[];
  canManage: boolean;
}) {
  const [moveState, moveAction, moving] = useActionState<WorkOrderActionState, FormData>(
    moveWorkOrder,
    { status: "idle" },
  );
  const [target, setTarget] = useState<string | null>(null);

  const startDrag = (event: DragEvent, card: ScheduleCard) => {
    event.dataTransfer.setData(dragType, card.id);
    event.dataTransfer.effectAllowed = "move";
  };
  const canDrag = (card: ScheduleCard) =>
    canManage && (card.status === "draft" || card.status === "scheduled");

  const dropProps = (technicianId: string, date: string) => {
    const key = `${technicianId}:${date}`;
    if (!canManage) return {};
    return {
      onDragOver: (event: DragEvent) => {
        if (!event.dataTransfer.types.includes(dragType)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (target !== key) setTarget(key);
      },
      onDragLeave: () => setTarget((current) => (current === key ? null : current)),
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        setTarget(null);
        const id = event.dataTransfer.getData(dragType);
        if (!id) return;
        const formData = new FormData();
        formData.set("id", id);
        formData.set("technicianId", technicianId);
        formData.set("date", date);
        startTransition(() => moveAction(formData));
      },
    };
  };

  const plannable = [
    ...unassigned,
    ...rows.flatMap((row) =>
      days.flatMap((day) => row.cells[day.date]!.filter((card) => card.status === "scheduled")),
    ),
  ];

  return (
    <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-5">
        <Card className="p-0">
          <div aria-live="polite" className="sr-only">
            {moving ? s.moving : ""}
          </div>
          {moveState.status === "error" ? (
            <p
              role="alert"
              className="m-5 mb-0 rounded-md bg-danger-soft p-3 text-body-sm text-danger-ink"
            >
              {format(s.moveFailed, { error: w.errors[moveState.error ?? "unavailable"] })}
            </p>
          ) : null}
          <div className="overflow-x-auto">
            <div
              role="table"
              aria-label={s.title}
              aria-busy={moving}
              className="grid min-w-max grid-cols-[var(--spacing-schedule-label-width)_repeat(7,minmax(var(--spacing-schedule-day-min),1fr))] lg:min-w-0"
            >
              <div role="row" className="contents">
                <div
                  role="columnheader"
                  className="border-b border-line px-3 py-3 text-caption text-ink-muted"
                >
                  {s.technician}
                </div>
                {days.map((day) => (
                  <div
                    key={day.date}
                    role="columnheader"
                    className={cn(
                      "border-b border-l border-line px-3 py-3 text-caption font-semibold",
                      day.isToday
                        ? "bg-brand-soft text-brand"
                        : day.isWeekend
                          ? "bg-surface-sunken text-ink-muted"
                          : "text-ink-secondary",
                    )}
                  >
                    {day.label}
                    {day.isToday ? <span className="sr-only"> ({s.today})</span> : null}
                  </div>
                ))}
              </div>

              {rows.length === 0 ? (
                <p className="col-span-full p-5 text-body text-ink-muted">{s.noTechnicians}</p>
              ) : null}

              {rows.map((row) => (
                <div key={row.technician.id} role="row" className="contents">
                  <div
                    role="rowheader"
                    className="flex flex-col gap-1 border-b border-line px-3 py-3"
                  >
                    <span className="text-label font-semibold text-ink">
                      {row.technician.full_name}
                    </span>
                    {row.areas.length > 0 ? (
                      <span className="text-caption text-ink-muted">{row.areas.join(", ")}</span>
                    ) : null}
                    <span className="text-caption text-ink-muted">
                      {plural(s.ordersShort, row.count)}
                    </span>
                  </div>
                  {days.map((day) => {
                    const key = `${row.technician.id}:${day.date}`;
                    return (
                      <div
                        key={day.date}
                        role="cell"
                        {...dropProps(row.technician.id, day.date)}
                        className={cn(
                          "flex min-h-20 flex-col gap-1 border-b border-l border-line p-1",
                          day.isToday ? "bg-brand-soft" : day.isWeekend ? "bg-surface-sunken" : "",
                          target === key ? "outline-2 -outline-offset-2 outline-focus-ring" : "",
                        )}
                      >
                        {row.cells[day.date]!.map((card) => (
                          <OrderCard
                            key={card.id}
                            card={card}
                            draggable={canDrag(card)}
                            onDragStart={startDrag}
                          />
                        ))}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </Card>

        {canManage ? <AssignForm orders={plannable} technicians={technicians} days={days} /> : null}
      </div>

      <aside className="w-full shrink-0 lg:w-schedule-aside-width">
        <Card title={format(s.unassigned, { count: String(unassigned.length) })}>
          <p className="text-body-sm text-ink-muted">{s.unassignedHint}</p>
          {unassigned.length === 0 ? (
            <p className="text-body-sm text-ink-muted">{s.unassignedEmpty}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {unassigned.map((card) => (
                <UnassignedCard
                  key={card.id}
                  card={card}
                  draggable={canDrag(card)}
                  onDragStart={startDrag}
                  canAcceptSuggestion={
                    canManage &&
                    technicians.some((technician) => technician.id === card.suggestedTechnicianId)
                  }
                />
              ))}
            </ul>
          )}
        </Card>
      </aside>
    </div>
  );
}

/** "Rasporedi" without dragging: order, technician, day and time. */
function AssignForm({
  orders,
  technicians,
  days,
}: {
  orders: ScheduleCard[];
  technicians: { id: string; full_name: string }[];
  days: Day[];
}) {
  const [state, formAction, pending] = useGuardedActionState<WorkOrderActionState>(
    assignWorkOrder,
    { status: "idle" },
  );
  const fieldError = (name: string) => {
    const key = state.status === "error" ? state.fields?.[name] : undefined;
    return key ? t.form.errors[key] : undefined;
  };
  const label = (card: ScheduleCard) =>
    [
      w.type[card.type],
      card.propertyName,
      card.time && card.date ? `${toDateInput(card.date)} ${card.time}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <Card title={s.assignTitle} description={s.assignHint}>
      <form
        action={formAction}
        key={state.status === "done" ? state.at : "form"}
        className="flex flex-col gap-4"
      >
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <Field id="assign-order" name="id" label={s.order} className="xl:col-span-2">
            <Select defaultValue="" required>
              <option value="">{s.chooseOrder}</option>
              {orders.map((card) => (
                <option key={card.id} value={card.id}>
                  {label(card)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="assign-technician"
            name="technicianId"
            label={w.fields.technician}
            error={fieldError("technicianId")}
          >
            <Select defaultValue="">
              <option value="">{w.noTechnician}</option>
              {technicians.map((technician) => (
                <option key={technician.id} value={technician.id}>
                  {technician.full_name}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="assign-date" name="date" label={w.fields.date} error={fieldError("date")}>
            <Select defaultValue={days[0]?.date ?? ""}>
              <option value="">{w.notPlanned}</option>
              {days.map((day) => (
                <option key={day.date} value={day.date}>
                  {day.label}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field
              id="assign-from"
              name="timeFrom"
              label={w.fields.timeFrom}
              error={fieldError("timeFrom")}
            >
              <TimeInput defaultValue="08:00" />
            </Field>
            <Field
              id="assign-to"
              name="timeTo"
              label={w.fields.timeTo}
              error={fieldError("timeTo")}
            >
              <TimeInput defaultValue="10:00" />
            </Field>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" disabled={pending}>
            {pending ? w.assign.submitting : w.assign.button}
          </Button>
          {state.status === "error" && state.error ? (
            <p role="alert" className="text-body-sm text-danger">
              {w.errors[state.error]}
            </p>
          ) : null}
        </div>
      </form>
    </Card>
  );
}
