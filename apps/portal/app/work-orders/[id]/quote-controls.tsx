"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import {
  evidenceContentTypes,
  evidenceMaxBytes,
  quoteLineKinds,
  serviceUnits,
  writtenSources,
  type Currency,
  type OfficeDecisionChannel,
} from "@pcp/shared";
import { Button, buttonVariants } from "@/components/ui/button";
import { DateInput, TimeInput } from "@/components/ui/date-time-input";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { format, getMessages } from "@/lib/i18n";
import { useGuardedActionState } from "@/lib/use-guarded-action-state";
import { cn } from "@/lib/utils";
import {
  confirmEvidenceUpload,
  createQuote,
  recordQuoteDecision,
  removeEvidence,
  removeQuoteLine,
  requestEvidenceUpload,
  saveQuoteLine,
  sendQuote,
  setActualCost,
  updateQuote,
  withdrawQuote,
  type QuoteActionState,
} from "./quote-actions";

const t = getMessages();
const q = t.quotes;

type Action = (state: QuoteActionState, formData: FormData) => Promise<QuoteActionState>;

const useQuoteAction = (action: Action) =>
  useGuardedActionState<QuoteActionState>(action, { status: "idle" });

function ErrorLine({ state }: { state: QuoteActionState }) {
  if (state.status !== "error") return null;
  return (
    <p role="alert" className="text-body-sm text-danger">
      {state.error ? q.errors[state.error] : t.form.checkFields}
    </p>
  );
}

const fieldError = (state: QuoteActionState, name: string) => {
  const key = state.status === "error" ? state.fields?.[name] : undefined;
  return key ? t.form.errors[key] : undefined;
};

/** "Nova ponuda", or a replacement of the latest approved quote. */
export function CreateQuoteButton({
  workOrderId,
  replacesQuoteId,
}: {
  workOrderId: string;
  replacesQuoteId: string | null;
}) {
  const [state, formAction, pending] = useQuoteAction(createQuote);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="workOrderId" value={workOrderId} />
      <input type="hidden" name="replacesQuoteId" value={replacesQuoteId ?? ""} />
      <Button type="submit" disabled={pending} className="w-fit">
        {pending
          ? q.section.creating
          : replacesQuoteId
            ? q.section.createReplacement
            : q.section.create}
      </Button>
      <ErrorLine state={state} />
    </form>
  );
}

export function DraftDetailsForm({
  workOrderId,
  quoteId,
  description,
  proposedDate,
}: {
  workOrderId: string;
  quoteId: string;
  description: string | null;
  proposedDate: string | null;
}) {
  const [state, formAction, pending] = useQuoteAction(updateQuote);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="workOrderId" value={workOrderId} />
      <input type="hidden" name="quoteId" value={quoteId} />
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <Field
          id={`quote-description-${quoteId}`}
          name="description"
          label={q.fields.description}
          error={fieldError(state, "description")}
        >
          <Textarea rows={2} maxLength={2000} defaultValue={description ?? ""} />
        </Field>
        <Field
          id={`quote-date-${quoteId}`}
          name="proposedDate"
          label={q.fields.proposedDate}
          error={fieldError(state, "proposedDate")}
        >
          <DateInput defaultValue={proposedDate ?? ""} />
        </Field>
      </div>
      <Button type="submit" variant="secondary" disabled={pending} className="w-fit">
        {pending ? t.common.saving : q.draft.save}
      </Button>
      <ErrorLine state={state} />
    </form>
  );
}

export type CatalogChoice = {
  id: string;
  label: string;
};

/** Add a line: a price-list service (price from the list) or a free line. */
export function AddLineForm({
  workOrderId,
  quoteId,
  catalog,
  hasArea,
}: {
  workOrderId: string;
  quoteId: string;
  catalog: CatalogChoice[];
  hasArea: boolean;
}) {
  const [mode, setMode] = useState<"catalog" | "free">(catalog.length > 0 ? "catalog" : "free");
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useQuoteAction(async (previous, formData) => {
    const result = await saveQuoteLine(previous, formData);
    if (result.status === "done") formRef.current?.reset();
    return result;
  });
  return (
    <form
      ref={formRef}
      action={formAction}
      className="flex flex-col gap-3 rounded-lg bg-surface-sunken p-4"
    >
      <input type="hidden" name="workOrderId" value={workOrderId} />
      <input type="hidden" name="quoteId" value={quoteId} />
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={q.draft.addLine}>
        {(["catalog", "free"] as const).map((option) => (
          <Button
            key={option}
            type="button"
            role="radio"
            aria-checked={mode === option}
            variant={mode === option ? "primary" : "ghost"}
            disabled={option === "catalog" && catalog.length === 0}
            onClick={() => setMode(option)}
          >
            {option === "catalog" ? q.draft.fromPriceList : q.draft.free}
          </Button>
        ))}
      </div>
      {!hasArea ? <p className="text-caption text-ink-muted">{q.draft.noArea}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field
          id={`line-kind-${quoteId}`}
          name="kind"
          label={q.fields.kind}
          error={fieldError(state, "kind")}
        >
          <Select defaultValue={mode === "catalog" ? "other" : "labour"}>
            {quoteLineKinds.map((kind) => (
              <option key={kind} value={kind}>
                {q.kind[kind]}
              </option>
            ))}
          </Select>
        </Field>
        {mode === "catalog" ? (
          <Field
            id={`line-item-${quoteId}`}
            name="catalogItemId"
            label={q.fields.catalogItem}
            error={fieldError(state, "catalogItemId")}
            className="lg:col-span-2"
          >
            <Select defaultValue="">
              <option value="" disabled>
                {q.fields.catalogItem}
              </option>
              {catalog.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <>
            <Field
              id={`line-description-${quoteId}`}
              name="description"
              label={q.fields.lineDescription}
              error={fieldError(state, "description")}
            >
              <Input maxLength={500} />
            </Field>
            <Field
              id={`line-unit-${quoteId}`}
              name="unit"
              label={q.fields.unit}
              error={fieldError(state, "unit")}
            >
              <Select defaultValue="hour">
                {serviceUnits.map((unit) => (
                  <option key={unit} value={unit}>
                    {t.priceList.unit[unit]}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        )}
        <Field
          id={`line-quantity-${quoteId}`}
          name="quantity"
          label={q.fields.quantity}
          error={fieldError(state, "quantity")}
        >
          <Input inputMode="decimal" defaultValue="1" />
        </Field>
        {mode === "free" ? (
          <Field
            id={`line-price-${quoteId}`}
            name="unitPrice"
            label={q.fields.unitPrice}
            error={fieldError(state, "unitPrice")}
          >
            <Input inputMode="decimal" placeholder="0,00" />
          </Field>
        ) : null}
        <Field
          id={`line-cost-${quoteId}`}
          name="costPrice"
          label={q.fields.costPrice}
          error={fieldError(state, "costPrice")}
        >
          <Input inputMode="decimal" placeholder="0,00" />
        </Field>
      </div>
      {mode === "catalog" ? (
        <p className="text-caption text-ink-muted">{q.draft.priceListHint}</p>
      ) : null}
      <label className="flex items-center gap-2 text-body-sm text-ink">
        <input type="checkbox" name="requiresApproval" className="size-4 accent-brand" />
        {q.fields.requiresApproval}
      </label>
      <Button type="submit" disabled={pending} className="w-fit">
        {pending ? q.draft.adding : q.draft.addLine}
      </Button>
      <ErrorLine state={state} />
    </form>
  );
}

export function RemoveLineButton({ workOrderId, lineId }: { workOrderId: string; lineId: string }) {
  const [state, formAction, pending] = useQuoteAction(removeQuoteLine);
  return (
    <form action={formAction}>
      <input type="hidden" name="workOrderId" value={workOrderId} />
      <input type="hidden" name="lineId" value={lineId} />
      <Button type="submit" variant="ghost" disabled={pending}>
        {pending ? q.draft.removing : q.draft.remove}
      </Button>
      <ErrorLine state={state} />
    </form>
  );
}

export function SendQuoteButton({
  workOrderId,
  quoteId,
  disabled,
}: {
  workOrderId: string;
  quoteId: string;
  disabled: boolean;
}) {
  const [state, formAction, pending] = useQuoteAction(sendQuote);
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <input type="hidden" name="workOrderId" value={workOrderId} />
      <input type="hidden" name="quoteId" value={quoteId} />
      <p className="text-caption text-ink-muted">{disabled ? q.draft.noLines : q.draft.sendHint}</p>
      <Button type="submit" disabled={pending || disabled} className="w-fit">
        {pending ? q.draft.sending : q.draft.send}
      </Button>
      {state.status === "done" && (state.result === "approved" || state.result === "sent") ? (
        <p role="status" className="text-body-sm text-ink">
          {q.result[state.result]}
        </p>
      ) : null}
      <ErrorLine state={state} />
    </form>
  );
}

export function WithdrawQuoteControl({
  workOrderId,
  quoteId,
}: {
  workOrderId: string;
  quoteId: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useQuoteAction(withdrawQuote);
  if (!open) {
    return (
      <Button type="button" variant="secondary" onClick={() => setOpen(true)} className="w-fit">
        {q.withdraw.button}
      </Button>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-3 rounded-lg bg-surface-sunken p-4">
      <input type="hidden" name="workOrderId" value={workOrderId} />
      <input type="hidden" name="quoteId" value={quoteId} />
      <Field
        id={`withdraw-reason-${quoteId}`}
        name="reason"
        label={q.withdraw.reason}
        error={fieldError(state, "reason")}
      >
        <Textarea rows={2} maxLength={500} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={pending} onClick={() => setOpen(false)}>
          {t.common.cancel}
        </Button>
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? q.withdraw.confirming : q.withdraw.confirm}
        </Button>
      </div>
      <ErrorLine state={state} />
    </form>
  );
}

export type ApproverChoice = { id: string; label: string; eligible: boolean };
export type EvidenceItem = { id: string; url: string | null; label: string };

/**
 * Record the owner's decision: phone (up to the emergency limit), written (evidence and time of
 * the message, no upper limit) or emergency (the office alone, with a reason, up to the
 * emergency limit). Members without the approval right are listed but cannot be chosen.
 */
export function RecordDecisionControl({
  workOrderId,
  quoteId,
  approvers,
  evidence,
  emergencyLimit,
}: {
  workOrderId: string;
  quoteId: string;
  approvers: ApproverChoice[];
  evidence: EvidenceItem[];
  emergencyLimit: string;
}) {
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<OfficeDecisionChannel>("phone");
  const [state, formAction, pending] = useQuoteAction(recordQuoteDecision);
  if (!open) {
    return (
      <Button type="button" onClick={() => setOpen(true)} className="w-fit">
        {q.record.button}
      </Button>
    );
  }
  const hint =
    channel === "phone"
      ? format(q.record.phoneHint, { limit: emergencyLimit })
      : channel === "written"
        ? q.record.writtenHint
        : format(q.record.emergencyHint, { limit: emergencyLimit });
  return (
    <div className="flex flex-col gap-4 rounded-lg bg-surface-sunken p-4">
      <form action={formAction} className="flex flex-col gap-4">
        <input type="hidden" name="workOrderId" value={workOrderId} />
        <input type="hidden" name="quoteId" value={quoteId} />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field
            id={`decision-channel-${quoteId}`}
            name="channel"
            label={q.record.channel}
            error={fieldError(state, "channel")}
          >
            <Select
              value={channel}
              onChange={(event) => setChannel(event.target.value as OfficeDecisionChannel)}
            >
              {(["phone", "written", "emergency"] as const).map((option) => (
                <option key={option} value={option}>
                  {q.channel[option]}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id={`decision-decision-${quoteId}`}
            name="decision"
            label={q.record.decision}
            error={fieldError(state, "decision")}
          >
            <Select defaultValue="approved" key={channel}>
              <option value="approved">{q.decision.approved}</option>
              {channel !== "emergency" ? (
                <option value="rejected">{q.decision.rejected}</option>
              ) : null}
            </Select>
          </Field>
          {channel !== "emergency" ? (
            <Field
              id={`decision-member-${quoteId}`}
              name="memberId"
              label={q.record.member}
              error={fieldError(state, "memberId")}
            >
              <Select defaultValue="">
                <option value="" disabled>
                  {q.record.memberChoose}
                </option>
                {approvers.map((approver) => (
                  <option key={approver.id} value={approver.id} disabled={!approver.eligible}>
                    {approver.label}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          {channel === "written" ? (
            <>
              <Field
                id={`decision-source-${quoteId}`}
                name="writtenSource"
                label={q.record.source}
                error={fieldError(state, "writtenSource")}
              >
                <Select defaultValue="">
                  <option value="" disabled>
                    {q.record.source}
                  </option>
                  {writtenSources.map((source) => (
                    <option key={source} value={source}>
                      {q.source[source]}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field
                  id={`decision-message-date-${quoteId}`}
                  name="messageDate"
                  label={q.record.messageDate}
                  error={fieldError(state, "messageDate")}
                >
                  <DateInput />
                </Field>
                <Field
                  id={`decision-message-time-${quoteId}`}
                  name="messageTime"
                  label={q.record.messageTime}
                  error={fieldError(state, "messageTime")}
                >
                  <TimeInput />
                </Field>
              </div>
            </>
          ) : null}
        </div>
        <Field
          id={`decision-reason-${quoteId}`}
          name="reason"
          label={q.record.reason}
          hint={q.record.reasonHint}
          error={fieldError(state, "reason")}
        >
          <Textarea rows={2} maxLength={500} />
        </Field>
        <p className="text-body-sm text-ink-secondary">{hint}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => setOpen(false)}
          >
            {t.common.cancel}
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? q.record.submitting : q.record.submit}
          </Button>
        </div>
        <ErrorLine state={state} />
      </form>
      {channel === "written" ? (
        <EvidencePanel workOrderId={workOrderId} quoteId={quoteId} evidence={evidence} />
      ) : null}
    </div>
  );
}

/** Evidence of a written decision: uploaded straight to storage through a signed URL (rule 9). */
function EvidencePanel({
  workOrderId,
  quoteId,
  evidence,
}: {
  workOrderId: string;
  quoteId: string;
  evidence: EvidenceItem[];
}) {
  const router = useRouter();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function upload(file: File) {
    const contentType = file.type;
    if (
      !(evidenceContentTypes as readonly string[]).includes(contentType) ||
      file.size <= 0 ||
      file.size > evidenceMaxBytes
    ) {
      return q.errors.uploadFailed;
    }
    const ticket = await requestEvidenceUpload({ quoteId, contentType, size: file.size });
    if (ticket.status !== "ready") return q.errors[ticket.error];
    try {
      const response = await fetch(ticket.signedUrl, {
        method: "PUT",
        headers: { "content-type": contentType, "x-upsert": "false" },
        body: file,
      });
      if (!response.ok) return q.errors.uploadFailed;
    } catch {
      return q.errors.uploadFailed;
    }
    const confirmed = await confirmEvidenceUpload({
      quoteId,
      evidenceId: ticket.evidenceId,
      contentType,
    });
    return confirmed.status === "error" ? q.errors[confirmed.error ?? "uploadFailed"] : null;
  }

  async function onFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusy(true);
    setProblem(null);
    for (const file of [...files]) {
      const failed = await upload(file);
      if (failed) {
        setProblem(failed);
        break;
      }
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-label text-ink">{q.record.evidence}</p>
      {evidence.length === 0 ? (
        <p className="text-body-sm text-ink-muted">{q.record.evidenceNone}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {evidence.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-2 text-body-sm">
              {item.url ? (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-brand underline"
                >
                  {item.label}
                </a>
              ) : (
                <span className="text-ink-secondary">{item.label}</span>
              )}
              <RemoveEvidenceButton workOrderId={workOrderId} evidenceId={item.id} />
            </li>
          ))}
        </ul>
      )}
      <label
        htmlFor={inputId}
        className={cn(
          buttonVariants({ variant: "secondary" }),
          "w-fit cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus-ring",
          busy && "pointer-events-none opacity-60",
        )}
      >
        {busy ? q.record.uploading : q.record.addEvidence}
        <input
          ref={input}
          id={inputId}
          type="file"
          accept={evidenceContentTypes.join(",")}
          multiple
          disabled={busy}
          className="sr-only"
          onChange={(event) => void onFiles(event.target.files)}
        />
      </label>
      {problem ? (
        <p role="alert" className="text-body-sm text-danger">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

function RemoveEvidenceButton({
  workOrderId,
  evidenceId,
}: {
  workOrderId: string;
  evidenceId: string;
}) {
  const [state, formAction, pending] = useQuoteAction(removeEvidence);
  return (
    <form action={formAction} className="inline-flex items-center gap-2">
      <input type="hidden" name="workOrderId" value={workOrderId} />
      <input type="hidden" name="evidenceId" value={evidenceId} />
      <Button type="submit" variant="ghost" disabled={pending}>
        {q.record.removeEvidence}
      </Button>
      <ErrorLine state={state} />
    </form>
  );
}

/** The actual cost after the work, with the re-approval answer. */
export function ActualCostForm({
  workOrderId,
  initial,
  currency,
}: {
  workOrderId: string;
  initial: string;
  currency: Currency;
}) {
  const [state, formAction, pending] = useQuoteAction(setActualCost);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="workOrderId" value={workOrderId} />
      <Field
        id={`actual-cost-${workOrderId}`}
        name="actualCost"
        label={`${q.actual.field} (${currency})`}
        hint={q.actual.hint}
        error={fieldError(state, "actualCost")}
      >
        <Input inputMode="decimal" defaultValue={initial} placeholder="0,00" className="sm:w-48" />
      </Field>
      <Button type="submit" variant="secondary" disabled={pending} className="w-fit">
        {pending ? q.actual.saving : q.actual.save}
      </Button>
      <ErrorLine state={state} />
    </form>
  );
}
