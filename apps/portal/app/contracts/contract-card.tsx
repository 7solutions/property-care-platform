import Link from "next/link";
import { formatMoney } from "@pcp/shared";
import { Card } from "@/components/layout/card";
import { StatusPill } from "@/components/layout/status-pill";
import { buttonVariants } from "@/components/ui/button";
import type { ContractListRow } from "@/lib/contracts/data";
import { contractStatusTone } from "@/lib/contracts/display";
import { formatDate } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";

const t = getMessages();
const c = t.contracts;

function period(row: ContractListRow) {
  return row.end_date
    ? format(c.period, { start: formatDate(row.start_date), end: formatDate(row.end_date) })
    : format(c.fromDate, { date: formatDate(row.start_date) });
}

function ContractLine({ row, showProperty }: { row: ContractListRow; showProperty: boolean }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="flex min-w-0 flex-col">
        <Link href={`/contracts/${row.id}`} className="text-label text-ink hover:text-brand">
          {showProperty ? (row.property?.name ?? "–") : row.package_name}
        </Link>
        <span className="text-body-sm text-ink-muted">
          {showProperty ? `${row.package_name} · ` : ""}
          {formatMoney(row.price_cents, row.currency)} · {period(row)}
        </span>
      </div>
      <StatusPill tone={contractStatusTone[row.effectiveStatus]}>
        {c.status[row.effectiveStatus]}
      </StatusPill>
    </li>
  );
}

/**
 * The property page's contract card: the active contract (and a draft) first, then earlier
 * and upcoming ones; a new draft can be started when there is none.
 */
export function PropertyContractCard({
  propertyId,
  contracts,
  canCreate,
}: {
  propertyId: string;
  contracts: ContractListRow[];
  canCreate: boolean;
}) {
  const current = contracts.filter(
    (row) => row.effectiveStatus === "active" || row.effectiveStatus === "draft",
  );
  const others = contracts.filter((row) => !current.includes(row));
  const hasDraft = contracts.some((row) => row.effectiveStatus === "draft");
  return (
    <Card
      title={c.card.title}
      action={
        canCreate && !hasDraft ? (
          <Link
            href={`/contracts/new?property=${propertyId}`}
            className={buttonVariants({ variant: "secondary" })}
          >
            {c.card.create}
          </Link>
        ) : null
      }
    >
      {current.length > 0 ? (
        <ul className="flex flex-col divide-y divide-line">
          {current.map((row) => (
            <ContractLine key={row.id} row={row} showProperty={false} />
          ))}
        </ul>
      ) : (
        <p className="text-body text-ink-muted">{c.card.none}</p>
      )}
      {others.length > 0 ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-caption text-ink-muted">{c.card.earlier}</h3>
          <ul className="flex flex-col divide-y divide-line">
            {others.map((row) => (
              <ContractLine key={row.id} row={row} showProperty={false} />
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}

/** The customer page's contracts: one line per contract with its property. */
export function CustomerContractsCard({ contracts }: { contracts: ContractListRow[] }) {
  return (
    <Card title={c.customerCard.title}>
      {contracts.length > 0 ? (
        <ul className="flex flex-col divide-y divide-line">
          {contracts.map((row) => (
            <ContractLine key={row.id} row={row} showProperty />
          ))}
        </ul>
      ) : (
        <p className="text-body text-ink-muted">{c.customerCard.empty}</p>
      )}
    </Card>
  );
}
