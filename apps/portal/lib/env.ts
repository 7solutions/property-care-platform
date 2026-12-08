import { z } from "zod";

const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
});

/** Supabase settings, read when needed so the app builds without them. */
export function supabaseEnv() {
  const parsed = publicEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
  if (!parsed.success) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set in .env.local",
    );
  }
  return {
    url: parsed.data.NEXT_PUBLIC_SUPABASE_URL,
    anonKey: parsed.data.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  };
}

/**
 * The portal's public address, where invite links land (PORTAL_URL, e.g. http://localhost:3000 in
 * development). Null when unset or not a URL: invites are then not sent, and the admin is told.
 */
export function portalUrl(): string | null {
  const parsed = z.string().url().safeParse(process.env.PORTAL_URL);
  return parsed.success ? parsed.data : null;
}

/** Service role key: server-only (bypasses RLS). Used only for Supabase admin API calls. */
export function serviceRoleKey(): string {
  const parsed = z.string().min(1).safeParse(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!parsed.success) throw new Error("SUPABASE_SERVICE_ROLE_KEY must be set in .env.local");
  return parsed.data;
}
