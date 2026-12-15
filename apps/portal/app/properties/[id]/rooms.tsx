"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { format, getMessages } from "@/lib/i18n";
import type { RoomRow } from "@/lib/properties/data";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { addRoom, moveRoom, removeRoom, renameRoom, type DetailActionState } from "../actions";

const t = getMessages();
const r = t.properties.rooms;

const idle: DetailActionState = { status: "idle" };

function errorText(state: DetailActionState) {
  if (state.status !== "error") return null;
  return state.error ? t.properties.errors[state.error] : t.form.checkFields;
}

/** Rooms of a property: add, rename, reorder, remove (AP-20). */
export function Rooms({
  propertyId,
  rooms,
  canEdit,
}: {
  propertyId: string;
  rooms: RoomRow[];
  canEdit: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      {rooms.length === 0 ? (
        <p className="text-body text-ink-muted">{r.empty}</p>
      ) : (
        <ol className="flex flex-col">
          {rooms.map((room, index) => (
            <RoomItem
              key={room.id}
              propertyId={propertyId}
              room={room}
              first={index === 0}
              last={index === rooms.length - 1}
              canEdit={canEdit}
            />
          ))}
        </ol>
      )}
      {canEdit ? <AddRoomForm propertyId={propertyId} /> : null}
    </div>
  );
}

function RoomItem({
  propertyId,
  room,
  first,
  last,
  canEdit,
}: {
  propertyId: string;
  room: RoomRow;
  first: boolean;
  last: boolean;
  canEdit: boolean;
}) {
  const [mode, setMode] = useState<"view" | "rename" | "remove">("view");
  const [moveState, moveAction, movePending] = useGuardedActionState(moveRoom, idle);
  const [renameState, renameAction, renamePending] = useGuardedActionState<DetailActionState>(
    async (previous, formData) => {
      const result = await renameRoom(previous, formData);
      if (result.status === "done") setMode("view");
      return result;
    },
    idle,
  );
  const [removeState, removeAction, removePending] = useGuardedActionState(removeRoom, idle);
  const error = errorText(moveState) ?? errorText(renameState) ?? errorText(removeState);
  const hidden = (
    <>
      <input type="hidden" name="propertyId" value={propertyId} />
      <input type="hidden" name="roomId" value={room.id} />
    </>
  );

  return (
    <li className="flex flex-col gap-3 border-t border-line py-3 first:border-t-0 first:pt-0">
      {mode === "rename" ? (
        <form action={renameAction} noValidate className="flex flex-wrap items-end gap-2">
          {hidden}
          <Field
            id={`room-name-${room.id}`}
            name="name"
            label={r.name}
            className="min-w-0 flex-1"
            error={
              renameState.status === "error" && renameState.fields?.name
                ? t.form.errors[renameState.fields.name]
                : undefined
            }
          >
            <Input defaultValue={room.name} autoComplete="off" maxLength={80} />
          </Field>
          <Button type="submit" variant="secondary" disabled={renamePending}>
            {r.save}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setMode("view")}>
            {t.common.cancel}
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-body text-ink">{room.name}</span>
          {canEdit && mode === "view" ? (
            <div className="flex flex-wrap gap-2">
              <form action={moveAction}>
                {hidden}
                <input type="hidden" name="direction" value="up" />
                <Button
                  type="submit"
                  variant="ghost"
                  disabled={first || movePending}
                  aria-label={format(r.moveUp, { name: room.name })}
                >
                  ↑
                </Button>
              </form>
              <form action={moveAction}>
                {hidden}
                <input type="hidden" name="direction" value="down" />
                <Button
                  type="submit"
                  variant="ghost"
                  disabled={last || movePending}
                  aria-label={format(r.moveDown, { name: room.name })}
                >
                  ↓
                </Button>
              </form>
              <Button type="button" variant="secondary" onClick={() => setMode("rename")}>
                {r.rename}
              </Button>
              <Button type="button" variant="destructive" onClick={() => setMode("remove")}>
                {r.remove}
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {mode === "remove" ? (
        <form action={removeAction} className="flex flex-col gap-3 rounded-lg bg-danger-soft p-4">
          {hidden}
          <p className="text-body-sm text-danger-ink">
            {format(r.removeQuestion, { name: room.name })}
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
              {r.remove}
            </Button>
          </div>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
    </li>
  );
}

function AddRoomForm({ propertyId }: { propertyId: string }) {
  const [state, formAction, pending] = useGuardedActionState(addRoom, idle);
  const values = state.status === "error" ? (state.values ?? {}) : {};
  const nameError =
    state.status === "error" && state.fields?.name ? t.form.errors[state.fields.name] : undefined;

  return (
    <form
      action={formAction}
      noValidate
      className="flex flex-wrap items-end gap-2 border-t border-line pt-4"
      key={state.status === "done" ? state.at : "form"}
    >
      <input type="hidden" name="propertyId" value={propertyId} />
      <Field
        id="room-new-name"
        name="name"
        label={r.name}
        error={nameError}
        className="min-w-0 flex-1"
      >
        <Input
          defaultValue={typeof values.name === "string" ? values.name : ""}
          autoComplete="off"
          maxLength={80}
        />
      </Field>
      <Button type="submit" variant="secondary" disabled={pending}>
        {r.add}
      </Button>
      {state.status === "error" && state.error ? (
        <p role="alert" className="w-full text-body-sm text-danger">
          {t.properties.errors[state.error]}
        </p>
      ) : null}
    </form>
  );
}
