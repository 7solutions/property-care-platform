import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/layout/auth-card";
import { SignOutButton } from "@/components/layout/sign-out-button";
import { paths, secondFactorStep } from "@/lib/auth/access";
import { requireSecondFactorPage } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/server";
import { CodeForm } from "../code-form";
import { verifySecondFactor } from "../second-factor-actions";

const t = getMessages();

export const metadata: Metadata = { title: `${t.auth.secondFactor.verify.title} · ${t.app.name}` };

export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  await requireSecondFactorPage();
  const { next } = await searchParams;

  const supabase = await createClient();
  const { data } = await supabase.auth.mfa.listFactors();
  if (secondFactorStep(data?.totp.length ?? 0) === "enroll") {
    redirect(next ? `${paths.enroll}?next=${encodeURIComponent(next)}` : paths.enroll);
  }

  return (
    <AuthCard
      title={t.auth.secondFactor.verify.title}
      subtitle={t.auth.secondFactor.verify.subtitle}
      footer={<SignOutButton label={t.auth.secondFactor.otherAccount} variant="link" />}
    >
      <CodeForm
        action={verifySecondFactor}
        next={next}
        submitLabel={t.auth.secondFactor.verify.submit}
        submittingLabel={t.auth.secondFactor.verify.submitting}
      />
    </AuthCard>
  );
}
