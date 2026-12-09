import {
  centsToInput,
  formatMoney,
  lineTotalCents,
  maySelectAsApprover,
  needsReapproval,
  quoteReminderState,
  type WorkOrderStatus,
} from "@pcp/shared";
import { Card } from "@/components/layout/card";
import { StatusPill } from "@/components/layout/status-pill";
import type { Session } from "@/lib/auth/access";
import { canAct } from "@/lib/auth/access";
import { formatDate, formatDateTime } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";
import {
  contractTermsFor,
  listApprovers,
  listCatalogOptions,
  listWorkOrderQuotes,
  type Quote,
} from "@/lib/quotes/data";
import { quoteStatusTone, reminderTone } from "@/lib/quotes/display";
import {
  ActualCostForm,
  AddLineForm,
  CreateQuoteButton,
  DraftDetailsForm,
  RecordDecisionControl,
  RemoveLineButton,
  SendQuoteButton,
  WithdrawQuoteControl,
} from "./quote-controls";

const t = getMessages();
const q = t.quotes;

const quantity = (milli: number) =>
  new Intl.NumberFormat("bs", { maximumFractionDigits: 3 }).format(milli / 1000);

/** The latest approved quote: approved and not replaced by another approved quote. */
function latestApproved(quotes: Quote[]): Quote | null {
  const approved = quotes.filter((quote) => quote.status === "approved");
  return (
    approved.find((quote) => !approved.some((other) => other.replacesQuoteId === quote.id)) ?? null
  );
}

/**
 * "Ponuda" on the work order page (decided 2026-12-09): the current quote with its lines and
 * total, the draft steps, recording the owner's decision, the actual cost and re-approval, and
 * the earlier quotes with their decisions.
 */
export async function QuoteSection({
  session,
  order,
}: {
  session: Session;
  order: {
    id: string;
    status: WorkOrderStatus;
    property_id: string;
    contract_id: string | null;
    actual_cost_cents?: number | null;
    property: { area_id?: string | null; customer: { id: string } | null } | null;
  };
}) {
  const canPrepare = canAct(session, "quote.prepare");
  const canRecord = canAct(session, "quote.recordDecision");
  const [quotes, terms] = await Promise.all([
    listWorkOrderQuotes(order.id),
    contractTermsFor(order.property_id, order.contract_id),
  ]);
  const current = quotes.find((quote) => quote.status === "draft" || quote.status === "sent");
  const approved = latestApproved(quotes);
  const closed = ["cancelled", "reviewed", "invoiced"].includes(order.status);
  const needsData = canPrepare && current !== undefined;
  const [approvers, catalog] = needsData
    ? await Promise.all([
        current.status === "sent" && order.property?.customer
          ? listApprovers(order.property.customer.id)
          : Promise.resolve([]),
        current.status === "draft"
          ? listCatalogOptions(order.property?.area_id ?? null)
          : Promise.resolve([]),
      ])
    : [[], []];
  const shown = current ?? quotes[0];
  const history = quotes.filter((quote) => quote !== shown);
  const reapproval =
    approved?.approval !== null && approved !== null
      ? needsReapproval({
          actualCents: order.actual_cost_cents ?? null,
          approvedTotalCents: approved.totalCents,
          approvedChannel: approved.approval!.channel,
          limitCents: approved.limitWithoutApprovalCents,
        })
      : false;

  return (
    <Card
      title={q.section.title}
      description={
        terms
          ? format(q.section.contract, {
              limit: formatMoney(terms.limitWithoutApprovalCents, terms.currency),
              emergency: formatMoney(terms.emergencyLimitCents, terms.currency),
              hours: String(terms.responseDeadlineHours),
            })
          : q.section.noContract
      }
    >
      {shown ? (
        <QuoteView
          quote={shown}
          workOrderId={order.id}
          editable={canPrepare && !closed}
          canRecord={canRecord && !closed}
          catalog={catalog.map((item) => ({
            id: item.id,
            label: `${item.name} · ${formatMoney(item.priceCents, item.currency)} / ${t.priceList.unit[item.unit]}${item.requiresApproval ? ` · ${q.section.requiresApproval}` : ""}`,
          }))}
          hasArea={Boolean(order.property?.area_id)}
          approvers={approvers.map((approver) => ({
            id: approver.id,
            eligible: maySelectAsApprover(approver),
            label: maySelectAsApprover(approver)
              ? `${approver.name} (${approver.role === "owner" ? q.record.owner : q.record.memberRole})`
              : format(q.record.memberNoRight, { name: approver.name }),
          }))}
        />
      ) : (
        <p className="text-body text-ink-muted">{q.section.none}</p>
      )}

      {canPrepare && !closed && !current ? (
        <CreateQuoteButton workOrderId={order.id} replacesQuoteId={approved?.id ?? null} />
      ) : null}

      {approved ? (
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <h3 className="text-label text-ink">{q.actual.title}</h3>
          {order.actual_cost_cents !== null && order.actual_cost_cents !== undefined ? (
            <p className="text-body-sm text-ink-secondary">
              {format(q.actual.recorded, {
                amount: formatMoney(order.actual_cost_cents, approved.currency),
              })}
            </p>
          ) : null}
          {reapproval ? (
            <p
              role="alert"
              className="rounded-lg border border-warning-line bg-warning-soft p-3 text-body-sm text-ink"
            >
              {q.actual.reapproval}
            </p>
          ) : order.actual_cost_cents !== null && order.actual_cost_cents !== undefined ? (
            <p className="text-body-sm text-ink-secondary">{q.actual.ok}</p>
          ) : null}
          {canPrepare && !["cancelled", "invoiced"].includes(order.status) ? (
            <ActualCostForm
              workOrderId={order.id}
              currency={approved.currency}
              initial={
                order.actual_cost_cents !== null && order.actual_cost_cents !== undefined
                  ? centsToInput(order.actual_cost_cents)
                  : ""
              }
            />
          ) : null}
        </div>
      ) : null}

      {history.length > 0 ? (
        <details className="border-t border-line pt-4">
          <summary className="cursor-pointer text-label text-ink">{q.section.history}</summary>
          <div className="mt-4 flex flex-col gap-6">
            {history.map((quote) => (
              <QuoteView
                key={quote.id}
                quote={quote}
                workOrderId={order.id}
                editable={false}
                canRecord={false}
                catalog={[]}
                hasArea={false}
                approvers={[]}
              />
            ))}
          </div>
        </details>
      ) : null}
    </Card>
  );
}

function QuoteView({
  quote,
  workOrderId,
  editable,
  canRecord,
  catalog,
  hasArea,
  approvers,
}: {
  quote: Quote;
  workOrderId: string;
  editable: boolean;
  canRecord: boolean;
  catalog: { id: string; label: string }[];
  hasArea: boolean;
  approvers: { id: string; label: string; eligible: boolean }[];
}) {
  const reminder = quoteReminderState(quote);
  const draft = quote.status === "draft";
  const costTotal = quote.lines.reduce(
    (sum, line) =>
      line.costPriceCents === null
        ? sum
        : sum + lineTotalCents(line.quantityMilli, line.costPriceCents),
    0,
  );
  const hasCost = quote.lines.some((line) => line.costPriceCents !== null);
  return (
    <section className="flex flex-col gap-4" aria-label={q.section.title}>
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill tone={quoteStatusTone[quote.status]}>{q.status[quote.status]}</StatusPill>
        {reminder !== "none" ? (
          <StatusPill tone={reminderTone[reminder]}>{q.reminder[reminder]}</StatusPill>
        ) : null}
        {quote.replacesQuoteId ? (
          <span className="text-caption text-ink-muted">{q.section.replaces}</span>
        ) : null}
        <span className="text-caption text-ink-muted">
          {[
            quote.sentAt ? format(q.section.sentAt, { date: formatDateTime(quote.sentAt) }) : null,
            quote.deadlineAt && quote.status === "sent"
              ? format(q.section.deadline, { date: formatDateTime(quote.deadlineAt) })
              : null,
            quote.withdrawnAt
              ? format(quote.withdrawReason ? q.section.withdrawnReason : q.section.withdrawn, {
                  date: formatDateTime(quote.withdrawnAt),
                  reason: quote.withdrawReason ?? "",
                })
              : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>

      {draft && editable ? (
        <DraftDetailsForm
          workOrderId={workOrderId}
          quoteId={quote.id}
          description={quote.description}
          proposedDate={quote.proposedDate}
        />
      ) : quote.description || quote.proposedDate ? (
        <p className="text-body text-ink whitespace-pre-line">
          {[
            quote.description,
            quote.proposedDate
              ? `${q.fields.proposedDate}: ${formatDate(quote.proposedDate)}`
              : null,
          ]
            .filter(Boolean)
            .join("\n")}
        </p>
      ) : null}

      {quote.lines.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-body-sm">
            <thead>
              <tr className="border-b border-line text-caption text-ink-muted">
                <th scope="col" className="py-2 pr-3 font-medium">
                  {q.fields.lineDescription}
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  {q.fields.kind}
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  {q.fields.quantity}
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  {q.fields.unitPrice}
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  {q.fields.lineTotal}
                </th>
                {draft && editable ? <th scope="col" className="py-2" /> : null}
              </tr>
            </thead>
            <tbody>
              {quote.lines.map((line) => (
                <tr key={line.id} className="border-b border-line last:border-b-0 align-top">
                  <td className="py-2 pr-3 text-ink">
                    {line.description}
                    {line.requiresApproval ? (
                      <span className="block text-caption text-warning">
                        {q.section.requiresApproval}
                      </span>
                    ) : null}
                    {line.originalCurrency && line.originalUnitPriceCents !== null ? (
                      <span className="block text-caption text-ink-muted">
                        {format(q.section.converted, {
                          price: formatMoney(line.originalUnitPriceCents, line.originalCurrency),
                        })}
                      </span>
                    ) : null}
                    {line.costPriceCents !== null ? (
                      <span className="block text-caption text-ink-muted">
                        {q.fields.costPrice}: {formatMoney(line.costPriceCents, quote.currency)}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-3 text-ink-secondary">{q.kind[line.kind]}</td>
                  <td className="py-2 pr-3 text-right text-ink-secondary tabular-nums">
                    {quantity(line.quantityMilli)} {t.priceList.unit[line.unit]}
                  </td>
                  <td className="py-2 pr-3 text-right text-ink-secondary tabular-nums">
                    {formatMoney(line.unitPriceCents, quote.currency)}
                  </td>
                  <td className="py-2 pr-3 text-right text-ink tabular-nums">
                    {formatMoney(line.lineTotalCents, quote.currency)}
                  </td>
                  {draft && editable ? (
                    <td className="py-2 text-right">
                      <RemoveLineButton workOrderId={workOrderId} lineId={line.id} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={4} className="pt-3 pr-3 text-right text-label text-ink">
                  {q.section.total}
                </th>
                <td className="pt-3 pr-3 text-right text-label text-ink tabular-nums">
                  {formatMoney(quote.totalCents, quote.currency)}
                </td>
              </tr>
            </tfoot>
          </table>
          {hasCost ? (
            <p className="mt-2 text-caption text-ink-muted">
              {format(q.section.costTotal, { amount: formatMoney(costTotal, quote.currency) })}
            </p>
          ) : null}
        </div>
      ) : null}

      {quote.limitWithoutApprovalCents !== null && quote.emergencyLimitCents !== null ? (
        <p className="text-caption text-ink-muted">
          {format(q.section.snapshot, {
            limit: formatMoney(quote.limitWithoutApprovalCents, quote.currency),
            emergency: formatMoney(quote.emergencyLimitCents, quote.currency),
          })}
        </p>
      ) : null}

      {quote.approval ? (
        <div className="flex flex-col gap-1 rounded-lg bg-surface-sunken p-3 text-body-sm text-ink">
          <p className="text-label">
            {format(q.decided.line, {
              decision: q.decision[quote.approval.decision],
              channel: q.channel[quote.approval.channel],
              date: formatDateTime(quote.approval.decidedAt),
            })}
            {" · "}
            {formatMoney(quote.approval.amountCents, quote.approval.currency)}
          </p>
          {quote.approval.memberName ? (
            <p>{format(q.decided.by, { name: quote.approval.memberName })}</p>
          ) : null}
          {quote.approval.enteredByName && quote.approval.channel !== "app" ? (
            <p className="text-ink-secondary">
              {format(q.decided.enteredBy, { name: quote.approval.enteredByName })}
            </p>
          ) : null}
          {quote.approval.messageAt && quote.approval.writtenSource ? (
            <p className="text-ink-secondary">
              {format(q.decided.message, {
                date: formatDateTime(quote.approval.messageAt),
                source: q.source[quote.approval.writtenSource],
              })}
            </p>
          ) : null}
          {quote.approval.device ? (
            <p className="text-ink-secondary">
              {format(q.decided.device, { device: quote.approval.device })}
            </p>
          ) : null}
          {quote.approval.reason ? (
            <p className="text-ink-secondary">
              {format(q.decided.reason, { reason: quote.approval.reason })}
            </p>
          ) : null}
          {quote.evidence.filter((e) => e.approvalId).length > 0 ? (
            <ul className="flex flex-wrap gap-3">
              {quote.evidence
                .filter((e) => e.approvalId)
                .map((e, index) => (
                  <li key={e.id}>
                    {e.url ? (
                      <a
                        href={e.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-brand underline"
                      >
                        {format(q.record.evidenceItem, { n: String(index + 1) })}
                      </a>
                    ) : (
                      format(q.record.evidenceItem, { n: String(index + 1) })
                    )}
                  </li>
                ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {draft && editable ? (
        <>
          <AddLineForm
            workOrderId={workOrderId}
            quoteId={quote.id}
            catalog={catalog}
            hasArea={hasArea}
          />
          <div className="flex flex-wrap items-end gap-3">
            <SendQuoteButton
              workOrderId={workOrderId}
              quoteId={quote.id}
              disabled={quote.lines.length === 0}
            />
            <WithdrawQuoteControl workOrderId={workOrderId} quoteId={quote.id} />
          </div>
        </>
      ) : null}

      {quote.status === "sent" && (canRecord || editable) ? (
        <div className="flex flex-wrap items-start gap-3">
          {canRecord ? (
            <RecordDecisionControl
              workOrderId={workOrderId}
              quoteId={quote.id}
              approvers={approvers}
              emergencyLimit={formatMoney(quote.emergencyLimitCents ?? 0, quote.currency)}
              evidence={quote.evidence
                .filter((e) => !e.approvalId)
                .map((e, index) => ({
                  id: e.id,
                  url: e.url,
                  label: format(q.record.evidenceItem, { n: String(index + 1) }),
                }))}
            />
          ) : null}
          {editable ? <WithdrawQuoteControl workOrderId={workOrderId} quoteId={quote.id} /> : null}
        </div>
      ) : null}
    </section>
  );
}
