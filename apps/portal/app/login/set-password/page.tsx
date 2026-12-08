import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/layout/auth-card";
import { paths } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";
import { SetPasswordForm } from "./set-password-form";

const t = getMessages();

export const metadata: Metadata = { title: `${t.auth.setPassword.title} · ${t.app.name}` };

/** After the invite link: the new staff member chooses a password. */
export default async function SetPasswordPage() {
  if (!(await getSession())) redirect(paths.login);
  return (
    <AuthCard title={t.auth.setPassword.title} subtitle={t.auth.setPassword.subtitle}>
      <SetPasswordForm />
    </AuthCard>
  );
}
