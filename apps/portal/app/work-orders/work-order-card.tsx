import Link from "next/link";
import { Card } from "@/components/layout/card";
import { StatusPill } from "@/components/layout/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { getMessages } from "@/lib/i18n";
import type { WorkOrderListRow } from "@/lib/work-orders/data";
import { formatWindow, workOrderStatusTone } from "@/lib/work-orders/display";

const t = getMessages();
const w = t.workOrders;

/** The property page's work order card: open orders by time, and a new one. */
export function PropertyWorkOrderCard({
  propertyId,
  orders,
  canCreate,
}: {
  propertyId: string;
  orders: WorkOrderListRow[];
  canCreate: boolean;
}) {
  return (
    <Card
      title={w.card.title}
      action={
        canCreate ? (
          <Link
            href={`/work-orders/new?property=${propertyId}`}
            className={buttonVariants({ variant: "secondary" })}
          >
            {w.card.create}
          </Link>
        ) : null
      }
    >
      {orders.length > 0 ? (
        <ul className="flex flex-col divide-y divide-line">
          {orders.map((order) => (
            <li key={order.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-col">
                <Link
                  href={`/work-orders/${order.id}`}
                  className="text-label text-ink hover:text-brand"
                >
                  {w.type[order.type]}
                </Link>
                <span className="text-body-sm text-ink-muted">
                  {formatWindow(order.window_from, order.window_to) ?? w.notPlanned}
                  {order.technician ? ` · ${order.technician.full_name}` : ""}
                </span>
              </div>
              <StatusPill tone={workOrderStatusTone[order.status]}>
                {w.status[order.status]}
              </StatusPill>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-body text-ink-muted">{w.card.none}</p>
      )}
    </Card>
  );
}
