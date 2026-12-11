"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { paths, portalAccess } from "@/lib/auth/access";
import { secondFactorErrorKey, type SecondFactorErrorKey } from "@/lib/auth/errors";
import { safeRedirectPath } from "@/lib/auth/redirect";
import { getSession } from "@/lib/auth/session";
import { authenticatorUri, parseTotpCode } from "@/lib/auth/totp";
import { getMessages } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/server";

export type CodeErrorKey = SecondFactorErrorKey | "invalidFormat";
export type CodeState = { error: CodeErrorKey | null };

export type EnrollmentState =
  | { status: "idle" }
  | { status: "ready"; factorId: string; qrCode: string; secret: string; uri: string | null }
  | { status: "error"; error: SecondFactorErrorKey };

/** Server actions run outside the pages, so they check the session again. */
async function requireSecondFactorStep() {
  const access = portalAccess(await getSession());
  if (access === "login") redirect(paths.login);
  if (access !== "secondFactor") redirect(paths.home);
  return createClient();
}

/** Every login: verify a code against the user's verified TOTP factor (aal1 → aal2). */
export async function verifySecondFactor(
  _previous: CodeState,
  formData: FormData,
): Promise<CodeState> {
  const code = parseTotpCode(formData.get("code"));
  if (!code) return { error: "invalidFormat" };

  const supabase = await requireSecondFactorStep();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return { error: secondFactorErrorKey(error) };
  const factor = data.totp[0];
  if (!factor) redirect(paths.enroll);

  const verified = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  if (verified.error) return { error: secondFactorErrorKey(verified.error) };
  redirect(safeRedirectPath(formData.get("next")));
}

/**
 * First login: create a TOTP factor and return its QR code. An unfinished earlier attempt
 * (unverified factor) is removed first, so the user always scans the current code.
 */
export async function startEnrollment(): Promise<EnrollmentState> {
  const supabase = await requireSecondFactorStep();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return { status: "error", error: secondFactorErrorKey(error) };
  if (data.totp.length > 0) redirect(paths.verify);

  for (const factor of data.all) {
    if (factor.status !== "unverified") continue;
    const removed = await supabase.auth.mfa.unenroll({ factorId: factor.id });
    if (removed.error) return { status: "error", error: secondFactorErrorKey(removed.error) };
  }

  const t = getMessages();
  const enrolled = await supabase.auth.mfa.enroll({
    factorType: "totp",
    issuer: t.app.name,
    friendlyName: t.auth.secondFactor.factorName,
  });
  if (enrolled.error) return { status: "error", error: secondFactorErrorKey(enrolled.error) };
  return {
    status: "ready",
    factorId: enrolled.data.id,
    qrCode: enrolled.data.totp.qr_code,
    secret: enrolled.data.totp.secret,
    uri: authenticatorUri(enrolled.data.totp.uri),
  };
}

/** First login: the first correct code verifies the new factor and upgrades the session. */
export async function confirmEnrollment(
  _previous: CodeState,
  formData: FormData,
): Promise<CodeState> {
  const code = parseTotpCode(formData.get("code"));
  if (!code) return { error: "invalidFormat" };
  const factorId = z.string().uuid().safeParse(formData.get("factorId"));
  if (!factorId.success) return { error: "unavailable" };

  const supabase = await requireSecondFactorStep();
  // Supabase only accepts the signed-in user's own factor.
  const verified = await supabase.auth.mfa.challengeAndVerify({ factorId: factorId.data, code });
  if (verified.error) return { error: secondFactorErrorKey(verified.error) };
  redirect(safeRedirectPath(formData.get("next")));
}
