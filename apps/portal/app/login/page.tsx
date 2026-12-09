import type { Metadata } from "next";
import { AuthCard } from "@/components/layout/auth-card";
import { getMessages } from "@/lib/i18n";
import { LoginForm } from "./login-form";

const t = getMessages();

export const metadata: Metadata = { title: `${t.auth.login.title} · ${t.app.name}` };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; invite?: string; link?: string }>;
}) {
  const { next, invite, link } = await searchParams;
  const invalid =
    invite === "invalid"
      ? t.auth.invite.invalid
      : link === "invalid"
        ? t.auth.invite.linkInvalid
        : null;
  return (
    <AuthCard title={t.auth.login.title} subtitle={t.auth.login.subtitle}>
      {invalid ? (
        <p role="alert" className="rounded-lg bg-danger-soft p-3 text-body-sm text-danger-ink">
          {invalid}
        </p>
      ) : null}
      <LoginForm next={next} />
    </AuthCard>
  );
}
