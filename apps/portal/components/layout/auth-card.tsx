import type { ReactNode } from "react";
import { Logo } from "@/components/brand/logo";

/** Centered card for the login and two-factor pages. */
export function AuthCard({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface p-5">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Logo />
        <section className="flex flex-col gap-5 rounded-lg bg-surface-raised p-5">
          <header className="flex flex-col gap-1">
            <h1 className="text-heading-lg text-ink">{title}</h1>
            {subtitle ? <p className="text-body text-ink-muted">{subtitle}</p> : null}
          </header>
          {children}
        </section>
        {footer}
      </div>
    </main>
  );
}
