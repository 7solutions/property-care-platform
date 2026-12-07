import type { Metadata } from "next";
import { AuthCard } from "@/components/layout/auth-card";
import { getMessages } from "@/lib/i18n";
import { LoginForm } from "./login-form";

const t = getMessages();

export const metadata: Metadata = { title: `${t.auth.login.title} · ${t.app.name}` };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  return (
    <AuthCard title={t.auth.login.title} subtitle={t.auth.login.subtitle}>
      <LoginForm next={next} />
    </AuthCard>
  );
}
