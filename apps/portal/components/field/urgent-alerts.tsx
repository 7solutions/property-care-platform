"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { format, getMessages, plural } from "@/lib/i18n";
import type { OpenAlert } from "@/lib/field/office";
import { acknowledgeFieldAlert } from "./actions";

const s = getMessages().fieldAlerts;

/** How often the portal asks for new urgent findings until notifications exist (FA-32). */
export const alertPollMs = 30_000;

/** The id of the dashboard section the banner links to. */
export const alertsAnchor = "hitni-nalazi";

type State = { alerts: OpenAlert[]; failed: boolean };

/**
 * Open urgent findings, read from GET /api/v1/field-alerts every 30 s and whenever the tab
 * becomes visible again. A failed read keeps the last list and says so.
 */
function useOpenAlerts(enabled: boolean) {
  const [state, setState] = useState<State>({ alerts: [], failed: false });
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/field-alerts", { cache: "no-store" });
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as { alerts: OpenAlert[] };
      setState({ alerts: body.alerts, failed: false });
    } catch {
      setState((previous) => ({ ...previous, failed: true }));
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    // The first read right after mount, from a timer like the later ones.
    const first = setTimeout(() => void load(), 0);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, alertPollMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, load]);
  return {
    ...state,
    reload: load,
    remove: (id: string) =>
      setState((previous) => ({ ...previous, alerts: previous.alerts.filter((a) => a.id !== id) })),
  };
}

/** On every page but the dashboard (which lists them): how many urgent findings are open. */
export function UrgentAlertsBanner() {
  const onDashboard = usePathname() === "/";
  const { alerts } = useOpenAlerts(!onDashboard);
  if (onDashboard || alerts.length === 0) return null;
  return (
    <div role="alert" className="border-b border-danger bg-danger-soft px-8 py-3 text-body-sm">
      <Link
        href={`/#${alertsAnchor}`}
        className="text-danger-ink underline-offset-4 hover:underline"
      >
        {plural(s.bannerCount, alerts.length)}
      </Link>
    </div>
  );
}

/** The dashboard's "Hitni nalazi": each open urgent finding with "Preuzeto". */
export function UrgentAlertsList() {
  const { alerts, failed, reload, remove } = useOpenAlerts(true);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const acknowledge = (id: string) =>
    startTransition(async () => {
      setError(null);
      const result = await acknowledgeFieldAlert(id);
      if (result.ok) remove(id);
      else setError(s.errors[result.error]);
      await reload();
    });

  return (
    <section
      id={alertsAnchor}
      aria-labelledby={`${alertsAnchor}-title`}
      className="flex flex-col gap-3 rounded-lg bg-surface-raised p-5"
    >
      <h2 id={`${alertsAnchor}-title`} className="text-heading-sm text-ink">
        {s.title}
      </h2>
      {failed ? (
        <p role="status" className="text-body-sm text-warning">
          {s.errors.load}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      {alerts.length === 0 ? (
        <p className="text-body text-ink-muted">{s.empty}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {alerts.map((alert) => (
            <li
              key={alert.id}
              className="flex flex-col gap-2 rounded-md border border-danger bg-danger-soft p-4 md:flex-row md:items-start md:justify-between"
            >
              <div className="flex min-w-0 flex-col gap-1 text-body-sm text-danger-ink">
                <Link
                  href={`/work-orders/${alert.workOrderId}`}
                  className="text-label underline-offset-4 hover:underline"
                >
                  {alert.propertyName}, {alert.city}
                </Link>
                <span>
                  {[alert.itemLabel ?? s.unknownItem, alert.roomName].filter(Boolean).join(" · ")}
                </span>
                {alert.note ? <span>{alert.note}</span> : null}
                <span>
                  {format(s.raised, {
                    at: formatDateTime(alert.raisedAt),
                    technician: alert.technicianName ?? s.unknownTechnician,
                  })}
                </span>
                <span>
                  {alert.calledOfficeAt
                    ? format(s.called, { at: formatDateTime(alert.calledOfficeAt) })
                    : s.notCalled}
                </span>
              </div>
              <Button variant="secondary" disabled={pending} onClick={() => acknowledge(alert.id)}>
                {s.acknowledge}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
