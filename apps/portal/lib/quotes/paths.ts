import { evidenceExtension, type EvidenceContentType } from "@pcp/shared";
import { z } from "zod";

const uuid = z.uuid();

/**
 * Where evidence of a written decision lives in the approval-evidence bucket:
 * {tenant}/{property}/quotes/{quote}/{evidence}.{ext}. Only the server builds it, from ids it
 * read with the caller's token; the database checks the same shape (add_quote_evidence).
 */
export function quoteEvidencePath(parts: {
  tenantId: string;
  propertyId: string;
  quoteId: string;
  evidenceId: string;
  contentType: EvidenceContentType;
}): string {
  for (const id of [parts.tenantId, parts.propertyId, parts.quoteId, parts.evidenceId]) {
    uuid.parse(id);
  }
  const ext = evidenceExtension[parts.contentType];
  return `${parts.tenantId}/${parts.propertyId}/quotes/${parts.quoteId}/${parts.evidenceId}.${ext}`;
}
