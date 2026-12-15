"use client";

import { staffRoles } from "@pcp/shared";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { inviteStaffAction, type StaffActionState } from "./staff-actions";
import { staffResultMessage } from "./staff-messages";

const messages = getMessages();
const t = messages.users;

/** "Pozovi korisnika": name, email and role. Technicians get an account without access for now. */
export function InviteForm() {
  const [state, formAction, pending] = useGuardedActionState<StaffActionState>(inviteStaffAction, {
    status: "idle",
  });
  const fields = state.status === "error" ? (state.fields ?? {}) : {};
  const values = state.status === "error" ? (state.values ?? {}) : {};
  const fieldError = (name: string) => {
    const key = fields[name] as keyof typeof messages.form.errors | undefined;
    return key ? (messages.form.errors[key] ?? messages.form.errors.invalid) : undefined;
  };
  const message = staffResultMessage(state);
  return (
    <form
      action={formAction}
      className="flex flex-col gap-4 rounded-lg bg-surface-raised p-5"
      key={state.status === "done" ? "reset" : "form"}
    >
      <h2 className="text-heading-sm text-ink">{t.staff.invite.title}</h2>
      <div className="grid gap-4 md:grid-cols-3">
        <Field name="fullName" label={t.staff.invite.name} error={fieldError("fullName")}>
          <Input defaultValue={values.fullName ?? ""} autoComplete="off" required maxLength={200} />
        </Field>
        <Field name="email" label={t.staff.invite.email} error={fieldError("email")}>
          <Input type="email" defaultValue={values.email ?? ""} autoComplete="off" required />
        </Field>
        <Field
          name="role"
          label={t.staff.invite.role}
          error={fieldError("role")}
          hint={t.staff.invite.technicianHint}
        >
          <Select defaultValue={values.role ?? "dispatcher"}>
            {staffRoles.map((role) => (
              <option key={role} value={role}>
                {t.roles[role]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {message ? (
        <p
          role={state.status === "error" ? "alert" : "status"}
          className={
            state.status === "error" ? "text-body-sm text-danger" : "text-body-sm text-success"
          }
        >
          {message}
        </p>
      ) : null}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? t.staff.invite.submitting : t.staff.invite.submit}
        </Button>
      </div>
    </form>
  );
}
