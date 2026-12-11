import type { Metadata } from "next";
import { AuthCard } from "@/components/layout/auth-card";
import { SignOutButton } from "@/components/layout/sign-out-button";
import { requireFieldAppPage } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";

const t = getMessages();

export const metadata: Metadata = { title: `${t.auth.fieldApp.title} · ${t.app.name}` };

/**
 * Technicians land here once their password and two-factor login are set up (decided
 * 2026-12-09). The portal has nothing else for them: the work happens in the field app.
 */
export default async function FieldAppPage() {
  await requireFieldAppPage();
  return (
    <AuthCard
      title={t.auth.fieldApp.title}
      subtitle={t.auth.fieldApp.subtitle}
      footer={<SignOutButton label={t.auth.fieldApp.signOut} variant="link" />}
    >
      <ol className="flex list-decimal flex-col gap-2 pl-5 text-body text-ink-secondary">
        {t.auth.fieldApp.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </AuthCard>
  );
}
