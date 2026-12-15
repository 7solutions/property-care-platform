"use client";

import { useState } from "react";
import { customerRoles, type CustomerRole } from "@pcp/shared";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { MemberRow } from "@/lib/customers/data";
import { format, getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import {
  addMember,
  removeMember,
  setMemberApproval,
  type AddMemberState,
  type MemberActionState,
} from "../actions";

const t = getMessages();
const m = t.customers.members;

/** Family members with app access and their approval right (AP-12). */
export function Members({
  customerId,
  members,
  canManage,
}: {
  customerId: string;
  members: MemberRow[];
  canManage: boolean;
}) {
  return (
    <div className="flex flex-col gap-5">
      {members.length === 0 ? (
        <p className="text-body text-ink-muted">{m.empty}</p>
      ) : (
        <ul className="flex flex-col">
          {members.map((member) => (
            <MemberItem
              key={member.id}
              customerId={customerId}
              member={member}
              canManage={canManage}
            />
          ))}
        </ul>
      )}
      {canManage ? <AddMemberForm customerId={customerId} /> : null}
    </div>
  );
}

function MemberItem({
  customerId,
  member,
  canManage,
}: {
  customerId: string;
  member: MemberRow;
  canManage: boolean;
}) {
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [approvalState, approvalAction, approvalPending] = useGuardedActionState<MemberActionState>(
    setMemberApproval,
    { status: "idle" },
  );
  const [removeState, removeAction, removePending] = useGuardedActionState<MemberActionState>(
    removeMember,
    { status: "idle" },
  );
  const error =
    approvalState.status === "error"
      ? approvalState.error
      : removeState.status === "error"
        ? removeState.error
        : null;
  const isOwner = member.role === "owner";

  return (
    <li className="flex flex-col gap-3 border-t border-line py-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-label text-ink">
            {member.profile.full_name}
            <span className="font-normal text-ink-muted"> · {m.roles[member.role]}</span>
          </span>
          <span className="text-body-sm text-ink-muted">
            {[member.profile.email, member.profile.phone].filter(Boolean).join(" · ")}
          </span>
          <span
            className={
              member.can_approve ? "text-body-sm text-success" : "text-body-sm text-ink-muted"
            }
          >
            {isOwner ? m.ownerApproves : member.can_approve ? `✓ ${m.approves}` : m.doesNotApprove}
          </span>
        </div>
        {canManage && !confirmingRemove ? (
          <div className="flex flex-wrap gap-2">
            {!isOwner ? (
              <form action={approvalAction}>
                <input type="hidden" name="customerId" value={customerId} />
                <input type="hidden" name="memberId" value={member.id} />
                <input
                  type="hidden"
                  name="canApprove"
                  value={member.can_approve ? "false" : "true"}
                />
                <Button type="submit" variant="secondary" disabled={approvalPending}>
                  {member.can_approve ? m.revoke : m.grant}
                </Button>
              </form>
            ) : null}
            <Button type="button" variant="destructive" onClick={() => setConfirmingRemove(true)}>
              {m.remove}
            </Button>
          </div>
        ) : null}
      </div>
      {confirmingRemove ? (
        <form action={removeAction} className="flex flex-col gap-3 rounded-lg bg-danger-soft p-4">
          <input type="hidden" name="customerId" value={customerId} />
          <input type="hidden" name="memberId" value={member.id} />
          <p className="text-body-sm text-danger-ink">
            {format(m.removeQuestion, { name: member.profile.full_name })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={removePending}
              onClick={() => setConfirmingRemove(false)}
            >
              {t.common.cancel}
            </Button>
            <Button type="submit" variant="destructive" disabled={removePending}>
              {m.removeConfirm}
            </Button>
          </div>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {m.errors[error]}
        </p>
      ) : null}
    </li>
  );
}

function AddMemberForm({ customerId }: { customerId: string }) {
  const [state, formAction, pending] = useGuardedActionState<AddMemberState>(addMember, {
    status: "idle",
  });
  const values = state.status === "error" ? state.values : {};
  const [role, setRole] = useState<CustomerRole>(
    values.role === "owner" || values.role === "member" ? values.role : "member",
  );
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  const error = (name: string) => {
    const key = fields[name];
    return key ? t.form.errors[key] : undefined;
  };

  return (
    <form
      action={formAction}
      noValidate
      className="flex flex-col gap-4 border-t border-line pt-5"
      // A new, empty form after each successful add.
      key={state.status === "done" ? state.name : "form"}
    >
      <h3 className="text-label text-ink">{m.add.title}</h3>
      <input type="hidden" name="customerId" value={customerId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="fullName" label={m.add.fullName} error={error("fullName")}>
          <Input defaultValue={values.fullName} autoComplete="off" maxLength={200} />
        </Field>
        <Field name="email" label={m.add.email} error={error("email")}>
          <Input type="email" defaultValue={values.email} autoComplete="off" />
        </Field>
        <Field name="phone" label={`${m.add.phone} (${t.common.optional})`} error={error("phone")}>
          <Input type="tel" defaultValue={values.phone} autoComplete="off" />
        </Field>
        <Field name="role" label={m.add.role} error={error("role")}>
          <Select value={role} onChange={(event) => setRole(event.target.value as CustomerRole)}>
            {customerRoles.map((value) => (
              <option key={value} value={value}>
                {m.roles[value]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {role === "member" ? (
        <label className="flex items-center gap-3 text-body text-ink">
          <input
            type="checkbox"
            name="canApprove"
            defaultChecked={values.canApprove === "on"}
            className="size-5 accent-brand"
          />
          {m.add.canApprove}
        </label>
      ) : (
        <p className="text-body-sm text-ink-muted">{m.ownerApproves}</p>
      )}
      <p className="text-caption text-ink-muted">{m.noInvitation}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? m.add.submitting : m.add.submit}
        </Button>
        {state.status === "done" ? (
          <p role="status" className="text-body-sm text-success">
            {format(m.add.done, { name: state.name })}
          </p>
        ) : null}
        {state.status === "error" ? (
          <p role="alert" className="text-body-sm text-danger">
            {state.error ? m.errors[state.error] : t.form.checkFields}
          </p>
        ) : null}
      </div>
    </form>
  );
}
