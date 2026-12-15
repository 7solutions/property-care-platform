"use client";

import { Button } from "@/components/ui/button";
import { getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { saveReportSettings, type ReportSettingsState } from "./actions";

const s = getMessages().reportSettings;

export function ReportSettingsForm({
  autoPublish,
  canManage,
}: {
  autoPublish: boolean;
  canManage: boolean;
}) {
  const [state, formAction, pending] = useGuardedActionState<ReportSettingsState>(
    saveReportSettings,
    {
      status: "idle",
    },
  );
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <label className="flex items-start gap-3 text-body text-ink">
        <input
          type="checkbox"
          name="autoPublishCleanReports"
          defaultChecked={autoPublish}
          disabled={!canManage}
          className="mt-1 accent-brand"
        />
        <span>
          {s.autoPublish}
          <span className="block text-body-sm text-ink-muted">{s.autoPublishHint}</span>
        </span>
      </label>
      {state.status === "error" ? (
        <p role="alert" className="text-body-sm text-danger">
          {s.errors[state.error]}
        </p>
      ) : state.status === "done" ? (
        <p role="status" className="text-body-sm text-success">
          {s.saved}
        </p>
      ) : null}
      {canManage ? (
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? s.saving : s.save}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
