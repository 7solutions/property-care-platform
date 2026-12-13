import { answerResults, findingUrgencies, meterWarnings } from "@pcp/shared";
import { z } from "zod";

/**
 * The part of GET /api/v1/work-orders/{id}/report the app uses: a visit already in progress on
 * the server becomes the local draft (FA-24 after a reinstall or on another phone).
 */
export const fieldReportSchema = z.object({
  workOrder: z.object({ status: z.string(), startedAt: z.string().nullable() }),
  answers: z.array(
    z.object({
      id: z.string(),
      itemId: z.string(),
      roomId: z.string().nullable(),
      result: z.enum(answerResults),
      note: z.string().nullable(),
      urgency: z.enum(findingUrgencies).nullable(),
      resolvedOnSite: z.boolean(),
    }),
  ),
  readings: z.array(
    z.object({
      id: z.string(),
      meterId: z.string(),
      value: z.number(),
      photoId: z.string().nullable(),
      readAt: z.string(),
      warning: z.enum(meterWarnings).nullable(),
    }),
  ),
  photos: z.array(
    z.object({
      id: z.string(),
      roomId: z.string().nullable(),
      answerId: z.string().nullable(),
      takenAt: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});
export type FieldReport = z.infer<typeof fieldReportSchema>;
