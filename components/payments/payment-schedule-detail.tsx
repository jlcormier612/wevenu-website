"use client";

import * as React from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Calendar,
  Check,
  CreditCard,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { celebrateLuv } from "@/lib/luv/celebrate";
import { coordinatorCelebrationMessage } from "@/lib/luv/celebrations";
import {
  INTERNAL_NOTES_PRIVACY_HINT,
  internalNotesLabel,
} from "@/lib/notes/internal-notes-copy";

import {
  addLineItemAction,
  cancelItemAction,
  deleteItemAction,
  disableScheduleAutopayAction,
  markPaidAction,
  refundItemAction,
  updateLineItemAction,
} from "@/app/(app)/payments/[id]/actions";
import {
  PaymentStatusBadge,
  ScheduleStatusBadge,
} from "@/components/payments/payment-status-badge";
import { PaymentPlanEditor, PaymentPlanNeedsReview } from "@/components/payments/payment-plan-editor";
import { ScheduleReviewBanner } from "@/components/payments/schedule-review-banner";
import { BusinessAssetHeader } from "@/components/business-assets/asset-header";
import { ActivityTimeline } from "@/components/leads/activity-timeline";
import { QuickBooksSyncStatusBadge } from "@/components/quickbooks/sync-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import {
  offlineRecordMethodOptions,
  OBLIGATION_KIND_OPTIONS,
  computeTotalPaid,
  daysUntil,
  formatDate,
  formatMoney,
  isRefundableStatus,
  paymentMethodLabel,
  paymentPlanBalance,
  paymentPlanReviewStatus,
  planClosedByPaidInvoice,
  planDisplayTotal,
} from "@/lib/payments/constants";
import type {
  LineItemInput,
  MarkPaidInput,
  PaymentLineItem,
  PaymentObligationKind,
  PaymentScheduleWithDetails,
} from "@/lib/payments/types";
import { feeReturnedWithRefund } from "@/lib/payments/collectible";
import {
  DEFAULT_PAYMENT_FEES_PREFS,
  feeForOfflineMethod,
  type VenuePaymentFeesPrefs,
} from "@/lib/payments/method-fees";
import { paymentDay } from "@/lib/payments/payment-day";
import { OfflineFeePreview } from "@/components/payments/offline-fee-preview";
import type { Invoice } from "@/lib/invoices/types";
import { formatCurrency } from "@/lib/invoices/constants";
import { InvoiceActivityHistory } from "@/components/invoices/invoice-activity-history";
import type { InvoiceActivity } from "@/lib/invoices/activity-history";
import {
  planTotalsReconcile,
  scheduleHasPaymentActivity,
  scheduledPlanTotal,
} from "@/lib/payments/reconcile-commitment";
import { cn } from "@/lib/utils";
import { venueToday } from "@/lib/venue/timezone";

// ---- Inline add/edit form ---------------------------------------------------

function LineItemForm({
  initial,
  onSave,
  onCancel,
  pending,
  submitLabel,
  requireKind = true,
}: {
  initial: LineItemInput;
  onSave: (input: LineItemInput) => void;
  onCancel: () => void;
  pending: boolean;
  submitLabel: string;
  /** Creates require an explicit kind; edits may keep the stored value. */
  requireKind?: boolean;
}) {
  const [label, setLabel] = React.useState(initial.label);
  const [amount, setAmount] = React.useState(initial.amount);
  const [dueDate, setDueDate] = React.useState(initial.dueDate);
  const [obligationKind, setObligationKind] = React.useState<PaymentObligationKind | "">(
    initial.obligationKind ?? "",
  );

  // Listen for "Fill remaining balance" events from the parent
  React.useEffect(() => {
    function handler(e: Event) {
      const value = (e as CustomEvent<string>).detail;
      setAmount(value);
    }
    window.addEventListener("fill-remaining", handler);
    return () => window.removeEventListener("fill-remaining", handler);
  }, []);

  const kindReady = !requireKind || Boolean(obligationKind);

  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto_auto] items-end rounded-lg border border-ring bg-card p-3">
      <div className="space-y-1.5">
        <Label className="text-xs">Label</Label>
        <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Deposit, Final Payment…" autoFocus />
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Kind *</Label>
        <Select
          value={obligationKind || "__none__"}
          onValueChange={(v) => setObligationKind(v === "__none__" ? "" : v as PaymentObligationKind)}
        >
          <SelectTrigger className="w-36">
            <SelectValue placeholder="Choose…" />
          </SelectTrigger>
          <SelectContent>
            {!requireKind && <SelectItem value="__none__">Keep current</SelectItem>}
            {OBLIGATION_KIND_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Amount</Label>
        <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="5,000" className="w-28" />
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Due date</Label>
        <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="w-36" />
      </div>
      <div className="flex items-center gap-1.5 sm:col-span-4 justify-end">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>Cancel</Button>
        <Button
          type="button"
          size="sm"
          disabled={!label.trim() || !amount.trim() || !kindReady || pending}
          onClick={() => onSave({
            label,
            amount,
            dueDate,
            ...(obligationKind ? { obligationKind } : {}),
          })}
        >
          <Check className="mr-1 h-3.5 w-3.5" />{pending ? "Saving…" : submitLabel}
        </Button>
      </div>
    </div>
  );
}

// ---- Mark as Paid form ------------------------------------------------------

function MarkPaidForm({
  item,
  onSave,
  onCancel,
  pending,
  acceptedMethods,
  venueTimezone,
  paymentFees,
  taxRatePercent,
  invoiceBalanceDue = null,
}: {
  item: PaymentLineItem;
  invoiceBalanceDue?: number | null;
  onSave: (input: MarkPaidInput) => void;
  onCancel: () => void;
  pending: boolean;
  acceptedMethods?: string[] | null;
  /** The payment date starts on today at the venue, not today in UTC. */
  venueTimezone: string | null;
  paymentFees: VenuePaymentFeesPrefs | null;
  taxRatePercent: number | null;
}) {
  const fees = paymentFees ?? DEFAULT_PAYMENT_FEES_PREFS;
  const methodOptions = offlineRecordMethodOptions(acceptedMethods);
  const leftOnItem = item.status === "partially_paid"
    ? Math.max(0, item.amount - (item.paidAmount ?? 0))
    : item.amount;
  const remaining = invoiceBalanceDue != null && invoiceBalanceDue > 0.009
    ? Math.min(leftOnItem, invoiceBalanceDue)
    : leftOnItem;
  const [paidAmount, setPaidAmount] = React.useState(String(remaining));
  const [method, setMethod] = React.useState("");
  const [ref, setRef] = React.useState("");
  const [paidDate, setPaidDate] = React.useState(() => venueToday(venueTimezone));
  const [notes, setNotes] = React.useState("");
  const [idempotencyKey] = React.useState(() => crypto.randomUUID());
  const submitLock = React.useRef(false);
  const amountNum = parseFloat(paidAmount.replace(/[$,]/g, ""));
  const fullySatisfies = Number.isFinite(amountNum) && amountNum >= remaining - 0.009;
  return (
    <div className="rounded-lg border border-success/30 bg-success/5 p-4 space-y-3">
      <div className="space-y-1">
        <p className="text-sm font-medium text-heading">Record payment received</p>
        <p className="text-xs text-muted-foreground">
          Applying to <span className="font-medium text-foreground">{item.label}</span>
          {" · "}
          {formatMoney(remaining)} remaining on this installment
          {item.status === "partially_paid" && item.paidAmount != null
            ? ` (${formatMoney(item.paidAmount)} already received)`
            : ""}
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label className="text-xs">Amount received *</Label>
          <Input value={paidAmount} onChange={(e) => setPaidAmount(e.target.value)} placeholder="0.00" disabled={pending} />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Date received *</Label>
          <Input type="date" value={paidDate} onChange={(e) => setPaidDate(e.target.value)} disabled={pending} />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Payment method *</Label>
          <Select value={method} onValueChange={setMethod} items={methodOptions}>
            <SelectTrigger><SelectValue placeholder="Select method" /></SelectTrigger>
            <SelectContent>
              {methodOptions.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Reference # <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Check #, transaction ID…" disabled={pending} />
        </div>
      </div>
      <OfflineFeePreview fees={fees} amount={amountNum} method={method} taxRatePercent={taxRatePercent} />
        <div className="space-y-1.5">
          <Label className="text-xs">{internalNotesLabel("payment")}</Label>
          <p className="text-[11px] text-muted-foreground">{INTERNAL_NOTES_PRIVACY_HINT}</p>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Check number, wire confirmation, coordinator reminder…" disabled={pending} />
        </div>
      <p className="text-xs text-muted-foreground">
        {fullySatisfies
          ? remaining < leftOnItem
            ? `This will pay the invoice in full and mark ${item.label} Paid.`
            : `This will mark ${item.label} Paid. Other installments are unchanged.`
          : `This will partially satisfy ${item.label}. ${formatMoney(Math.max(0, remaining - (Number.isFinite(amountNum) ? amountNum : 0)))} will remain on this installment.`}
      </p>
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>Cancel</Button>
        <Button
          type="button"
          size="sm"
          disabled={!paidAmount.trim() || !paidDate || !method.trim() || pending}
          onClick={() => {
            if (submitLock.current || pending) return;
            submitLock.current = true;
            const fee = feeForOfflineMethod(fees, amountNum, method);
            onSave({
              paidAmount,
              paymentMethod: method,
              referenceNumber: ref,
              paidDate,
              notes,
              idempotencyKey,
              methodFeeAmount: fee.feeAmount,
              methodFeeKind: fee.feeKind,
            });
          }}
        >
          {pending
            ? <><Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />Recording…</>
            : `Record ${formatMoney(Number.isFinite(amountNum) ? amountNum : 0)} payment`}
        </Button>
      </div>
    </div>
  );
}

// ---- Refund form -------------------------------------------------------------

function RefundForm({
  item,
  onInvoice,
  overpaid,
  onSave,
  onCancel,
  pending,
}: {
  item: PaymentLineItem;
  /** The plan belongs to an open invoice, so refunded money goes back on its balance. */
  onInvoice: boolean;
  /** Collected beyond the invoice total. Refunding it leaves nothing owed. */
  overpaid: number;
  onSave: (amount: number, reason: string, stillOwed: boolean) => void;
  onCancel: () => void;
  pending: boolean;
}) {
  const [stillOwed, setStillOwed] = React.useState<boolean | null>(null);
  const collected = item.paidAmount ?? item.amount;
  const refundable = collected - (item.refundedAmount ?? 0);
  const [amount, setAmount] = React.useState(String(refundable));
  const [reason, setReason] = React.useState("");
  const parsed = parseFloat(amount);
  const valid = !Number.isNaN(parsed) && parsed > 0 && parsed <= refundable + 0.001;
  const returned = feeReturnedWithRefund({
    collected,
    refundedTotal: (item.refundedAmount ?? 0) + (valid ? parsed : 0),
    fee: item.methodFeeAmount,
    feeRefunded: item.methodFeeRefundedAmount,
    feeTax: item.methodFeeTaxAmount ?? 0,
    feeTaxRefunded: item.methodFeeTaxRefundedAmount ?? 0,
  });
  const feeBack = returned.fee + returned.feeTax;
  const asksIfOwed = onInvoice && !(valid && parsed <= overpaid + 0.001);

  return (
    <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 space-y-3">
      <p className="text-sm font-medium text-heading">Issue Refund</p>
      <p className="text-xs text-muted-foreground">
        Up to {formatMoney(refundable)} can be refunded on this payment.
      </p>
      {asksIfOwed && (
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-heading">Does the client still owe this money?</legend>
          <label className="flex items-start gap-2 text-xs text-foreground">
            <input type="radio" name={`still-owed-${item.id}`} className="mt-0.5"
              checked={stillOwed === true} onChange={() => setStillOwed(true)} disabled={pending} />
            <span>
              <span className="font-medium">Yes.</span> {valid ? formatMoney(parsed) : "The refunded amount"} goes
              back on the invoice, and payment reminders can go out.
            </span>
          </label>
          <label className="flex items-start gap-2 text-xs text-foreground">
            <input type="radio" name={`still-owed-${item.id}`} className="mt-0.5"
              checked={stillOwed === false} onChange={() => setStillOwed(false)} disabled={pending} />
            <span>
              <span className="font-medium">No.</span>
              {" The invoice is credited, so the client isn't asked to pay this money again."}
            </span>
          </label>
        </fieldset>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label className="text-xs">Refund amount *</Label>
          <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" aria-invalid={!valid} />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Reason <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Cancellation, overpayment…" />
        </div>
      </div>
      {valid && feeBack > 0 && (
        <p className="text-xs text-foreground" data-testid="refund-fee-note">
          {`The client also gets back ${formatMoney(feeBack)} of the ${item.methodFeeKind === "venmo_zelle" ? "Venmo / Zelle" : "card"} fee${returned.feeTax > 0 ? " and its tax" : ""}, for ${formatMoney(parsed + feeBack)} in total.`}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>Cancel</Button>
        <Button type="button" size="sm" variant="destructive" disabled={!valid || pending || (asksIfOwed && stillOwed === null)}
          onClick={() => onSave(parsed, reason, stillOwed ?? true)}>
          {pending ? <><Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />Refunding…</> : "Issue Refund"}
        </Button>
      </div>
    </div>
  );
}

// ---- Single line item row ---------------------------------------------------

function LineItemRow({
  item,
  scheduleId,
  scheduleTitle,
  clientId,
  onUpdate,
  onMarkPaid,
  onDelete,
  currentUserRole,
  planLocked = false,
  acceptedMethods,
  venueTimezone,
  paymentFees,
  taxRatePercent,
  invoiceBalanceDue = null,
  invoiceOverpaid = 0,
  invoiceCollectible = true,
  invoiceVoid = false,
}: {
  item: PaymentLineItem;
  scheduleId: string;
  scheduleTitle: string;
  clientId?: string | null;
  onUpdate: (id: string, updated: Partial<PaymentLineItem>) => void;
  onMarkPaid: (id: string) => void;
  onDelete: (id: string) => void;
  currentUserRole?: string | null;
  /** When true, schedule structure (edit/cancel/add) is locked; Pay remains available. */
  planLocked?: boolean;
  acceptedMethods?: string[] | null;
  venueTimezone: string | null;
  paymentFees: VenuePaymentFeesPrefs | null;
  taxRatePercent: number | null;
  invoiceBalanceDue?: number | null;
  invoiceOverpaid?: number;
  /** False for draft and void invoices — Record payment must not be offered. */
  invoiceCollectible?: boolean;
  /** A voided invoice never counts down to a due date. */
  invoiceVoid?: boolean;
}) {
  const [editMode, setEditMode] = React.useState(false);
  const [payMode, setPayMode] = React.useState(false);
  const [refundMode, setRefundMode] = React.useState(false);
  const [editPending, startEdit] = React.useTransition();
  const [payPending, startPay] = React.useTransition();
  const [cancelPending, startCancel] = React.useTransition();
  const [refundPending, startRefund] = React.useTransition();

  const days = item.dueDate ? daysUntil(item.dueDate) : null;
  // A credit can settle the invoice while this installment still looks open.
  const invoiceSettled = invoiceBalanceDue != null && invoiceBalanceDue <= 0.009 && !invoiceVoid && invoiceCollectible;
  const closedByInvoice = invoiceSettled && item.status === "partially_paid";
  const isPaid = item.status === "paid" || closedByInvoice;
  const isPartiallyPaid = item.status === "partially_paid" && !closedByInvoice;
  const isCancelled = item.status === "cancelled";
  const isRefunded = item.status === "refunded";
  const isPartiallyRefunded = item.status === "partially_refunded";
  const voidUnpaid = Boolean(invoiceVoid) && !isPaid && !isRefunded && !isPartiallyRefunded && !isCancelled;
  const nothingDue = voidUnpaid || ((item.status === "pending" || item.status === "overdue") && (invoiceSettled || !(item.amount > 0)));
  const isOverdue = item.status === "overdue" && !nothingDue && !invoiceVoid;
  // Stripe Connect (Sprint 4) — an ACH debit that's been initiated but
  // hasn't settled yet (4-5 business days). Stripe owns this state; a
  // coordinator can't manually intervene while it's in flight.
  const isProcessing = item.status === "processing";
  // Money already received or in flight has no "due today" / "past due" countdown.
  const showDueCountdown = !isPaid && !isProcessing && !isCancelled && !isRefunded && !isPartiallyRefunded && !invoiceVoid && !nothingDue;
  // TR-M3: refunds are Owner-only server-side (and RLS-backed, TR-G5) — this
  // mirrors that here so a Manager/Coordinator/Staff never sees a button
  // that the server was always going to reject. Cosmetic-only: the real
  // enforcement remains server-side, unchanged by this.
  const canRefund = isRefundableStatus(item.status) && currentUserRole === "owner";
  const remainingOnItem = isPartiallyPaid
    ? Math.max(0, item.amount - (item.paidAmount ?? 0))
    : item.amount;
  const stillDueOnItem = invoiceBalanceDue != null
    ? Math.min(remainingOnItem, Math.max(0, invoiceBalanceDue))
    : remainingOnItem;

  function handleEdit(input: LineItemInput) {
    startEdit(async () => {
      const result = await updateLineItemAction(item.id, scheduleId, input);
      if (result.ok) {
        onUpdate(item.id, {
          label: input.label.trim(),
          amount: parseFloat(input.amount),
          dueDate: input.dueDate || null,
          ...(input.obligationKind ? { obligationKind: input.obligationKind } : {}),
        });
        setEditMode(false);
      } else toast.error(result.message ?? "Could not save.");
    });
  }

  function handleMarkPaid(input: MarkPaidInput) {
    startPay(async () => {
      const result = await markPaidAction(item.id, scheduleId, input);
      if (result.ok) {
        const rec = result.offlineRecord;
        if (rec) {
          const received = Math.round(((isPartiallyPaid ? item.paidAmount ?? 0 : 0) + rec.amountRecorded) * 100) / 100;
          // The invoice is settled, so this installment closed at what was received.
          const closedAtReceived = rec.installmentStatus === "paid" && !rec.alreadyRecorded && received + 0.009 < item.amount;
          onUpdate(item.id, {
            status: rec.installmentStatus,
            ...(closedAtReceived ? { amount: received } : {}),
            paidAmount: closedAtReceived
              ? received
              : rec.installmentStatus === "paid"
              ? item.amount
              : item.amount - rec.installmentRemaining,
            paidAt: input.paidDate,
            paymentMethod: input.paymentMethod || null,
            // The refund form needs the fee, including any from an earlier part payment.
            ...(input.methodFeeAmount ? {
              methodFeeAmount: (isPartiallyPaid ? item.methodFeeAmount : 0) + input.methodFeeAmount,
              methodFeeKind: input.methodFeeKind ?? null,
            } : {}),
          });
        } else {
          onMarkPaid(item.id);
        }
        setPayMode(false);
        if (result.bookingCelebration) {
          const qs = new URLSearchParams({ eventId: result.bookingCelebration.eventId });
          window.location.href = `/clients/${result.bookingCelebration.clientId}/booked?${qs.toString()}`;
          return;
        }
        if (result.celebrated) {
          celebrateLuv(coordinatorCelebrationMessage("final_payment_received", scheduleTitle));
        } else if (result.obligationCelebrated) {
          celebrateLuv(coordinatorCelebrationMessage("final_payment_obligation_paid", scheduleTitle));
        } else if (rec?.alreadyRecorded) {
          toast.message("This payment was already recorded.");
        } else if (rec) {
          toast.success("Payment recorded", {
            description: [
              `${formatMoney(rec.amountRecorded)} applied to ${rec.itemLabel}`,
              `Payment plan: ${rec.planPaidInstallments} of ${rec.planTotalInstallments} paid`,
              `${formatMoney(rec.planRemainingAmount)} remaining`,
            ].join(" · "),
          });
        } else {
          toast.success("Payment recorded.");
        }
      } else toast.error(result.message ?? "Could not record payment.");
    });
  }

  function handleRefund(amount: number, reason: string, stillOwed: boolean) {
    startRefund(async () => {
      const result = await refundItemAction(item.id, scheduleId, amount, reason, stillOwed);
      if (result.ok) {
        const collected = item.paidAmount ?? item.amount;
        const newRefundedAmount = (item.refundedAmount ?? 0) + amount;
        onUpdate(item.id, {
          status: newRefundedAmount >= collected - 0.001 ? "refunded" : "partially_refunded",
          refundedAmount: newRefundedAmount,
          refundedAt: new Date().toISOString(),
        });
        setRefundMode(false);
        if (result.warning) toast.warning(result.warning, { duration: Infinity });
        else toast.success(stillOwed ? "Refund recorded." : "Refund recorded and invoice credited.");
      } else toast.error(result.message ?? "Could not issue refund.");
    });
  }

  async function handleCancel() {
    startCancel(async () => {
      const result = await cancelItemAction(item.id, scheduleId);
      if (result.ok) onUpdate(item.id, { status: "cancelled" });
      else toast.error(result.message);
    });
  }

  if (editMode && !planLocked) {
    return (
      <LineItemForm
        initial={{
          label: item.label,
          amount: String(item.amount),
          dueDate: item.dueDate ?? "",
          obligationKind: item.obligationKind ?? undefined,
        }}
        onSave={handleEdit}
        onCancel={() => setEditMode(false)}
        pending={editPending}
        submitLabel="Save"
        requireKind={false}
      />
    );
  }

  return (
    <div>
      <div className={cn("group flex items-center gap-3 rounded-lg border bg-card p-3 transition-colors",
        isRefunded || isPartiallyRefunded ? "border-amber-300/50 bg-amber-50 dark:bg-amber-950/20"
          : isPaid ? "border-success/20 bg-success/5" : isCancelled ? "border-border opacity-50"
          : isProcessing ? "border-blue-300/50 bg-blue-50 dark:bg-blue-950/20"
          : isOverdue ? "border-destructive/20 bg-destructive/5" : "border-border")}>
        {/* Status icon */}
        <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2",
          isRefunded || isPartiallyRefunded ? "border-amber-500 bg-amber-500 text-white"
            : isPaid ? "border-success bg-success text-white"
            : isProcessing ? "border-blue-500 text-blue-500"
            : isOverdue ? "border-destructive text-destructive" : "border-border text-muted-foreground")}>
          {isPaid || isRefunded || isPartiallyRefunded ? <Check className="h-3.5 w-3.5" /> : isProcessing ? <Loader2 className="h-3 w-3 animate-spin" /> : isOverdue ? <AlertTriangle className="h-3 w-3" /> : <Calendar className="h-3 w-3" />}
        </span>

        {/* Content */}
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className={cn("text-sm font-medium", isPaid ? "text-foreground" : isCancelled ? "line-through text-muted-foreground" : "text-foreground")}>
            {item.label}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{voidUnpaid ? "—" : formatMoney(
              closedByInvoice ? item.paidAmount ?? 0
              : !isPaid && !isRefunded && !isPartiallyRefunded && invoiceBalanceDue != null
                ? stillDueOnItem
                : isRefunded || isPartiallyRefunded
                  ? Math.max(0, (item.paidAmount ?? item.amount) - (item.refundedAmount ?? 0))
                  : item.amount,
            )}{isRefunded || isPartiallyRefunded ? " kept" : ""}</span>
            {nothingDue && (
              <><span className="text-border">·</span><span>Nothing due</span></>
            )}
            {item.dueDate && (
              <>
                <span className="text-border">·</span>
                <span className={isOverdue ? "font-medium text-destructive" : ""}>
                  {isOverdue && days !== 0 && "Overdue · "}
                  {showDueCountdown && days === 0 ? "Due today · " : showDueCountdown && days != null && days > 0 ? `Due in ${days} days · ` : ""}
                  {showDueCountdown && days != null && days < 0 ? `${Math.abs(days)} days past due · ` : ""}
                  {showDueCountdown ? "" : "Due "}{formatDate(item.dueDate)}
                </span>
              </>
            )}
            {isPartiallyPaid && (
              <><span className="text-border">·</span><span className="text-amber-700 dark:text-amber-400">{formatMoney(item.paidAmount ?? 0)} paid · {formatMoney(stillDueOnItem)} remaining</span></>
            )}
            {isPaid && item.paidAt && (
              <><span className="text-border">·</span><span className="text-success">Paid {formatDate(paymentDay(item.paidAt, venueTimezone))}{!closedByInvoice && item.paidAmount != null && item.paidAmount !== item.amount ? ` (${formatMoney(item.paidAmount)})` : ""}</span></>
            )}
            {(isPaid || isPartiallyPaid || isRefunded || isPartiallyRefunded) && item.methodFeeAmount > 0 && (
              <><span className="text-border">·</span><span>
                {item.methodFeeKind === "venmo_zelle" ? "Venmo / Zelle fee" : item.methodFeeKind === "card" ? "Card fee" : "Payment fee"}{" "}
                {formatMoney(item.methodFeeAmount)}
                {item.methodFeeRefundedAmount > 0 ? ` · fee refunded ${formatMoney(item.methodFeeRefundedAmount)}` : ""}
                {(item.methodFeeTaxAmount ?? 0) > 0 ? ` · Tax on fee ${formatMoney(item.methodFeeTaxAmount ?? 0)}` : ""}
                {(item.methodFeeTaxRefundedAmount ?? 0) > 0 ? ` · fee tax refunded ${formatMoney(item.methodFeeTaxRefundedAmount ?? 0)}` : ""}
              </span></>
            )}
            {(isPaid || isPartiallyPaid) && item.paymentMethod && (
              <><span className="text-border">·</span><span>{paymentMethodLabel(item.paymentMethod)}</span></>
            )}
            {isProcessing && (
              <><span className="text-border">·</span><span className="font-medium text-blue-600 dark:text-blue-400">Processing — ACH transfer initiated, funds arrive in 4–5 business days</span></>
            )}
            {(isRefunded || isPartiallyRefunded) && (
              <>
                <span className="text-border">·</span>
                <span className="font-medium text-amber-700 dark:text-amber-400">
                  {isRefunded ? "Fully refunded" : "Partially refunded"} {formatMoney(item.refundedAmount)}
                  {item.refundedAt ? ` on ${formatDate(paymentDay(item.refundedAt, venueTimezone))}` : ""}
                </span>
              </>
            )}
            {item.refundReason && (
              <><span className="text-border">·</span><span>{item.refundReason}</span></>
            )}
          </div>
          {(isPaid || isRefunded || isPartiallyRefunded) && (
            <QuickBooksSyncStatusBadge
              status={item.quickbooksSyncStatus}
              entityType={isRefunded || isPartiallyRefunded ? "refund" : "payment"}
              entityId={item.id}
            />
          )}
        </div>

        {/* Actions */}
        {!isPaid && !isCancelled && !isRefunded && !isPartiallyRefunded && !isProcessing && invoiceCollectible && (
          <div className="flex shrink-0 items-center gap-0.5">
            {!nothingDue && (
            <Button type="button" size="sm" className="h-7 px-2 text-xs"
              onClick={() => setPayMode(true)} disabled={cancelPending || payMode}>
              <CreditCard className="mr-1 h-3 w-3" />
              {isPartiallyPaid ? "Record remainder" : "Record payment"}
            </Button>
            )}
            {!planLocked && (
              <>
                <button type="button" onClick={() => setEditMode(true)}
                  className="rounded p-1 text-primary hover:bg-[var(--htc-hover-lift)] hover:text-primary" aria-label="Edit">
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button type="button" onClick={handleCancel} disabled={cancelPending}
                  className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label="Cancel">
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        )}
        {canRefund && (
          <div className="flex shrink-0 items-center">
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs"
              onClick={() => setRefundMode(true)} disabled={refundPending}>
              Refund
            </Button>
          </div>
        )}
        {isCancelled && (
          <button type="button" onClick={() => deleteItemAction(item.id, scheduleId)}
            className="text-muted-foreground hover:text-destructive" aria-label="Delete">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {payMode && (
        <div className="mt-1.5">
          <MarkPaidForm item={item} invoiceBalanceDue={invoiceBalanceDue} onSave={handleMarkPaid} onCancel={() => setPayMode(false)} pending={payPending} acceptedMethods={acceptedMethods} venueTimezone={venueTimezone} paymentFees={paymentFees} taxRatePercent={taxRatePercent} />
        </div>
      )}
      {refundMode && (
        <div className="mt-1.5">
          <RefundForm item={item} onInvoice={invoiceBalanceDue != null && invoiceCollectible} overpaid={invoiceOverpaid} onSave={handleRefund} onCancel={() => setRefundMode(false)} pending={refundPending} />
        </div>
      )}
    </div>
  );
}

// ---- Main component ---------------------------------------------------------

export function PaymentScheduleDetail({ schedule, invoice, currentUserRole, acceptedPaymentMethods, venueTimezone, paymentFees, taxRatePercent, activity = [], autopay = null, autopayOffered = false }: { schedule: PaymentScheduleWithDetails; invoice?: Invoice | null; currentUserRole?: string | null; acceptedPaymentMethods?: string[] | null; venueTimezone: string | null; paymentFees: VenuePaymentFeesPrefs | null; taxRatePercent: number | null; activity?: InvoiceActivity[]; autopay?: { status: string; methodType: string } | null; autopayOffered?: boolean }) {
  const router = useRouter();
  const [items, setItems] = React.useState(schedule.lineItems);
  // A refund can add an installment on the server, so take the refreshed list.
  const [loadedItems, setLoadedItems] = React.useState(schedule.lineItems);
  if (loadedItems !== schedule.lineItems) {
    setLoadedItems(schedule.lineItems);
    setItems(schedule.lineItems);
  }
  const [showAdd, setShowAdd] = React.useState(false);
  const [editingPlan, setEditingPlan] = React.useState(false);
  const [addPending, startAdd] = React.useTransition();

  const totalPaid = computeTotalPaid(items);
  const totalRefunded = items.reduce((sum, item) => sum + Math.max(0, Number(item.refundedAmount ?? 0)), 0);
  const invoiceVoid = schedule.scheduleStatus === "voided";
  const balance = paymentPlanBalance(schedule.totalAmount, totalPaid, invoice?.balanceDue);
  const progressBase = invoice ? totalPaid + Math.max(0, balance) : schedule.totalAmount;
  const pctPaid = progressBase > 0 ? Math.min(100, (totalPaid / progressBase) * 100) : 0;

  // Booking Financial Architecture Phase 3c — "Never update automatically.
  // Surface a clear Needs Review state." A direct comparison against the
  // linked invoice's current total, not a timestamp or revision counter.
  const planClosed = planClosedByPaidInvoice(invoice, items);
  const reviewStatus = planClosed ? "current" : paymentPlanReviewStatus(schedule, invoice?.total ?? null);
  const lineSum = scheduledPlanTotal(items);
  const commitmentMismatch = Boolean(
    invoice && !planClosed && !planTotalsReconcile(lineSum, invoice.total),
  );
  const planHasActivity = scheduleHasPaymentActivity(items, invoice?.status);

  // Allocation tracking (all active installments, whether paid or not)
  const allocated = lineSum;
  const remaining = Math.max(0, schedule.totalAmount - allocated);
  const overAllocated = allocated > schedule.totalAmount + 0.005; // 0.5¢ tolerance

  function handleAdd(input: LineItemInput) {
    startAdd(async () => {
      const result = await addLineItemAction(schedule.id, input);
      if (result.ok && "item" in result) {
        setItems((prev) => [...prev, result.item]);
        setShowAdd(false);
        router.refresh();
      } else toast.error(result.message ?? "Could not add payment.");
    });
  }

  function handleItemUpdate(id: string, updated: Partial<PaymentLineItem>) {
    setItems((prev) => prev.map((i) => i.id === id ? { ...i, ...updated } : i));
    router.refresh();
  }

  function handleMarkPaid(id: string) {
    setItems((prev) => prev.map((i) => i.id === id ? { ...i, status: "paid" as const, paidAt: new Date().toISOString() } : i));
    router.refresh();
  }

  function handleDelete(id: string) {
    setItems((prev) => prev.filter((i) => i.id !== id));
  }

  return (
    <div className="space-y-6">
      <BusinessAssetHeader
        backHref="/payments"
        backLabel="Payments"
        whatIsThis="Payment Plan"
        title={schedule.title}
        status={<>
          {/* Work Package D8 — this used to say "Needs Review," nearly
              identical wording to ScheduleStatusBadge's own "Needs
              Attention" right next to it for a completely different
              problem (an overdue/refunded installment vs. this schedule
              no longer matching its invoice). Named for what's actually
              wrong instead. */}
          {!invoiceVoid && (reviewStatus === "needs_review" || commitmentMismatch) && (
            <Badge variant="warning">Payment plan needs review</Badge>
          )}
          {!invoiceVoid && reviewStatus === "current" && invoice && !commitmentMismatch && schedule.scheduleStatus !== "attention" && (
            <Badge variant="success">🟢 Current</Badge>
          )}
          <ScheduleStatusBadge status={schedule.scheduleStatus} partiallyPaid={totalPaid > 0.009 && balance > 0.009} />
        </>}
        lastUpdated={new Date(schedule.updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
        relationship={schedule.clientName ? { name: schedule.clientName, href: `/clients/${schedule.clientId}` } : null}
      />

      {/* Invoice context banner */}
      {invoice && (
        <div className="htc-surface-guidance px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-heading uppercase tracking-wide">Linked Invoice</p>
              <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
                <span className="font-medium text-heading">{invoice.invoiceNumber}</span>
                <span className="text-muted-foreground">Invoice total: <span className="font-medium text-foreground">{formatCurrency(invoice.total)}</span></span>
                {invoiceVoid ? (
                  <span className="text-muted-foreground">Voided</span>
                ) : (
                  <span className={invoice.balanceDue > 0 ? "text-destructive" : "text-success"}>
                    Balance due: <span className="font-medium">{formatCurrency(invoice.balanceDue)}</span>
                  </span>
                )}
                {schedule.totalPaid - invoice.total > 0.009 ? (
                  <span className="text-heading">
                    Overpaid: <span className="font-medium">{formatCurrency(schedule.totalPaid - invoice.total)}</span>
                  </span>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                render={<Link href={`/invoices/${invoice.id}/print`} target="_blank" />}
              >
                Preview
              </Button>
              <Button type="button" variant="outline" size="sm" render={<Link href={`/invoices/${invoice.id}`} />}>
                {invoice.status === "draft" ? "Preview and send →" : "View invoice"}
              </Button>
            </div>
          </div>
          {invoice.status === "draft" && (
            <p className="mt-2 text-xs text-muted-foreground">
              After you create a plan, preview and send it from the Invoice & Payment Plan. Sending includes the initial payment when it is due now.
            </p>
          )}
        </div>
      )}

      {!invoiceVoid && (autopayOffered || autopay) && (
        <div className="rounded-lg border border-border bg-card px-4 py-3 space-y-2">
          <p className="text-sm font-medium text-heading">Autopay</p>
          <p className="text-xs text-muted-foreground">
            {autopay?.status === "active"
              ? "This client opted in. Upcoming installments can be charged on their due dates."
              : autopay?.status === "needs_acceptance"
                ? "An installment amount changed. Autopay is waiting for the client to accept the new amount."
                : autopay?.status === "failed"
                  ? "The last automatic payment did not go through. This installment is back to manual payment."
                  : autopayOffered
                    ? "Autopay is offered. This client has not opted in."
                    : "Autopay is off for this venue."}
          </p>
          {autopay && (autopay.status === "active" || autopay.status === "needs_acceptance") && currentUserRole !== "staff" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void disableScheduleAutopayAction(schedule.id).then((result) => {
                  if (!result.ok) toast.error(result.message ?? "Could not turn autopay off.");
                  else {
                    toast.success("Autopay turned off.");
                    router.refresh();
                  }
                });
              }}
            >
              Turn autopay off
            </Button>
          ) : null}
        </div>
      )}

      <InvoiceActivityHistory activity={activity} />

      {!invoiceVoid && commitmentMismatch && invoice && !planHasActivity && (
        <PaymentPlanNeedsReview
          previousTotal={lineSum}
          nextTotal={invoice.total}
          canEdit
          refunded={totalRefunded > 0.009}
          onEdit={() => setEditingPlan(true)}
        />
      )}
      {editingPlan && invoice && !planHasActivity && (
        <div className="rounded-lg border border-border p-4">
          <PaymentPlanEditor
            scheduleId={schedule.id}
            invoiceId={invoice.id}
            invoiceTotal={invoice.total}
            lines={items}
            timingCtx={{
              eventDate: schedule.eventDate,
              bookingDate: schedule.bookedAt,
              executedAt: null,
              today: venueToday(venueTimezone),
            }}
            commitLabel="Save payment plan"
            onSaved={() => setEditingPlan(false)}
          />
        </div>
      )}
      {!invoiceVoid && commitmentMismatch && invoice && planHasActivity && (
        <ScheduleReviewBanner scheduleId={schedule.id} scheduleTotal={lineSum} invoiceTotal={invoice.total} refunded={totalRefunded > 0.009} />
      )}

      {/* Summary */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Your Payment Plan</CardTitle>
          <CardDescription>
            Payment Plan shows the overall schedule. An Invoice asks for a payment now. A Payment is what was actually received.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-3 gap-4 text-center sm:text-left sm:grid-cols-3">
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wide">Total</p>
              <p className="text-xl font-semibold text-heading">{formatMoney(planDisplayTotal(schedule, schedule.scheduleStatus))}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wide">Paid</p>
              <p className="text-xl font-semibold text-success">{formatMoney(totalPaid)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wide">Balance</p>
              {invoiceVoid ? (
                <p className="text-xl font-semibold text-muted-foreground">Voided</p>
              ) : (
                <p className={`text-xl font-semibold ${balance > 0 ? "text-heading" : "text-success"}`}>
                  {balance > 0 ? formatMoney(balance) : "Paid in Full"}
                </p>
              )}
            </div>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-success transition-all" style={{ width: `${pctPaid}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">{Math.round(pctPaid)}% paid</p>
          {invoiceVoid && (
            <p className="text-sm text-muted-foreground" data-testid="voided-plan-note">
              This invoice was voided. No more payments will be collected.
              {totalPaid > 0.009 ? ` ${formatMoney(totalPaid)} is still recorded as paid.` : ""}
              {totalRefunded > 0.009 ? ` ${formatMoney(totalRefunded)} was refunded.` : ""}
              {totalPaid > 0.009 ? " Voiding did not refund the amount still paid." : ""}
            </p>
          )}
          {!invoiceVoid && (() => {
            const next = items
              .filter((i) => (i.status === "pending" || i.status === "overdue" || i.status === "partially_paid" || i.status === "processing") && i.amount > 0)
              .sort((a, b) => String(a.dueDate ?? "9999").localeCompare(String(b.dueDate ?? "9999")))[0];
            if (!next) return null;
            const leftOnNext = next.status === "partially_paid"
              ? Math.max(0, next.amount - (next.paidAmount ?? 0))
              : next.amount;
            const nextAmount = invoice ? Math.min(leftOnNext, Math.max(0, invoice.balanceDue)) : leftOnNext;
            if (invoice && !(nextAmount > 0)) return null;
            return (
              <div className="rounded-lg border border-border bg-muted/20 px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Next Payment</p>
                <p className="text-lg font-semibold text-heading mt-0.5">
                  {formatMoney(nextAmount)}
                  {next.dueDate ? ` · due ${formatDate(next.dueDate)}` : ""}
                </p>
                <p className="text-sm text-muted-foreground">{next.label}</p>
              </div>
            );
          })()}
        </CardContent>
      </Card>

      {/* Line items */}
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="text-base">Payment Schedule</CardTitle>
              {/* Allocation summary */}
              {!invoiceVoid && !planClosed && <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                <span>Allocated: <span className="font-medium text-foreground">{formatMoney(allocated)}</span> of <span className="font-medium text-foreground">{formatMoney(schedule.totalAmount)}</span></span>
                {remaining > 0 && <span className="text-primary font-medium">Remaining: {formatMoney(remaining)}</span>}
                {overAllocated && <span className="text-destructive font-medium">⚠ Over-allocated by {formatMoney(allocated - schedule.totalAmount)}</span>}
                {!overAllocated && remaining <= 0 && allocated > 0 && <span className="text-success font-medium">✓ Fully allocated</span>}
              </div>}
            </div>
            {!planHasActivity && (
              <Button type="button" size="sm" variant="outline" onClick={() => setShowAdd(true)} disabled={showAdd}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add Payment
              </Button>
            )}
          </div>
          <CardDescription>
            {invoiceVoid
              ? "Unpaid installments won't be collected."
              : <>Use &quot;Record payment&quot; on an unpaid installment to enter amount, method, and date. Paid installments cannot be recorded again.</>}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {items.length === 0 && !showAdd && (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No payments yet. Add a deposit or installment above.
            </p>
          )}
          {items.map((item) => (
            <LineItemRow key={item.id} item={item} scheduleId={schedule.id} scheduleTitle={schedule.title}
              clientId={schedule.clientId}
              onUpdate={handleItemUpdate} onMarkPaid={handleMarkPaid} onDelete={handleDelete}
              currentUserRole={currentUserRole} planLocked={planHasActivity}
              acceptedMethods={acceptedPaymentMethods}
              venueTimezone={venueTimezone}
              paymentFees={paymentFees}
              taxRatePercent={taxRatePercent}
              invoiceBalanceDue={invoice?.balanceDue ?? null}
              invoiceOverpaid={invoice ? Math.max(0, schedule.totalPaid - invoice.total) : 0}
              invoiceCollectible={invoice?.status !== "draft" && invoice?.status !== "void"}
              invoiceVoid={invoiceVoid} />
          ))}
          {showAdd && !planHasActivity && (
            <div className="space-y-2">
              {remaining > 0 && (
                <div className="flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2">
                  <span className="text-xs text-muted-foreground flex-1">Remaining balance: <span className="font-semibold text-primary">{formatMoney(remaining)}</span></span>
                  <button type="button"
                    className="text-xs font-medium text-primary hover:text-primary/80 transition-colors"
                    onClick={() => {
                      // Dispatch a custom event that LineItemForm listens for
                      window.dispatchEvent(new CustomEvent("fill-remaining", { detail: remaining.toFixed(2) }));
                    }}>
                    Fill remaining ↗
                  </button>
                </div>
              )}
              <LineItemForm
                initial={{ label: "", amount: "", dueDate: "" }}
                onSave={handleAdd} onCancel={() => setShowAdd(false)}
                pending={addPending} submitLabel="Add" />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Work Package D8 — TR-M1's own "coming soon" card was stale: real
          Stripe Checkout collection shipped for the client portal's own
          "Pay now" button (components/portal/payment-section.tsx) since
          this card was last written, and this component has no venue/
          Stripe-status prop threaded in to conditionally hide it, so the
          copy below is written to be true in both states rather than
          overclaiming a connection that may not exist yet. */}
      <Card className="border-dashed border-muted-foreground/30">
        <CardContent className="py-6 flex items-center gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-sm bg-muted text-muted-foreground">
            <CreditCard className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-heading">Online payment collection</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Clients can pay pending and overdue installments from their portal by card or bank
              transfer when online payments are ready, depending on what you accept in Stripe. Check your status in{" "}
              <a href="/settings/integrations#stripe" className="underline hover:text-foreground">Settings</a>. Payments recorded
              here manually still work exactly as they do today.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Activity */}
      {schedule.activities.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Activity</CardTitle></CardHeader>
          <CardContent>
            <ActivityTimeline activities={schedule.activities} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
