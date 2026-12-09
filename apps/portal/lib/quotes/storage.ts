import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { evidenceBucket } from "@pcp/shared";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Storage for evidence of written decisions (decided 2026-12-09), the same exception as
 * lib/reports/storage.ts: the private approval-evidence bucket has no policies for logged-in
 * users, so these Storage calls use the service role, only after the caller's own token has
 * passed the database checks, and only for paths built from ids read with that token. View links
 * are signed only for paths the caller's token reads again: office staff from approval_evidence,
 * owners and members from owner_approval_evidence (linked evidence of their own properties).
 */
export type EvidenceStorage = {
  createSignedUploadUrl(path: string): Promise<{ signedUrl: string } | null>;
  info(path: string): Promise<{ size: number; contentType: string } | null>;
  remove(path: string): Promise<void>;
  viewUrls(
    supabase: Pick<SupabaseClient, "from">,
    source: "approval_evidence" | "owner_approval_evidence",
    paths: string[],
  ): Promise<Map<string, string>>;
};

/** Lifetime of an evidence view link, in seconds. */
export const evidenceViewSeconds = 600;

export function evidenceStorage(): EvidenceStorage {
  const bucket = () => createAdminClient().storage.from(evidenceBucket);
  return {
    async createSignedUploadUrl(path) {
      const { data, error } = await bucket().createSignedUploadUrl(path, { upsert: true });
      if (error || !data) {
        console.error("Signed evidence upload failed", error?.message);
        return null;
      }
      return { signedUrl: data.signedUrl };
    },
    async info(path) {
      const { data, error } = await bucket().info(path);
      if (error || !data) return null;
      return { size: data.size ?? 0, contentType: data.contentType ?? "" };
    },
    async remove(path) {
      const { error } = await bucket().remove([path]);
      if (error) console.error("Evidence object remove failed", error.message);
    },
    async viewUrls(supabase, source, paths) {
      const wanted = [...new Set(paths)];
      if (wanted.length === 0) return new Map();
      const visible = await supabase.from(source).select("storage_path").in("storage_path", wanted);
      if (visible.error) {
        console.error("Evidence link check failed", visible.error.message);
        return new Map();
      }
      const allowed = new Set(
        ((visible.data ?? []) as { storage_path: string }[]).map((row) => row.storage_path),
      );
      const signable = wanted.filter((path) => allowed.has(path));
      if (signable.length === 0) return new Map();
      const { data, error } = await bucket().createSignedUrls(signable, evidenceViewSeconds);
      if (error) console.error("Evidence links failed", error.message);
      return new Map(
        (data ?? []).flatMap((entry) =>
          entry.path && entry.signedUrl ? [[entry.path, entry.signedUrl] as const] : [],
        ),
      );
    },
  };
}
