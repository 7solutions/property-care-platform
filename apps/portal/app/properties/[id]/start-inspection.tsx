"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { getMessages } from "@/lib/i18n";
import { startInspection, type InspectionActionState } from "./inspection/actions";

const t = getMessages().properties.inspection;

/** Starts the draft and opens the inspection page. */
export function StartInspection({ propertyId }: { propertyId: string }) {
  const [state, formAction, pending] = useActionState<InspectionActionState, FormData>(
    startInspection,
    { status: "idle" },
  );
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="propertyId" value={propertyId} />
      <div>
        <Button type="submit" variant="secondary" disabled={pending}>
          {t.start}
        </Button>
      </div>
      {state.status === "error" ? (
        <p role="alert" className="text-body-sm text-danger">
          {t.errors[state.error ?? "unavailable"]}
        </p>
      ) : null}
    </form>
  );
}
