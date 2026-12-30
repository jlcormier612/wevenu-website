"use client";

import * as React from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Mail, Printer, Receipt } from "lucide-react";
import { toast } from "sonner";

import {
  previewInvoiceAndPaymentPlanAction,
  previewRevisedInvoiceAndPaymentPlanAction,
  sendInvoiceAndPaymentPlanAction,
  sendRevisedInvoiceAndPaymentPlanAction,
  updateInvoiceDisplayNameAction,
  updateInvoiceStatusAction,
  type InvoiceAndPaymentPlanPreview,
} from "@/app/(app)/invoices/actions";
import { venueToday } from "@/lib/venue/timezone";
import { invoicePercentTaxRate } from "@/lib/invoices/percent-tax-rate";
import { invoiceHumanLabel } from "@/lib/invoices/display-name";
import { ArtifactReviewOverlay } from "@/components/artifacts/artifact-review-overlay";
import { pickNextOpenPaymentLine } from "@/lib/invoices/amount-due-now";
import { portalLineKept } from "@/lib/portal/payment-line-display";
import { AdjustPaymentPlanDialog } from "@/components/invoices/adjust-payment-plan-dialog";
import { ApplyPostPaymentCreditDialog } from "@/components/invoices/apply-post-payment-credit-dialog";
import { CreditOverpaymentDialog } from "@/components/invoices/credit-overpayment-dialog";
import {
  openPlanRemaining,
  unresolvedOverpaidFromActivities,
} from "@/lib/invoices/issued-revision";
import { computeInvoiceOverpaid } from "@/lib/payments/invoice-balance";
import { EventOrderDriftBanner } from "@/components/invoices/event-order-drift-banner";
import { InvoiceLineItemsEditor } from "@/components/invoices/invoice-line-items-editor";
import { RecordOfflinePaymentDialog } from "@/components/invoices/record-offline-payment-dialog";
import { VoidInvoiceDialog } from "@/components/invoices/void-invoice-dialog";
import { PaymentPlanEditor, PaymentPlanNeedsReview } from "@/components/payments/payment-plan-editor";
import { InvoiceActivityHistory } from "@/components/invoices/invoice-activity-history";
import { InvoicePrintDocument } from "@/components/invoices/invoice-print-document";
import type { InvoiceActivity } from "@/lib/invoices/activity-history";
import { InvoiceStatusBadge } from "@/components/invoices/invoice-status-badge";
import { BusinessAssetActionRow, BusinessAssetHeader } from "@/components/business-assets/asset-header";
import type { WaitingOn } from "@/components/business-assets/waiting-state";
import { ActivityTimeline } from "@/components/leads/activity-timeline";
import { QuickBooksSyncStatusBadge } from "@/components/quickbooks/sync-status-badge";
import { Button } from "@/components/ui/button";
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { formatCurrency, invoiceLineTypesForVenue, invoiceStatusLabel, taxableAmountBeforeTax } from "@/lib/invoices/constants";
import { paymentPlanOverview, planClosedByPaidInvoice } from "@/lib/payments/constants";
import {
  planTotalsReconcile,
  scheduleHasPaymentActivity,
  scheduledPlanTotal,
} from "@/lib/payments/reconcile-commitment";
import type { AmountDueNowResult } from "@/lib/invoices/amount-due-now";
import type { EventOrderDrift, InvoiceStatus, InvoiceWithLineItems } from "@/lib/invoices/types";
import type { Package } from "@/lib/packages/types";
import type { Venue } from "@/lib/venue/types";
import { NOTES_FROM_YOUR_VENUE_LABEL } from "@/lib/notes/internal-notes-copy";
import { isSystemBookingCommitmentNote } from "@/lib/invoices/customer-facing-notes";
import { resolveInvoiceBackNavigation } from "@/lib/invoices/return-path";
import { safePaymentScheduleReturnPath } from "@/lib/payments/starters";

const STATUS_TRANSITIONS: Record<InvoiceStatus, { next: InvoiceStatus; label: string } | null> = {
  draft: { next: "sent",  label: "Mark as issued" },
  sent:  { next: "paid",  label: "Mark as Paid" },
  partially_paid: null, // payment recording uses the deliberate offline dialog
  paid:  null,
  void:  null,
};

// Same "whose turn" question Contracts/Questionnaires/Messaging already
// answer, generalized here (BA4, Step 1C).
const INVOICE_WAITING_ON: Record<InvoiceStatus, WaitingOn> = {
  draft: "venue",
  sent: "client",
  partially_paid: "client",
  paid: "completed",
  void: "none",
};

export function InvoiceDetail({
  invoice,
  quickBooksError = null,
  packages,
  eventOrderDrift = null,
  emailConfigured = true,
  returnTo = null,
  returnToPaymentSchedule = null,
  leadId = null,
  relationshipBooked = false,
  amountDueNow = null,
  paidToDate = null,
  cancelledPlanAmount = 0,
  venue,
  paymentRequestAlreadySent = false,
  linkedScheduleId = null,
  scheduleLines = null,
  scheduleNotes = null,
  scheduleTiming = null,
  activity = [],
}: {
  invoice: InvoiceWithLineItems;
  /** Why the last QuickBooks sync failed; null when it did not. */
  quickBooksError?: string | null;
  packages: Package[];
  eventOrderDrift?: EventOrderDrift | null;
  emailConfigured?: boolean;
  /** Originating workspace (lead/client/invoices/documents). */
  returnTo?: string | null;
  /** Linked lead when the invoice belongs to a pre-booking relationship. */
  leadId?: string | null;
  /** True only when the relationship Event has booked_at. */
  relationshipBooked?: boolean;
  /** When set (from payment-schedule handoff), show continue CTA after amount exists. */
  returnToPaymentSchedule?: string | null;
  /** Next open installment — never the full outstanding under "Amount Due Now". */
  amountDueNow?: AmountDueNowResult | null;
  /**
   * Net retained collections from the linked payment plan (refund-aware).
   * When null, fall back to total − balanceDue (no schedule / legacy).
   */
  paidToDate?: number | null;
  /** Sum of cancelled schedule commitments still shown on the plan history. */
  cancelledPlanAmount?: number;
  venue: Venue;
  /** Persisted successful payment-request send (conversation invoice_email). */
  paymentRequestAlreadySent?: boolean;
  linkedScheduleId?: string | null;
  scheduleLines?: {
    id?: string;
    label: string;
    amount: number;
    dueDate: string | null;
    status: string;
    obligationKind?: import("@/lib/payments/types").PaymentObligationKind | null;
    paidAmount?: number | null;
    refundedAmount?: number | null;
    stripeCheckoutSessionId?: string | null;
    stripePaymentIntentId?: string | null;
  }[] | null;
  scheduleNotes?: string | null;
  scheduleTiming?: {
    eventDate: string | null;
    bookingDate: string | null;
    executedAt: string | null;
    today: string;
  } | null;
  activity?: InvoiceActivity[];
}) {
  const router = useRouter();
  const [status, setStatus] = React.useState<InvoiceStatus>(invoice.status);
  const issuedLocally = React.useRef(false);
  React.useEffect(() => {
    // A refresh can briefly return the draft the page had before Mark as issued.
    // Keep the issued status the click already confirmed until the server catches up.
    if (issuedLocally.current && invoice.status === "draft") return;
    if (invoice.status !== "draft") issuedLocally.current = false;
    setStatus(invoice.status);
  }, [invoice.status]);
  const [pending, startTransition] = React.useTransition();
  const [emailPending, startEmail] = React.useTransition();
  const [namePending, startName] = React.useTransition();
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [sendOpen, setSendOpen] = React.useState(false);
  const [sendPreview, setSendPreview] = React.useState<InvoiceAndPaymentPlanPreview | null>(null);
  const [sendLock, setSendLock] = React.useState(false);
  const [paymentRequestSent, setPaymentRequestSent] = React.useState(paymentRequestAlreadySent);
  React.useEffect(() => {
    setPaymentRequestSent(paymentRequestAlreadySent);
  }, [paymentRequestAlreadySent]);
  const [editingPlan, setEditingPlan] = React.useState(false);
  const [editingName, setEditingName] = React.useState(false);
  const [recordPaymentOpen, setRecordPaymentOpen] = React.useState(false);
  const [voidOpen, setVoidOpen] = React.useState(false);
  const [creditOpen, setCreditOpen] = React.useState(false);
  const [adjustPlanOpen, setAdjustPlanOpen] = React.useState(false);
  const [revising, setRevising] = React.useState(false);
  const [creditOverpaymentOpen, setCreditOverpaymentOpen] = React.useState(false);
  const [revisedSendOpen, setRevisedSendOpen] = React.useState(false);
  const revisedSinceSend = invoice.activities.some((row) => row.type === "invoice_revised");
  const humanTitle = invoiceHumanLabel({
    displayName: invoice.displayName,
    invoiceNumber: invoice.invoiceNumber,
  });
  const [nameDraft, setNameDraft] = React.useState(invoice.displayName?.trim() || humanTitle);
  const transition = STATUS_TRANSITIONS[status];
  const continueToSchedule = safePaymentScheduleReturnPath(returnToPaymentSchedule);
  const backNav = resolveInvoiceBackNavigation({
    returnTo,
    clientName: invoice.clientName,
    leadId,
    clientId: invoice.clientId,
    relationshipBooked,
  });
  const displayPaidToDate = paidToDate != null
    ? paidToDate
    : Math.max(0, invoice.total - invoice.balanceDue);
  const scheduledTotal = scheduleLines ? scheduledPlanTotal(scheduleLines) : 0;
  const overpaid = computeInvoiceOverpaid(
    invoice.total,
    (scheduleLines ?? []).map((line) => ({
      amount: line.amount,
      status: line.status,
      paidAmount: line.paidAmount ?? null,
      refundedAmount: line.refundedAmount ?? null,
    })),
  );
  const unresolved = unresolvedOverpaidFromActivities(overpaid, invoice.activities);
  const openRemaining = scheduleLines
    ? openPlanRemaining(scheduleLines.map((line) => ({
        id: line.id ?? line.label,
        label: line.label,
        amount: line.amount,
        paidAmount: line.paidAmount ?? null,
        status: line.status,
        dueDate: line.dueDate,
      })))
    : 0;
  const planMismatch = Boolean(
    scheduleLines && scheduleLines.length > 0
    && !planClosedByPaidInvoice({ status, balanceDue: invoice.balanceDue }, scheduleLines)
    && !planTotalsReconcile(scheduledTotal, invoice.total)
    && !(overpaid > 0.009 && openRemaining <= 0.009 && invoice.balanceDue <= 0.009),
  );
  const planHasActivity = Boolean(
    scheduleLines && scheduleHasPaymentActivity(scheduleLines, status),
  );
  const planOverview = scheduleLines && scheduleLines.length > 0
    ? paymentPlanOverview({
        invoiceStatus: status,
        invoiceBalanceDue: invoice.balanceDue,
        items: scheduleLines.map((l) => ({
          status: l.status as import("@/lib/payments/types").PaymentItemStatus,
          amount: l.amount,
          paidAmount: l.paidAmount ?? null,
          refundedAmount: l.refundedAmount ?? null,
        })),
      })
    : null;
  const hasOpenOfflineInstallment = Boolean(
    scheduleLines?.some((l) =>
      (l.status === "pending" || l.status === "overdue" || l.status === "partially_paid")
      && (l.status === "partially_paid"
        ? Math.max(0, l.amount - Number(l.paidAmount ?? 0)) > 0.009
        : l.amount > 0.009)
      && !l.stripePaymentIntentId
    ),
  );
  // A bank payment already on its way is not something to ask for again.
  const nextIsProcessing = scheduleLines
    ? pickNextOpenPaymentLine(scheduleLines)?.status === "processing"
    : false;
  const showRecordPayment =
    Boolean(linkedScheduleId)
    && hasOpenOfflineInstallment
    && (status === "sent" || status === "partially_paid");
  const showApplyCredit =
    invoice.balanceDue > 0
    && (status === "sent" || status === "partially_paid" || status === "paid")
    // After a full refund nothing is left paid, but the credit is still how
    // staff say the client should not pay that money again.
    && (displayPaidToDate > 0 || Boolean(scheduleLines?.some((l) => Number(l.refundedAmount ?? 0) > 0)));
  const showAdjustPlan =
    Boolean(linkedScheduleId && scheduleLines && scheduleLines.length > 0)
    && invoice.balanceDue > 0
    && (status === "sent" || status === "partially_paid");

  function saveDisplayName() {
    startName(async () => {
      const result = await updateInvoiceDisplayNameAction(invoice.id, nameDraft);
      if (!result.ok) {
        toast.error(result.message ?? "Could not save invoice name.");
        return;
      }
      toast.success("Invoice name saved.");
      setEditingName(false);
      router.refresh();
    });
  }

  function openSendReview() {
    if (paymentRequestSent) {
      toast.message("This invoice and payment plan was already sent.");
      return;
    }
    startEmail(async () => {
      const result = await previewInvoiceAndPaymentPlanAction(invoice.id);
      if (!result.ok || !("preview" in result)) {
        if (!result.ok && result.message?.toLowerCase().includes("already sent")) {
          setPaymentRequestSent(true);
        }
        toast.error(!result.ok ? (result.message ?? "Could not prepare this invoice and payment plan.") : "Could not prepare this invoice and payment plan.");
        return;
      }
      if ("alreadySent" in result && result.alreadySent) {
        setPaymentRequestSent(true);
        toast.message("This invoice and payment plan was already sent.");
        return;
      }
      setSendPreview(result.preview);
      setSendOpen(true);
    });
  }

  function openRevisedSendReview() {
    startEmail(async () => {
      const result = await previewRevisedInvoiceAndPaymentPlanAction(invoice.id);
      if (!result.ok || !("preview" in result)) {
        toast.error(!result.ok ? (result.message ?? "Could not prepare the revised invoice.") : "Could not prepare the revised invoice.");
        return;
      }
      setSendPreview(result.preview);
      setRevisedSendOpen(true);
    });
  }

  function sendRevisedInvoiceAndPaymentPlan() {
    if (sendLock || emailPending) return;
    setSendLock(true);
    startEmail(async () => {
      try {
        const result = await sendRevisedInvoiceAndPaymentPlanAction(invoice.id);
        if (!result.ok) {
          toast.error(result.message ?? "Could not send the revised invoice.");
          return;
        }
        if ("method" in result && result.method === "mailto" && result.mailtoUrl) {
          window.open(result.mailtoUrl, "_blank");
          toast.success("Your email app opened. Hello to Cheers did not send this email.");
        } else {
          toast.success("Revised invoice and payment plan sent.");
        }
        startEmail(() => {
          setRevisedSendOpen(false);
          router.refresh();
        });
      } finally {
        setSendLock(false);
      }
    });
  }

  function sendInvoiceAndPaymentPlan() {
    if (sendLock || emailPending || paymentRequestSent) return;
    setSendLock(true);
    startEmail(async () => {
      try {
        const result = await sendInvoiceAndPaymentPlanAction(invoice.id);
        if (!result.ok) {
          if (result.message?.toLowerCase().includes("already sent")) {
            setPaymentRequestSent(true);
            setSendOpen(false);
          }
          toast.error(result.message ?? "Could not send.");
          return;
        }
        if ("method" in result && result.method === "mailto" && result.mailtoUrl) {
          window.open(result.mailtoUrl, "_blank");
          toast.success("Your email app opened. Hello to Cheers did not send this email.");
        } else {
          setPaymentRequestSent(true);
          toast.success("Invoice and payment plan sent.");
        }
        // Publish already moved the stored invoice out of Draft, including the mailto fallback.
        setStatus("sent");
        // The dialog stays on "Sending…" until the page shows the invoice as sent.
        startEmail(() => {
          setSendOpen(false);
          router.refresh();
        });
      } finally {
        setSendLock(false);
      }
    });
  }

  function handleStatusChange(next: InvoiceStatus) {
    if (next === "paid" && linkedScheduleId) {
      setRecordPaymentOpen(true);
      return;
    }
    startTransition(async () => {
      const result = await updateInvoiceStatusAction(invoice.id, next);
      if (result.ok) {
        toast.success(`Invoice marked as ${invoiceStatusLabel(next)}.`);
        if (next === "sent") issuedLocally.current = true;
        setVoidOpen(false);
        setStatus(next);
        router.refresh();
      }
      else toast.error(result.message ?? "Could not update status.");
    });
  }

  return (
    <div className="space-y-6">
      <VoidInvoiceDialog
        open={voidOpen}
        onOpenChange={setVoidOpen}
        onConfirm={() => handleStatusChange("void")}
        pending={pending}
        paid={displayPaidToDate}
        balanceDue={invoice.balanceDue}
        processing={(scheduleLines ?? []).reduce((sum, l) => (l.status === "processing" ? sum + l.amount : sum), 0)}
        scheduleId={linkedScheduleId ?? null}
      />
      <RecordOfflinePaymentDialog
        invoiceId={invoice.id}
        open={recordPaymentOpen}
        onOpenChange={setRecordPaymentOpen}
        onRecorded={() => router.refresh()}
        acceptedMethods={venue.commercialBookingPrefs?.acceptedPaymentMethods ?? null}
        paymentFees={venue.commercialBookingPrefs?.paymentFees ?? null}
        venueTimezone={venue.timezone}
        taxRatePercent={invoicePercentTaxRate(invoice)}
      />
      <CreditOverpaymentDialog
        key={creditOverpaymentOpen ? `open-${unresolved}` : "closed"}
        invoiceId={invoice.id}
        open={creditOverpaymentOpen}
        unresolved={unresolved}
        onOpenChange={setCreditOverpaymentOpen}
        onCredited={() => router.refresh()}
      />
      <ApplyPostPaymentCreditDialog
        invoiceId={invoice.id}
        balanceDue={invoice.balanceDue}
        open={creditOpen}
        onOpenChange={setCreditOpen}
      />
      {linkedScheduleId && scheduleLines && (
        <AdjustPaymentPlanDialog
          open={adjustPlanOpen}
          onOpenChange={setAdjustPlanOpen}
          invoiceId={invoice.id}
          scheduleId={linkedScheduleId}
          invoiceTotal={invoice.total}
          balanceDue={invoice.balanceDue}
          scheduleLines={scheduleLines}
        />
      )}
      <BusinessAssetHeader
        backHref={backNav.href}
        backLabel={backNav.label}
        whatIsThis="Invoice & Payment Plan"
        title={humanTitle}
        status={<>
          <InvoiceStatusBadge status={status} />
          <QuickBooksSyncStatusBadge status={invoice.quickbooksSyncStatus} lastError={quickBooksError} entityType="invoice" entityId={invoice.id} />
        </>}
        waitingOn={INVOICE_WAITING_ON[status] === "client" && nextIsProcessing ? "none" : INVOICE_WAITING_ON[status]}
        lastUpdated={new Date(invoice.updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
        relationship={invoice.clientName ? { name: invoice.clientName, href: `/clients/${invoice.clientId}` } : null}
        primaryAction={
          status === "draft" && invoice.clientId && linkedScheduleId && !paymentRequestSent
            ? null
            : showRecordPayment
              ? (
                <Button type="button" size="sm" onClick={() => setRecordPaymentOpen(true)} disabled={pending}>
                  Record payment received
                </Button>
              )
              : transition && transition.next !== "paid" ? (
                <Button type="button" size="sm" onClick={() => handleStatusChange(transition.next)} disabled={pending}>
                  {pending ? "Updating…" : transition.label}
                </Button>
              ) : null
        }
      />

      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">
          System number <span className="font-medium text-foreground">{invoice.invoiceNumber}</span>
          {" "}(immutable — for accounting and integrations)
        </p>
        {editingName ? (
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="h-8 min-w-[12rem] flex-1 rounded-md border border-border bg-background px-2 text-sm"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              maxLength={120}
              aria-label="Invoice name"
            />
            <Button type="button" size="sm" onClick={saveDisplayName} disabled={namePending || !nameDraft.trim()}>
              {namePending ? "Saving…" : "Save name"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => { setEditingName(false); setNameDraft(humanTitle); }} disabled={namePending}>
              Cancel
            </Button>
          </div>
        ) : (
          <Button type="button" size="sm" variant="outline" onClick={() => setEditingName(true)}>
            Edit invoice name
          </Button>
        )}
      </div>

      {(invoice.eventDate || invoice.eventOrderRevisionAtFreeze != null || invoice.amendsInvoiceId || invoice.amendedByInvoiceId) && (
        <div className="space-y-1">
          {invoice.eventDate && (
            <p className="text-xs text-muted-foreground">
              {new Date(invoice.eventDate + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
            </p>
          )}
          {invoice.eventOrderRevisionAtFreeze != null && (
            <p className="text-xs text-muted-foreground">Generated from Event Order v{invoice.eventOrderRevisionAtFreeze}</p>
          )}
          {invoice.amendsInvoiceId && (
            <p className="text-xs text-muted-foreground">
              Amends <Link href={`/invoices/${invoice.amendsInvoiceId}`} className="text-primary hover:underline">an earlier invoice</Link>
            </p>
          )}
          {invoice.amendedByInvoiceId && (
            <p className="text-xs text-muted-foreground">
              An amended invoice exists: <Link href={`/invoices/${invoice.amendedByInvoiceId}`} className="text-primary hover:underline">{invoice.amendedByInvoiceNumber} →</Link>
              {" "}This invoice remains the active financial record until that one is sent.
            </p>
          )}
        </div>
      )}

      <BusinessAssetActionRow
        secondary={<>
          {showApplyCredit && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreditOpen(true)}
              disabled={pending}
              data-testid="apply-post-payment-credit"
            >
              Apply credit
            </Button>
          )}
          {(status === "sent" || status === "partially_paid" || status === "paid") && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRevising((open) => !open)}
              data-testid="revise-issued-invoice"
            >
              {revising ? "Done revising" : "Revise invoice"}
            </Button>
          )}
          {unresolved > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreditOverpaymentOpen(true)}
              data-testid="credit-invoice-overpayment"
            >
              Credit overpayment
            </Button>
          )}
          {showAdjustPlan && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAdjustPlanOpen(true)}
              disabled={pending}
              data-testid="adjust-invoice-payment-plan"
            >
              Adjust invoice / payment plan
            </Button>
          )}
          {invoice.clientId && status !== "void" && (
            linkedScheduleId && !paymentRequestSent ? (
              <Button type="button" size="sm"
                title="See what the client will receive, then send it from the preview."
                onClick={() => setPreviewOpen(true)}
                data-testid="send-invoice-and-payment-plan">
                <Mail className="mr-1 h-3.5 w-3.5" /> Preview/Send
              </Button>
            ) : (
              <Button type="button" variant="outline" size="sm"
                title="What the client will receive. Preview does not send."
                onClick={() => setPreviewOpen(true)}>
                <Mail className="mr-1 h-3.5 w-3.5" /> Preview
              </Button>
            )
          )}
          {invoice.clientId && status !== "void" && linkedScheduleId && paymentRequestSent && !revisedSinceSend && (
            <p className="text-xs text-muted-foreground self-center" data-testid="payment-request-already-sent">
              Sent. A new send is not available for this invoice.
            </p>
          )}
          {invoice.clientId && linkedScheduleId && paymentRequestSent && revisedSinceSend && (status === "sent" || status === "partially_paid" || status === "paid") && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openRevisedSendReview}
              disabled={emailPending}
              data-testid="send-revised-invoice"
            >
              <Mail className="mr-1 h-3.5 w-3.5" /> Send revised invoice
            </Button>
          )}
          {status !== "void" && status !== "paid" && (
            <Button type="button" variant="outline" size="sm"
              onClick={() => setVoidOpen(true)}
              disabled={pending} className="text-muted-foreground">
              Void
            </Button>
          )}
        </>}
        printOrDownload={
          <Button type="button" variant="outline" size="sm" render={<Link href={`/invoices/${invoice.id}/print`} target="_blank" />}>
            <Printer className="mr-1 h-3.5 w-3.5" /> Print
          </Button>
        }
      />

      {eventOrderDrift && (
        <EventOrderDriftBanner
          invoiceId={invoice.id} drift={eventOrderDrift}
          canRevertToDraft={invoice.balanceDue >= invoice.total}
          hasExistingAmendment={!!invoice.amendedByInvoiceId}
        />
      )}

      {/* Contracted vs paid vs remaining vs next installment due */}
      <Card>
        <CardContent className="pt-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Total Contracted</p>
              <p className="text-xl font-semibold text-heading">{formatCurrency(invoice.total)}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Paid to Date</p>
              <p className="text-xl font-semibold text-success">{formatCurrency(displayPaidToDate)}</p>
              {(() => {
                const refunded = (scheduleLines ?? []).reduce((sum, line) => sum + Math.max(0, Number(line.refundedAmount ?? 0)), 0);
                return refunded > 0.009 ? (
                  <p className="text-xs text-muted-foreground mt-0.5">{formatCurrency(refunded)} refunded</p>
                ) : null;
              })()}
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Balance Remaining</p>
              {status === "void" ? (
                <p className="text-xl font-semibold text-muted-foreground">Voided</p>
              ) : (
                <p className="text-xl font-semibold text-heading">{formatCurrency(invoice.balanceDue)}</p>
              )}
              {unresolved > 0 && (
                <p className="text-xs text-muted-foreground mt-0.5" data-testid="invoice-overpaid">
                  Overpaid {formatCurrency(unresolved)}. Refund or credit this amount.
                </p>
              )}
              {cancelledPlanAmount > 0 && (
                <p className="text-xs text-muted-foreground mt-0.5">
                  {formatCurrency(cancelledPlanAmount)} cancelled on the payment plan
                </p>
              )}
            </div>
            <div className="rounded-lg border border-border bg-muted/20 px-3 py-2">
              {status === "void" ? (
                <>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Amount Due Now</p>
                  <p className="text-2xl font-semibold text-muted-foreground">Nothing due</p>
                  <p className="text-xs text-muted-foreground mt-0.5">This invoice was voided.</p>
                  {linkedScheduleId && (
                    <Link
                      href={`/payments/${linkedScheduleId}`}
                      className="mt-1 inline-block text-xs font-medium text-primary underline underline-offset-2"
                      data-testid="voided-invoice-payment-plan"
                    >
                      {displayPaidToDate > 0.009 ? "View payments or refund" : "View payments"}
                    </Link>
                  )}
                </>
              ) : amountDueNow?.kind === "no_amount" || (invoice.total <= 0 && displayPaidToDate <= 0 && !(invoice.balanceDue > 0)) ? (
                <>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Amount Due Now</p>
                  <p className="text-2xl font-semibold text-heading">No amount yet</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Add line items before this invoice can be paid.</p>
                </>
              ) : amountDueNow?.kind === "paid_in_full" || (!(invoice.balanceDue > 0) && !amountDueNow) ? (
                <>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Amount Due Now</p>
                  <p className="text-2xl font-semibold text-success">Paid in Full</p>
                </>
              ) : amountDueNow?.kind === "next_installment" ? (
                <>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    {nextIsProcessing ? "Payment processing" : "Amount Due Now"}
                  </p>
                  <p className="text-2xl font-semibold text-heading">{formatCurrency(amountDueNow.amount)}</p>
                  {amountDueNow.label && (
                    <p className="text-xs text-muted-foreground mt-0.5">{amountDueNow.label}</p>
                  )}
                  {amountDueNow.dueDate && (
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Due {new Date(amountDueNow.dueDate + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
                    </p>
                  )}
                </>
              ) : amountDueNow?.kind === "scheduled_future" ? (
                <>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Next payment</p>
                  <p className="text-2xl font-semibold text-heading">{formatCurrency(amountDueNow.amount)}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Not due yet
                    {amountDueNow.dueDate
                      ? ` · ${new Date(amountDueNow.dueDate + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`
                      : ""}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Outstanding</p>
                  <p className="text-2xl font-semibold text-heading">{formatCurrency(invoice.balanceDue)}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {amountDueNow?.reason === "no_schedule"
                      ? "No payment schedule yet — create one to see the next installment due."
                      : "No open installment on the payment schedule."}
                  </p>
                </>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <InvoiceActivityHistory activity={activity} />

      {/* Line items */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Receipt className="h-4 w-4 text-muted-foreground" /> Line Items
          </CardTitle>
          <CardDescription>
            {status === "draft" && invoice.eventOrderId
              ? "Lines tagged “Event Order” update automatically from this event's Event Order. Add packages or custom line items for anything else."
              : status === "draft"
                ? "Add packages from your catalog or enter custom line items."
                : revising
                  ? "Revision updates this invoice and the unpaid payment plan. Collected payments stay unchanged. Saving does not email the client."
                  : status === "void"
                  ? "This invoice was voided. Line items stay on the record."
                  : "Invoice is locked until you choose Revise invoice."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <InvoiceLineItemsEditor
            invoiceId={invoice.id}
            initialItems={invoice.lineItems}
            packages={packages}
            invoiceStatus={status}
            lineTypes={invoiceLineTypesForVenue(venue.commercialBookingPrefs)}
            defaultTaxPercent={venue.commercialBookingPrefs?.defaultTaxPercent ?? null}
            revisionMode={revising}
          />
        </CardContent>
      </Card>

      {/* Totals summary */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex justify-end">
            <dl className="space-y-2 text-sm min-w-64">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Subtotal</dt>
                <dd className="font-medium">{formatCurrency(invoice.subtotal)}</dd>
              </div>
              {invoice.discountAmount > 0 && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Discounts / Deposits</dt>
                  <dd className="font-medium text-success">−{formatCurrency(invoice.discountAmount)}</dd>
                </div>
              )}
              {invoice.taxAmount > 0 && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Taxable amount</dt>
                  <dd className="font-medium">{formatCurrency(taxableAmountBeforeTax(invoice.subtotal, invoice.discountAmount))}</dd>
                </div>
              )}
              {invoice.taxAmount > 0 && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Tax</dt>
                  <dd className="font-medium">{formatCurrency(invoice.taxAmount)}</dd>
                </div>
              )}
              <Separator />
              <div className="flex justify-between text-base font-semibold text-heading">
                <dt>Total</dt>
                <dd>{formatCurrency(invoice.total)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Balance Due</dt>
                {status === "void" ? (
                  <dd className="font-semibold text-muted-foreground">Voided</dd>
                ) : (
                  <dd className={`font-semibold ${invoice.balanceDue > 0 ? "text-destructive" : "text-success"}`}>
                    {formatCurrency(invoice.balanceDue)}
                  </dd>
                )}
              </div>
            </dl>
          </div>
        </CardContent>
      </Card>

      {/* Notes from your venue — suppress system booking-commitment metadata */}
      {invoice.notes && !isSystemBookingCommitmentNote(invoice.notes) && (
        <Card>
          <CardHeader><CardTitle className="text-base text-sm">{NOTES_FROM_YOUR_VENUE_LABEL}</CardTitle></CardHeader>
          <CardContent><p className="text-sm text-muted-foreground whitespace-pre-line">{invoice.notes}</p></CardContent>
        </Card>
      )}

      {/* Payment schedule CTAs — primary booking path is Invoice → Schedule */}
      {invoice.total > 0 && (
        <Card>
          <CardContent className="pt-6">
            {linkedScheduleId && scheduleLines && scheduleLines.length > 0 ? (
              <div className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-heading">Payment plan</p>
                    {planOverview ? (
                      <p className="text-xs text-muted-foreground">
                        {status === "void"
                          ? `${formatCurrency(planOverview.paidAmount)} recorded as paid · Nothing due`
                          : (
                            <>
                              {planOverview.paidInstallments} of {planOverview.totalInstallments} paid
                              {" · "}
                              {formatCurrency(planOverview.paidAmount)} paid
                              {" · "}
                              {formatCurrency(invoice.balanceDue)} remaining
                            </>
                          )}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Complete schedule for this booking. Preview shows what the client will receive. Send issues it and emails them — including a pay-now link when a payment is due now.
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!planHasActivity && status !== "void" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setEditingPlan(true)}
                      >
                        Edit payment plan
                      </Button>
                    )}
                  </div>
                </div>
                {planMismatch && status !== "void" && (
                  <PaymentPlanNeedsReview
                    previousTotal={scheduledTotal}
                    nextTotal={invoice.total}
                    canEdit={!planHasActivity}
                    refunded={(scheduleLines ?? []).some((line) => Number(line.refundedAmount ?? 0) > 0.009)}
                    onEdit={() => setEditingPlan(true)}
                  />
                )}
                {editingPlan && !planHasActivity ? (
                  <div className="rounded-lg border border-border p-4">
                    <PaymentPlanEditor
                      scheduleId={linkedScheduleId}
                      invoiceId={invoice.id}
                      invoiceTotal={invoice.total}
                      lines={scheduleLines}
                      timingCtx={scheduleTiming ?? {
                        eventDate: invoice.eventDate,
                        bookingDate: invoice.bookedAt,
                        executedAt: null,
                        today: venueToday(venue.timezone),
                      }}
                      commitLabel="Save payment plan"
                      onSaved={() => setEditingPlan(false)}
                    />
                  </div>
                ) : (
                <ul className="space-y-2 text-sm">
                  {scheduleLines.map((line, i) => {
                    const isPartial = line.status === "partially_paid" && line.paidAmount != null;
                    const settled = status === "paid" && invoice.balanceDue <= 0.009;
                    const nothingDue = (line.status === "pending" || line.status === "overdue") && (settled || status === "void" || !(line.amount > 0));
                    const closedByInvoice = settled && isPartial;
                    const kept = portalLineKept(line);
                    const remainingOnLine = isPartial
                      ? Math.max(0, Math.round((line.amount - Number(line.paidAmount)) * 100) / 100)
                      : null;
                    return (
                    <li
                      key={`${line.label}-${i}`}
                      className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/40 pb-2 last:border-0 last:pb-0"
                    >
                      <div>
                        <p className="font-medium text-foreground">{line.label}</p>
                        <p className="text-xs text-muted-foreground">
                          {line.dueDate
                            ? new Date(line.dueDate + "T12:00:00").toLocaleDateString("en-US", {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                              })
                            : "No due date"}
                          {" · "}
                          {nothingDue ? <span>Nothing due</span> : (
                            <span className="capitalize">{(closedByInvoice ? "paid" : line.status).replace(/_/g, " ")}</span>
                          )}
                          {isPartial ? (
                            <>
                              {" · "}
                              {formatCurrency(Number(line.paidAmount))} received
                            </>
                          ) : null}
                          {line.status === "partially_refunded" ? (
                            <>
                              {" · "}
                              {formatCurrency(Number(line.refundedAmount ?? 0))} refunded
                            </>
                          ) : null}
                        </p>
                      </div>
                      <p className="text-right font-semibold text-heading">
                        {(() => {
                          if (closedByInvoice) return formatCurrency(Number(line.paidAmount));
                          if (kept != null) return `${formatCurrency(kept)} kept`;
                          if (status === "void" && (line.status === "pending" || line.status === "overdue" || line.status === "partially_paid")) {
                            return "—";
                          }
                          const open = line.status === "pending" || line.status === "overdue" || line.status === "partially_paid";
                          const stillDue = isPartial && remainingOnLine != null ? remainingOnLine : line.amount;
                          const shown = open ? Math.min(stillDue, Math.max(0, invoice.balanceDue)) : line.amount;
                          if (open && shown + 0.009 < line.amount) {
                            return (
                              <>
                                <span className="block">{formatCurrency(shown)} due</span>
                                <span className="block text-xs font-normal text-muted-foreground">
                                  of {formatCurrency(line.amount)}
                                </span>
                              </>
                            );
                          }
                          return formatCurrency(line.amount);
                        })()}
                      </p>
                    </li>
                    );
                  })}
                </ul>
                )}
              </div>
            ) : status === "void" ? (
              <p className="text-sm text-muted-foreground">This invoice was voided. No payment schedule is open.</p>
            ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-heading">
                  {continueToSchedule
                    ? "This invoice is ready — continue your payment schedule"
                    : "Create a payment schedule from this invoice"}
                </p>
                <p className="text-xs text-muted-foreground">
                  A payment schedule is the installment plan for this booking. Amounts come from this invoice
                  total ({formatCurrency(invoice.total)}); due dates come from the Event date when you use a starter.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                render={<Link href={continueToSchedule ?? `/payments/new?invoiceId=${invoice.id}`} />}
              >
                {continueToSchedule ? "Continue to payment schedule →" : "Create payment schedule →"}
              </Button>
            </div>
            )}
          </CardContent>
        </Card>
      )}
      {status === "draft" && invoice.total <= 0 && (
        <Card>
          <CardContent className="pt-6 space-y-1">
            <p className="text-sm font-medium text-heading">Add an amount before creating a payment schedule</p>
            <p className="text-xs text-muted-foreground">
              This draft is at $0. Add line items or a package above. Once the total is greater than $0,
              {continueToSchedule
                ? " you can continue back to the payment schedule you started."
                : " you can create a payment schedule from this invoice."}
            </p>
            {continueToSchedule && (
              <p className="text-[11px] text-muted-foreground pt-1">
                We&apos;ll keep your place — after you add the amount, use{" "}
                <span className="font-medium text-foreground">Continue to payment schedule</span> on this page.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Work Package D8 — invoice_activities was already recorded (status
          changes, sends) but never rendered anywhere; this is now the fifth
          of five Business Asset detail pages to show it, matching Contract/
          Event Order/Brochure/Questionnaire. */}
      {invoice.activities.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Activity</CardTitle></CardHeader>
          <CardContent><ActivityTimeline activities={invoice.activities} /></CardContent>
        </Card>
      )}

      <ArtifactReviewOverlay
        open={previewOpen}
        eyebrow="Customer-facing invoice and payment plan"
        title={humanTitle}
        onBack={() => setPreviewOpen(false)}
        primary={
          invoice.clientId && status !== "void" && linkedScheduleId && !paymentRequestSent ? (
            <Button
              type="button"
              size="sm"
              disabled={emailPending || planMismatch}
              onClick={() => {
                setPreviewOpen(false);
                openSendReview();
              }}
              data-testid="preview-send-invoice-and-payment-plan"
            >
              Send to Client
            </Button>
          ) : undefined
        }
      >
        <div className="bg-white py-8">
          <InvoicePrintDocument
            invoice={invoice}
            venue={venue}
            amountDueNow={amountDueNow}
            paidToDateOverride={paidToDate}
            cancelledPlanAmount={cancelledPlanAmount}
            scheduleLines={scheduleLines}
            paymentInstructions={scheduleNotes ?? invoice.notes}
            venuePaymentInstructions={
              venue.commercialBookingPrefs?.clientPaymentInstructions ?? null
            }
          />
        </div>
      </ArtifactReviewOverlay>

      <ArtifactReviewOverlay
        open={sendOpen}
        eyebrow="Invoice and payment plan"
        title="Preview and send"
        onBack={() => setSendOpen(false)}
        primary={
          <Button
            type="button"
            size="sm"
            disabled={emailPending || sendLock}
            onClick={sendInvoiceAndPaymentPlan}
            data-testid="confirm-send-invoice-and-payment-plan"
          >
            {emailPending || sendLock
              ? "Sending…"
              : emailConfigured
                ? "Send"
                : "Open in email"}
          </Button>
        }
      >
        <div className="space-y-4">
          {sendPreview && (
            <p className="mx-auto max-w-3xl text-sm text-muted-foreground px-4">
              {sendPreview.payableNow
                ? sendPreview.onlinePaymentsReady
                  ? `This sends to ${sendPreview.recipient} with a link to view the invoice and payment plan. When an installment is due, they can pay ${sendPreview.amountDueNow} from that page. The client does not need a planning portal invitation.`
                  : `This sends to ${sendPreview.recipient} with a link to view the invoice and payment plan. ${sendPreview.amountDueNow} is due now. That page shows how to pay. The client does not need a planning portal invitation.`
                : `This sends to ${sendPreview.recipient} with a link to view the invoice and payment plan. Nothing is presented as payable now.`}
            </p>
          )}
          <div className="bg-white py-8">
            <InvoicePrintDocument
              invoice={invoice}
              venue={venue}
              amountDueNow={amountDueNow}
              paidToDateOverride={paidToDate}
              cancelledPlanAmount={cancelledPlanAmount}
              scheduleLines={scheduleLines}
              paymentInstructions={scheduleNotes ?? invoice.notes}
              venuePaymentInstructions={
                venue.commercialBookingPrefs?.clientPaymentInstructions ?? null
              }
            />
          </div>
        </div>
      </ArtifactReviewOverlay>

      <ArtifactReviewOverlay
        open={revisedSendOpen}
        eyebrow="Revised invoice and payment plan"
        title="Preview and send revision"
        onBack={() => setRevisedSendOpen(false)}
        primary={
          <Button
            type="button"
            size="sm"
            disabled={emailPending || sendLock}
            onClick={sendRevisedInvoiceAndPaymentPlan}
            data-testid="confirm-send-revised-invoice"
          >
            {emailPending || sendLock ? "Sending…" : "Send"}
          </Button>
        }
      >
        <div className="space-y-4">
          {sendPreview && (
            <p className="mx-auto max-w-3xl text-sm text-muted-foreground px-4">
              This sends the revised invoice to {sendPreview.recipient}. Saving the revision did not email the client. The signed contract stays unchanged.
            </p>
          )}
          <div className="bg-white py-8">
            <InvoicePrintDocument
              invoice={invoice}
              venue={venue}
              amountDueNow={amountDueNow}
              paidToDateOverride={paidToDate}
              cancelledPlanAmount={cancelledPlanAmount}
              scheduleLines={scheduleLines}
              paymentInstructions={scheduleNotes ?? invoice.notes}
              venuePaymentInstructions={
                venue.commercialBookingPrefs?.clientPaymentInstructions ?? null
              }
            />
          </div>
        </div>
      </ArtifactReviewOverlay>
    </div>
  );
}
