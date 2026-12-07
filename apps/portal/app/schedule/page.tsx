import type { Metadata } from "next";
import Link from "next/link";
import { PROPERTY_TIME_ZONE, addDays, nextMonthStart, todayIn, weekDays } from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { buttonVariants } from "@/components/ui/button";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { format, getMessages, plural } from "@/lib/i18n";
import { buildSchedule } from "@/lib/schedule/grid";
import { dayLabel, monthLabel, weekRangeLabel } from "@/lib/schedule/labels";
import { parseScheduleQuery, scheduleHref } from "@/lib/schedule/query";
import { listScheduleOrders, listTechnicians } from "@/lib/work-orders/data";
import { GenerateVisitsButton, ScheduleBoard, ViewSwitch } from "./schedule-board";

const t = getMessages();
const s = t.schedule;

export const metadata: Metadata = { title: `${s.title} · ${t.app.name}` };

/**
 * The schedule (AP-41, schedule mockup): a week per technician with drag and drop, and the
 * unassigned drafts beside it. Day view and map come later (AP-42).
 */
export default async function SchedulePage(props: PageProps<"/schedule">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;
  if (!canAct(session, "workOrder.view")) {
    return <NoAccess session={session} body={t.workOrders.errors.notAllowed} />;
  }

  const today = todayIn(PROPERTY_TIME_ZONE);
  const { weekStart } = parseScheduleQuery(await props.searchParams, today);
  const days = weekDays(weekStart);
  const [orders, technicians] = await Promise.all([
    listScheduleOrders(weekStart),
    listTechnicians(),
  ]);
  const schedule = buildSchedule({
    orders: orders ?? [],
    technicians,
    days,
    timeZone: PROPERTY_TIME_ZONE,
  });
  const canManage = canAct(session, "workOrder.manage");
  const nextMonth = nextMonthStart(today);

  const subtitle = [
    format(s.week, { range: weekRangeLabel(weekStart, t) }),
    plural(s.orders, schedule.weekCount),
    plural(s.unassignedCount, schedule.unassigned.length),
  ].join(" · ");

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={s.title}
          detail={subtitle}
          actions={
            <>
              <div className="flex items-center gap-2">
                <Link
                  href={scheduleHref(addDays(weekStart, -7))}
                  className={buttonVariants({ variant: "secondary", size: "icon" })}
                  aria-label={s.previousWeek}
                  title={s.previousWeek}
                >
                  <span aria-hidden="true">‹</span>
                </Link>
                <Link
                  href={scheduleHref(addDays(weekStart, 7))}
                  className={buttonVariants({ variant: "secondary", size: "icon" })}
                  aria-label={s.nextWeek}
                  title={s.nextWeek}
                >
                  <span aria-hidden="true">›</span>
                </Link>
              </div>
              <ViewSwitch />
              {canManage ? <GenerateVisitsButton month={monthLabel(nextMonth, t)} /> : null}
            </>
          }
        />

        {orders === null ? (
          <p role="alert" className="rounded-lg bg-danger-soft p-4 text-body-sm text-danger-ink">
            {t.workOrders.errors.unavailable}
          </p>
        ) : (
          <ScheduleBoard
            days={days.map((day) => ({
              date: day,
              label: dayLabel(day, t),
              isToday: day === today,
              isWeekend: days.indexOf(day) >= 5,
            }))}
            rows={schedule.rows}
            unassigned={schedule.unassigned}
            technicians={technicians}
            canManage={canManage}
          />
        )}
      </main>
    </AppShell>
  );
}
