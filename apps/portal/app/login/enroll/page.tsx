import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/layout/auth-card";
import { SignOutButton } from "@/components/layout/sign-out-button";
import { paths, secondFactorStep } from "@/lib/auth/access";
import { requireSecondFactorPage } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/server";
import { EnrollFlow } from "./enroll-flow";

const t = getMessages();

export const metadata: Metadata = { title: `${t.auth.secondFactor.enroll.title} · ${t.app.name}` };

export default async function EnrollPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  await requireSecondFactorPage();
  const { next } = await searchParams;

  // A user who already has an authenticator enters a code instead (adding a second one
  // needs aal2 in Supabase).
  const supabase = await createClient();
  const { data } = await supabase.auth.mfa.listFactors();
  if (secondFactorStep(data?.totp.length ?? 0) === "verify") {
    redirect(next ? `${paths.verify}?next=${encodeURIComponent(next)}` : paths.verify);
  }

  return (
    <AuthCard
      title={t.auth.secondFactor.enroll.title}
      footer={<SignOutButton label={t.auth.secondFactor.otherAccount} variant="link" />}
    >
      <EnrollFlow next={next} />
    </AuthCard>
  );
}
