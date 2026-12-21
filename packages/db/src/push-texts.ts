// The push messages' texts for the Edge Function push-send (decided 2026-12-17). UI text lives
// in the app's locales (CLAUDE.md); this copies their `push` section to
// supabase/functions/push-send/texts.json, which the function bundles. A test fails when the
// copy is stale: run `pnpm push:texts` after changing the texts.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const languages = ["bs", "de", "en"] as const;
const root = new URL("../../../", import.meta.url);
export const textsFile = fileURLToPath(new URL("supabase/functions/push-send/texts.json", root));

export function pushTexts(): Record<string, unknown> {
  const texts: Record<string, unknown> = {};
  for (const language of languages) {
    const locale = JSON.parse(
      readFileSync(fileURLToPath(new URL(`apps/mobile/locales/${language}.json`, root)), "utf8"),
    ) as { push?: unknown };
    if (!locale.push) throw new Error(`apps/mobile/locales/${language}.json has no push texts`);
    texts[language] = locale.push;
  }
  return texts;
}

export function pushTextsJson(): string {
  return `${JSON.stringify(pushTexts(), null, 2)}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(textsFile, pushTextsJson());
  console.log(`wrote ${textsFile}`);
}
