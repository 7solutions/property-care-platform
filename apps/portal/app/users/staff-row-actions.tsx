"use client";

import { canSendInvite, staffRoles, type StaffRole, type StaffStatus } from "@pcp/shared";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { format, getMessages } from "@/lib/i18n";
import {
  changeRoleAction,
  removeStaffAction,
  resendInviteAction,
  sendPasswordLinkAction,
  type StaffActionState,
} from "./staff-actions";
import { staffResultMessage } from "./staff-messages";

const t = getMessages().users;
const s = t.staff;

type Member = {
  id: string;
  fullName: string;
  role: StaffRole;
  status: StaffStatus;
  lastSignInAt: string | null;
  /** Opened the invite link but never set a password (public.staff_needing_password). */
  needsPassword: boolean;
};

function Result({ state }: { state: StaffActionState }) {
  const message = staffResultMessage(state);
  if (!message) return null;
  return (
    <p
      role={state.status === "error" ? "alert" : "status"}
      className={
        state.status === "error" ? "text-body-sm text-danger" : "text-body-sm text-success"
      }
    >
      {message}
    </p>
  );
}

/**
 * Role change, removal and (re)sending the invite for one staff member, each with a confirmation
 * step. When the action would leave fewer than two active admins, the confirmation says so; it
 * does not refuse (the database keeps the floor of one, decided 2026-12-08).
 */
export function StaffRowActions({
  member,
  activeAdmins,
}: {
  member: Member;
  activeAdmins: number;
}) {
  const idle: StaffActionState = { status: "idle" };
  const [roleState, roleAction, rolePending] = useActionState(changeRoleAction, idle);
  const [removeState, removeAction, removePending] = useActionState(removeStaffAction, idle);
  const [inviteState, inviteAction, invitePending] = useActionState(resendInviteAction, idle);
  const [passwordState, passwordAction, passwordPending] = useActionState(
    sendPasswordLinkAction,
    idle,
  );
  const [role, setRole] = useState<StaffRole>(member.role);
  const [confirming, setConfirming] = useState<"role" | "remove" | null>(null);

  const leavesFewAdmins = member.role === "admin" && member.status === "active" && activeAdmins < 3;
  const canInvite = canSendInvite(member);

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap justify-end gap-2">
        <label className="sr-only" htmlFor={`role-${member.id}`}>
          {format(s.roleFor, { name: member.fullName })}
        </label>
        <Select
          id={`role-${member.id}`}
          value={role}
          onChange={(event) => {
            setRole(event.target.value as StaffRole);
            setConfirming(null);
          }}
          className="w-auto"
        >
          {staffRoles.map((option) => (
            <option key={option} value={option}>
              {t.roles[option]}
            </option>
          ))}
        </Select>
        <Button
          type="button"
          variant="secondary"
          disabled={role === member.role}
          onClick={() => setConfirming("role")}
        >
          {s.changeRole}
        </Button>
        {member.role === "technician" && member.status === "no_access" ? (
          <Button type="button" variant="secondary" disabled title={s.technicianInviteLater}>
            {s.sendInvite}
          </Button>
        ) : canInvite ? (
          <form action={inviteAction}>
            <input type="hidden" name="id" value={member.id} />
            <Button type="submit" variant="secondary" disabled={invitePending}>
              {member.status === "invited" ? s.resendInvite : s.sendInvite}
            </Button>
          </form>
        ) : member.status === "invited" && member.needsPassword ? (
          <form action={passwordAction}>
            <input type="hidden" name="id" value={member.id} />
            <Button type="submit" variant="secondary" disabled={passwordPending}>
              {passwordPending ? s.working : s.sendPasswordLink}
            </Button>
          </form>
        ) : null}
        <Button type="button" variant="destructive" onClick={() => setConfirming("remove")}>
          {s.remove}
        </Button>
      </div>

      {confirming === "role" ? (
        <form action={roleAction} className="flex flex-col items-end gap-2">
          <input type="hidden" name="id" value={member.id} />
          <input type="hidden" name="role" value={role} />
          <p className="text-body-sm text-ink-secondary">
            {format(s.confirmRole, { name: member.fullName, role: t.roles[role] })}
          </p>
          {leavesFewAdmins && role !== "admin" ? (
            <p className="text-body-sm text-warning">{s.fewAdminsWarning}</p>
          ) : null}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={() => setConfirming(null)}>
              {s.cancel}
            </Button>
            <Button type="submit" disabled={rolePending}>
              {rolePending ? s.working : s.confirm}
            </Button>
          </div>
        </form>
      ) : null}

      {confirming === "remove" ? (
        <form action={removeAction} className="flex flex-col items-end gap-2">
          <input type="hidden" name="id" value={member.id} />
          <p className="text-body-sm text-ink-secondary">
            {format(s.confirmRemove, { name: member.fullName })}
          </p>
          {leavesFewAdmins ? (
            <p className="text-body-sm text-warning">{s.fewAdminsWarning}</p>
          ) : null}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={() => setConfirming(null)}>
              {s.cancel}
            </Button>
            <Button type="submit" variant="destructive" disabled={removePending}>
              {removePending ? s.working : s.confirmRemoveButton}
            </Button>
          </div>
        </form>
      ) : null}

      <Result state={roleState} />
      <Result state={removeState} />
      <Result state={inviteState} />
      <Result state={passwordState} />
    </div>
  );
}
