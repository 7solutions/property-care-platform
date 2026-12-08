import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { photoBucket } from "@pcp/shared";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The single exception to "the report API uses the caller's token" (decided 2026-12-07,
 * docs/decisions.md): Storage has no policies for logged-in users, so these four Storage calls
 * use the service role. Callers use them only after the caller's own token has passed the
 * database checks (RLS and the report functions), and only for paths the server built from ids
 * it read with that token; view links are signed only for paths that token reads again. Nothing else of the service-role client leaves this module: no
 * table, RPC or auth access.
 */
export type ReportStorage = {
  /** A signed URL the device uploads one photo to (overwrites an unconfirmed attempt). */
  createSignedUploadUrl(path: string): Promise<{ signedUrl: string } | null>;
  /** Size and content type of an uploaded object, or null when it is missing. */
  info(path: string): Promise<{ size: number; contentType: string } | null>;
  /** Removes a rejected upload. */
  remove(path: string): Promise<void>;
  /**
   * Signed view links, at most one hour, only for the paths the caller's own client returns from
   * `photo` (RLS decides); any other path is left out.
   */
  viewUrls(
    supabase: Pick<SupabaseClient, "from">,
    paths: string[],
    seconds: number,
  ): Promise<Map<string, string>>;
};

/** Longest lifetime of a signed photo view link, in seconds (decided 2026-12-08). */
export const maxPhotoViewSeconds = 3600;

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
    async viewUrls(supabase, paths, seconds) {
      if (!Number.isInteger(seconds) || seconds <= 0 || seconds > maxPhotoViewSeconds) {
        throw new RangeError(`A photo view link lasts 1 to ${maxPhotoViewSeconds} seconds`);
      }
      const wanted = [...new Set(paths)];
      if (wanted.length === 0) return new Map();
      // Sign only what the caller's own token can read: the photo rows RLS returns.
      const visible = await supabase
        .from("photo")
        .select("storage_path")
        .in("storage_path", wanted);
      if (visible.error) {
        console.error("Photo link check failed", visible.error.message);
        return new Map();
      }
      const allowed = new Set(
        ((visible.data ?? []) as { storage_path: string }[]).map((row) => row.storage_path),
      );
      const signable = wanted.filter((path) => allowed.has(path));
      if (signable.length === 0) return new Map();
      const { data, error } = await bucket().createSignedUrls(signable, seconds);
      if (error) console.error("Photo links failed", error.message);
      return new Map(
        (data ?? []).flatMap((entry) =>
          entry.path && entry.signedUrl ? [[entry.path, entry.signedUrl] as const] : [],
        ),
      );
    },
  };
}
