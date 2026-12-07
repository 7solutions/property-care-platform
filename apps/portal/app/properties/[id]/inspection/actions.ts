"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  addendumInputSchema,
  fieldErrors,
  inspectionInputSchema,
  photoBucket,
  photoContentTypes,
  photoMaxBytes,
  roomInspectionInputSchema,
  type FieldErrorKey,
} from "@pcp/shared";
import { canAct, type Session } from "@/lib/auth/access";
import { getSession } from "@/lib/auth/session";
import { formValues } from "@/lib/forms";
import { inspectionColumnsFrom } from "@/lib/properties/data";
import { isPhotoPathOf, photoPath } from "@/lib/properties/photos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// The initial inspection (AP-21): office staff fill in a draft, then complete it; from then on
// the database refuses every change (migration 0009) and corrections are admin addenda.

export type InspectionErrorKey =
  "notAllowed" | "notFound" | "locked" | "missingDate" | "uploadFailed" | "unavailable";

export type InspectionActionState =
  | { status: "idle" }
  | { status: "done"; at: number }
  | {
      status: "error";
      error?: InspectionErrorKey;
      fields?: Record<string, FieldErrorKey>;
      values?: Record<string, string>;
    };

const uuid = z.uuid();

function unavailable(context: string, message: string) {
  console.error(context, message);
  return "unavailable" as const;
}

function revalidateInspection(propertyId: string) {
  revalidatePath(`/properties/${propertyId}`);
  revalidatePath(`/properties/${propertyId}/inspection`);
}

type Draft = { session: Session & { tenantId: string }; propertyId: string; inspectionId: string };

/**
 * The permission, then the inspection through RLS: it must belong to the property and still be
 * a draft. Returns the reason otherwise.
 */
async function draftFor(
  action: "inspection.edit" | "inspection.complete",
  propertyIdValue: unknown,
  inspectionIdValue: unknown,
): Promise<Draft | InspectionErrorKey> {
  const propertyId = uuid.safeParse(propertyIdValue);
  const inspectionId = uuid.safeParse(inspectionIdValue);
  const session = await getSession();
  if (
    !canAct(session, action) ||
    !session.tenantId ||
    !propertyId.success ||
    !inspectionId.success
  ) {
    return "notAllowed";
  }
  const supabase = await createClient();
  const { data } = await supabase
    .from("inspection")
    .select("id, status")
    .eq("id", inspectionId.data)
    .eq("property_id", propertyId.data)
    .is("deleted_at", null)
    .maybeSingle<{ id: string; status: string }>();
  if (!data) return "notFound";
  if (data.status !== "draft") return "locked";
  return {
    session: session as Session & { tenantId: string },
    propertyId: propertyId.data,
    inspectionId: inspectionId.data,
  };
}

/** Starts the draft of the initial inspection (one per property) and opens it. */
export async function startInspection(
  _previous: InspectionActionState,
  formData: FormData,
): Promise<InspectionActionState> {
  const propertyId = uuid.safeParse(formData.get("propertyId"));
  const session = await getSession();
  if (!canAct(session, "inspection.edit") || !session.tenantId || !propertyId.success) {
    return { status: "error", error: "notAllowed" };
  }
  const supabase = await createClient();
  const { data: property } = await supabase
    .from("property")
    .select("id")
    .eq("id", propertyId.data)
    .is("deleted_at", null)
    .maybeSingle();
  if (!property) return { status: "error", error: "notFound" };
  const { error } = await supabase
    .from("inspection")
    .insert({ tenant_id: session.tenantId, property_id: propertyId.data });
  // 23505: it was started a moment ago (another tab or colleague); just open it.
  if (error && error.code !== "23505") {
    return { status: "error", error: unavailable("Inspection start failed", error.message) };
  }
  revalidateInspection(propertyId.data);
  redirect(`/properties/${propertyId.data}/inspection`);
}

/** Saves the general part: date, installations, meters, risks, notes. */
export async function saveInspection(
  _previous: InspectionActionState,
  formData: FormData,
): Promise<InspectionActionState> {
  const values = formValues(formData);
  const draft = await draftFor("inspection.edit", values.propertyId, values.inspectionId);
  if (typeof draft === "string") return { status: "error", error: draft, values };
  const parsed = inspectionInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inspection")
    .update(inspectionColumnsFrom(parsed.data))
    .eq("id", draft.inspectionId)
    .eq("status", "draft")
    .select("id");
  if (error) {
    return { status: "error", error: unavailable("Inspection save failed", error.message), values };
  }
  if (!data || data.length === 0) return { status: "error", error: "locked", values };
  revalidateInspection(draft.propertyId);
  return { status: "done", at: Date.now() };
}

/** Condition and note of one room in the draft. */
export async function saveRoomEntry(
  _previous: InspectionActionState,
  formData: FormData,
): Promise<InspectionActionState> {
  const values = formValues(formData);
  const draft = await draftFor("inspection.edit", values.propertyId, values.inspectionId);
  if (typeof draft === "string") return { status: "error", error: draft, values };
  const roomId = uuid.safeParse(values.roomId);
  if (!roomId.success) return { status: "error", error: "notAllowed", values };
  const parsed = roomInspectionInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { error } = await supabase.from("inspection_room").upsert(
    {
      tenant_id: draft.session.tenantId,
      property_id: draft.propertyId,
      inspection_id: draft.inspectionId,
      room_id: roomId.data,
      condition: parsed.data.condition,
      note: parsed.data.note,
    },
    { onConflict: "inspection_id,room_id" },
  );
  if (error) {
    return { status: "error", error: unavailable("Room entry save failed", error.message), values };
  }
  revalidateInspection(draft.propertyId);
  return { status: "done", at: Date.now() };
}

/**
 * Completes the inspection. The database records when and by whom, copies the rooms in and
 * locks it for good; it needs the inspection date.
 */
export async function completeInspection(
  _previous: InspectionActionState,
  formData: FormData,
): Promise<InspectionActionState> {
  const draft = await draftFor(
    "inspection.complete",
    formData.get("propertyId"),
    formData.get("inspectionId"),
  );
  if (typeof draft === "string") return { status: "error", error: draft };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inspection")
    .update({ status: "completed" })
    .eq("id", draft.inspectionId)
    .eq("status", "draft")
    .select("id");
  if (error) {
    if (error.code === "23514") return { status: "error", error: "missingDate" };
    return { status: "error", error: unavailable("Inspection complete failed", error.message) };
  }
  if (!data || data.length === 0) return { status: "error", error: "locked" };
  revalidateInspection(draft.propertyId);
  return { status: "done", at: Date.now() };
}

export type PhotoUploadTicket =
  | { status: "ready"; photoId: string; signedUrl: string }
  | { status: "error"; error: InspectionErrorKey };

const photoTarget = z.object({
  propertyId: z.uuid(),
  inspectionId: z.uuid(),
  roomId: z.uuid().nullable(),
});

/** The room must be an active room of the property (RLS read). */
async function roomBelongs(propertyId: string, roomId: string | null): Promise<boolean> {
  if (roomId === null) return true;
  const supabase = await createClient();
  const { data } = await supabase
    .from("room")
    .select("id")
    .eq("id", roomId)
    .eq("property_id", propertyId)
    .is("deleted_at", null)
    .maybeSingle();
  return Boolean(data);
}

/**
 * Step 1 of a photo upload: after checking the draft through RLS, a signed upload URL for a
 * path the server chooses. The browser then uploads the resized JPEG straight to storage.
 */
export async function requestPhotoUpload(input: {
  propertyId: string;
  inspectionId: string;
  roomId: string | null;
}): Promise<PhotoUploadTicket> {
  const target = photoTarget.safeParse(input);
  if (!target.success) return { status: "error", error: "notAllowed" };
  const draft = await draftFor("inspection.edit", target.data.propertyId, target.data.inspectionId);
  if (typeof draft === "string") return { status: "error", error: draft };
  if (!(await roomBelongs(draft.propertyId, target.data.roomId))) {
    return { status: "error", error: "notFound" };
  }
  const photoId = crypto.randomUUID();
  const path = photoPath({
    tenantId: draft.session.tenantId,
    propertyId: draft.propertyId,
    inspectionId: draft.inspectionId,
    photoId,
  });
  const { data, error } = await createAdminClient()
    .storage.from(photoBucket)
    .createSignedUploadUrl(path);
  if (error) return { status: "error", error: unavailable("Signed upload failed", error.message) };
  return { status: "ready", photoId, signedUrl: data.signedUrl };
}

const confirmInput = photoTarget.extend({
  photoId: z.uuid(),
  takenAt: z.iso.datetime().nullable(),
});

/**
 * Step 2: the object must exist at the server-built path with an allowed type and size; only
 * then is the photo row written (with the user's session). Otherwise the object is removed.
 */
export async function confirmPhotoUpload(input: {
  propertyId: string;
  inspectionId: string;
  roomId: string | null;
  photoId: string;
  takenAt: string | null;
}): Promise<InspectionActionState> {
  const parsed = confirmInput.safeParse(input);
  if (!parsed.success) return { status: "error", error: "notAllowed" };
  const { roomId, photoId, takenAt } = parsed.data;
  const draft = await draftFor("inspection.edit", parsed.data.propertyId, parsed.data.inspectionId);
  if (typeof draft === "string") return { status: "error", error: draft };
  if (!(await roomBelongs(draft.propertyId, roomId))) return { status: "error", error: "notFound" };

  const path = photoPath({
    tenantId: draft.session.tenantId,
    propertyId: draft.propertyId,
    inspectionId: draft.inspectionId,
    photoId,
  });
  const storage = createAdminClient().storage.from(photoBucket);
  const { data: object, error: infoError } = await storage.info(path);
  if (infoError || !object) return { status: "error", error: "uploadFailed" };
  const size = object.size ?? 0;
  const contentType = object.contentType ?? "";
  if (
    size <= 0 ||
    size > photoMaxBytes ||
    !(photoContentTypes as readonly string[]).includes(contentType)
  ) {
    await storage.remove([path]);
    return { status: "error", error: "uploadFailed" };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("photo").insert({
    id: photoId,
    tenant_id: draft.session.tenantId,
    property_id: draft.propertyId,
    inspection_id: draft.inspectionId,
    room_id: roomId,
    storage_path: path,
    content_type: contentType,
    size_bytes: size,
    taken_at: takenAt,
  });
  if (error) {
    // 23505: this photo was confirmed already (a retry); its object stays.
    if (error.code === "23505") return { status: "done", at: Date.now() };
    await storage.remove([path]);
    return { status: "error", error: unavailable("Photo save failed", error.message) };
  }
  revalidateInspection(draft.propertyId);
  return { status: "done", at: Date.now() };
}

/** Removes a photo from a draft: the row (refused once completed), then the object. */
export async function deletePhoto(
  _previous: InspectionActionState,
  formData: FormData,
): Promise<InspectionActionState> {
  const draft = await draftFor(
    "inspection.edit",
    formData.get("propertyId"),
    formData.get("inspectionId"),
  );
  if (typeof draft === "string") return { status: "error", error: draft };
  const photoId = uuid.safeParse(formData.get("photoId"));
  if (!photoId.success) return { status: "error", error: "notAllowed" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("photo")
    .delete()
    .eq("id", photoId.data)
    .eq("inspection_id", draft.inspectionId)
    .select("storage_path");
  if (error) return { status: "error", error: unavailable("Photo delete failed", error.message) };
  const row = (data ?? [])[0] as { storage_path: string } | undefined;
  if (!row) return { status: "error", error: "notFound" };
  if (
    isPhotoPathOf(row.storage_path, {
      tenantId: draft.session.tenantId,
      propertyId: draft.propertyId,
      inspectionId: draft.inspectionId,
    })
  ) {
    const { error: removeError } = await createAdminClient()
      .storage.from(photoBucket)
      .remove([row.storage_path]);
    if (removeError) console.error("Photo object remove failed", removeError.message);
  }
  revalidateInspection(draft.propertyId);
  return { status: "done", at: Date.now() };
}

/** An admin's correction below a completed inspection; the original stays unchanged. */
export async function addAddendum(
  _previous: InspectionActionState,
  formData: FormData,
): Promise<InspectionActionState> {
  const values = formValues(formData);
  const propertyId = uuid.safeParse(values.propertyId);
  const inspectionId = uuid.safeParse(values.inspectionId);
  const session = await getSession();
  if (
    !canAct(session, "inspection.addendum") ||
    !session.tenantId ||
    !propertyId.success ||
    !inspectionId.success
  ) {
    return { status: "error", error: "notAllowed", values };
  }
  const parsed = addendumInputSchema.safeParse(values);
  if (!parsed.success) return { status: "error", fields: fieldErrors(parsed.error), values };

  const supabase = await createClient();
  const { error } = await supabase.from("inspection_addendum").insert({
    tenant_id: session.tenantId,
    property_id: propertyId.data,
    inspection_id: inspectionId.data,
    text: parsed.data.text,
    author_id: session.userId,
  });
  if (error) {
    return { status: "error", error: unavailable("Addendum add failed", error.message), values };
  }
  revalidateInspection(propertyId.data);
  return { status: "done", at: Date.now() };
}
