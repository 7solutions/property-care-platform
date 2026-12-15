import type { Messages } from "../i18n";
import type { CommandError } from "./store";

/**
 * Why the server refused a command, in the technician's language: from the error's reason
 * code (@pcp/shared rejectionReasons). The server's own message is English and for the log;
 * an unknown or missing reason gets the general text.
 */
export function rejectionText(error: CommandError | null, messages: Messages): string {
  const texts = messages.visit.rejection;
  if (error?.kind === "file") return texts.file;
  const reason = error?.reason;
  if (reason && Object.hasOwn(texts, reason)) return texts[reason as keyof typeof texts];
  return texts.general;
}
