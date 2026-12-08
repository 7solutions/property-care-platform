import "server-only";
import { photoBucket } from "@pcp/shared";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The single exception to "the report API uses the caller's token" (decided 2026-12-07,
 * docs/decisions.md): Storage has no policies for logged-in users, so these four Storage calls
 * use the service role. Callers use them only after the caller's own token has passed the
 * database checks (RLS and the report functions), and only for paths the server built from ids
 * it read with that token. Nothing else of the service-role client leaves this module: no
 * table, RPC or auth access.
 */
export type ReportStorage = {
  /** A signed URL the device uploads one photo to (overwrites an unconfirmed attempt). */
  createSignedUploadUrl(path: string): Promise<{ signedUrl: string } | null>;
  /** Size and content type of an uploaded object, or null when it is missing. */
  info(path: string): Promise<{ size: number; contentType: string } | null>;
  /** Removes a rejected upload. */
  remove(path: string): Promise<void>;
  /** Signed view links for photo rows already read through RLS. */
  viewUrls(paths: string[], seconds: number): Promise<Map<string, string>>;
};

export function reportStorage(): ReportStorage {
  const bucket = () => createAdminClient().storage.from(photoBucket);
  return {
    async createSignedUploadUrl(path) {
      const { data, error } = await bucket().createSignedUploadUrl(path, { upsert: true });
      if (error || !data) {
        console.error("Signed upload failed", error?.message);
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
      if (error) console.error("Photo object remove failed", error.message);
    },
    async viewUrls(paths, seconds) {
      if (paths.length === 0) return new Map();
      const { data, error } = await bucket().createSignedUrls(paths, seconds);
      if (error) console.error("Photo links failed", error.message);
      return new Map(
        (data ?? []).flatMap((entry) =>
          entry.path && entry.signedUrl ? [[entry.path, entry.signedUrl] as const] : [],
        ),
      );
    },
  };
}
