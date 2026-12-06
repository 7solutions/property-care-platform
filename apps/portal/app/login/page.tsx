import type { Metadata } from "next";
import { Logo } from "@/components/brand/logo";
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
    <main className="flex min-h-screen items-center justify-center bg-surface p-5">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Logo />
        <section className="flex flex-col gap-5 rounded-lg bg-surface-raised p-5">
          <header className="flex flex-col gap-1">
            <h1 className="text-heading-lg text-ink">{t.auth.login.title}</h1>
            <p className="text-body text-ink-muted">{t.auth.login.subtitle}</p>
          </header>
          <LoginForm next={next} />
        </section>
      </div>
    </main>
  );
}
