/**
 * Creates or updates the Supabase Storage buckets the platform needs.
 *
 *   pnpm storage:setup
 *
 * Reads the root .env.local and talks to the Storage admin API with the service role key
 * (no migration writes to the storage schema). Safe to run again: an existing bucket is
 * brought back to these settings. Never runs with APP_ENV=production.
 *
 * Buckets are private and have no storage policies for logged-in users: the portal creates
 * signed upload and view URLs on the server after checking access through RLS.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  evidenceBucket,
  evidenceContentTypes,
  evidenceMaxBytes,
  photoBucket,
  photoBucketContentTypes,
  photoMaxBytes,
} from "@pcp/shared";
import { createClient } from "@supabase/supabase-js";

const envFile = resolve(process.cwd(), "../../.env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Add it to .env.local (see .env.example).`);
  return value;
}

const buckets = [
  {
    id: photoBucket,
    options: {
      public: false,
      fileSizeLimit: photoMaxBytes,
      allowedMimeTypes: [...photoBucketContentTypes],
    },
  },
  // Evidence of written quote approvals (decided 2026-12-09): screenshots and PDFs.
  {
    id: evidenceBucket,
    options: {
      public: false,
      fileSizeLimit: evidenceMaxBytes,
      allowedMimeTypes: [...evidenceContentTypes],
    },
  },
];

async function main() {
  if (process.env.APP_ENV === "production") {
    throw new Error("Refusing to set up storage with APP_ENV=production.");
  }
  const supabase = createClient(
    required("NEXT_PUBLIC_SUPABASE_URL"),
    required("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  for (const { id, options } of buckets) {
    const { data: existing } = await supabase.storage.getBucket(id);
    if (existing) {
      const { error } = await supabase.storage.updateBucket(id, options);
      if (error) throw error;
      console.log(`bucket ${id} exists, settings updated`);
    } else {
      const { error } = await supabase.storage.createBucket(id, options);
      if (error) throw error;
      console.log(`created bucket ${id}`);
    }
    const { data: check, error } = await supabase.storage.getBucket(id);
    if (error) throw error;
    if (check.public) throw new Error(`bucket ${id} is public`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
