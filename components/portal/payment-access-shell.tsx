"use client";

/**
 * Pre-portal Invoice & Payment Plan experience for access_level=financial.
 * Same token/client/invoice SoT as the full portal — no temporary records.
 * Not the normal couple planning workspace.
 *
 * When the URL includes ?item=<payment_line_item_id>, Pay is bound to that
 * installment. It must NOT silently substitute invoice.balance_due or the
 * next unpaid line after a prior installment was paid.
 */

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { AutopayControls, AutopayOptIn, AutopayReplaceReturn, type PortalAutopayRow } from "@/components/portal/autopay-controls";
import {
  isInstallmentCurrentlyDue,
  linesNotInFlight,
  pickNextOpenPaymentLine,
  resolveAmountDueNow,
} from "@/lib/invoices/amount-due-now";
import { checkoutReturnLines, remainingBalanceLine } from "@/lib/payments/split-installment";
import { creditCardChargePreview } from "@/lib/payments/method-fees";
import {
  parseCheckoutReturnQuery,
  resolveCheckoutNotice,
} from "@/lib/portal/checkout-return-notice";
import { formatCurrency } from "@/lib/invoices/constants";
import { isNothingDueLine, portalLineKept, portalLineNote } from "@/lib/portal/payment-line-display";
import { CardPaymentForm } from "@/components/portal/card-payment-form";
import { BankVerificationNotice, type PortalBankVerification } from "@/components/portal/bank-verification-notice";
import { invoiceHumanLabel } from "@/lib/invoices/display-name";
import type { PortalContext } from "@/lib/portal/types";

function portalListInvoiceTitle(
  invoice: { displayName?: string | null; invoiceNumber?: string | null } | undefined,
  scheduleTitle?: string | null,
): string {
  const name = invoice?.displayName?.trim();
  if (name && name !== "Invoice") return name;
  return invoice?.invoiceNumber || scheduleTitle || "Invoice";
}

type ScheduleLine = {
  id: string;
  label: string | null;
  amount: number;
  status: string;
  obligationKind: string | null;
  paidAmount: number | null;
  paidAt?: string | null;
  refundedAmount?: number | null;
  dueDate?: string | null;
  sortOrder?: number;
  paymentMethod?: string | null;
  methodFeeAmount?: number | null;
  methodFeeTaxAmount?: number | null;
  methodFeeKind?: string | null;
  bankVerification?: PortalBankVerification | null;
};

type SchedulePayload = {
  schedules: Array<{
    id: string;
    invoiceId: string | null;
    title: string | null;
    totalAmount: number;
    lineItems: ScheduleLine[];
  }>;
  invoices?: Array<{
    id: string;
    invoiceNumber: string;
    displayName?: string | null;
    total: number;
    balanceDue: number;
    dueDate?: string | null;
    status?: string;
    taxRatePercent?: number | null;
  }>;
  /** False when venue Stripe Connect is missing/not chargeable — Pay must not look actionable. */
  onlinePaymentsReady?: boolean;
  /** Venue-local calendar date for amount-due-now gating. */
  businessToday?: string | null;
  /** Offline/manual methods from Venue Payment Collection Preferences. */
  offlinePaymentMethods?: Array<{ value: string; label: string }>;
  acceptsBankTransfer?: boolean;
  /** Client-facing payment instructions from venue prefs. */
  offlinePaymentInstructions?: string | null;
  autopayOffered?: boolean;
  autopay?: PortalAutopayRow[];
  cardFee?: { enabled?: boolean; percent?: number | null };
  feeTaxable?: boolean;
  coupleWorkspaceReady?: boolean;
  coupleInvitationSent?: boolean;
};

function isClosed(status: string): boolean {
  return status === "paid" || status === "waived";
}

function formatDue(dueDate: string | null | undefined): string {
  if (!dueDate) return "Date TBD";
  return new Date(dueDate + "T12:00:00").toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function clientDisplayName(context: PortalContext): string {
  const a = [context.client.firstName, context.client.lastName].filter(Boolean).join(" ").trim();
  const b = [context.client.partnerFirstName, context.client.partnerLastName]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (a && b) return `${a} & ${b}`;
  return a || b || "Client";
}

export function PaymentAccessShell({
  token,
  context,
}: {
  token: string;
  context: PortalContext;
}) {
  const searchParams = useSearchParams();
  const paymentState = searchParams.get("payment");
  const requestedItemId = searchParams.get("item");
  const requestedInvoiceId = searchParams.get("invoice");
  const checkoutReturn = parseCheckoutReturnQuery(paymentState);
  const [loading, setLoading] = React.useState(true);
  const [paying, setPaying] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [data, setData] = React.useState<SchedulePayload | null>(null);
  const [enrollAutopay, setEnrollAutopay] = React.useState(false);
  const [payingByCard, setPayingByCard] = React.useState(false);
  const [replaceError, setReplaceError] = React.useState<string | null>(null);
  const [canceledVerification, setCanceledVerification] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    let attempts = 0;

    async function load() {
      try {
        const res = await fetch(`/api/portal/payments?token=${encodeURIComponent(token)}`);
        const payload = (await res.json()) as SchedulePayload;
        if (cancelled) return;
        setData(payload);
        setLoading(false);

        // After Stripe redirect, webhook may land a moment after the page.
        // Refetch briefly so confirmation shows paid + remaining from SoT.
        if (paymentState === "success") {
          const lines = (payload.schedules ?? []).flatMap((row) => row.lineItems ?? []);
          const target = requestedItemId
            ? lines.find((l) => l.id === requestedItemId)
            : pickNextOpenPaymentLine(
                lines.map((l) => ({
                  ...l,
                  dueDate: l.dueDate ?? null,
                  label: l.label ?? undefined,
                })),
              );
          const stillOpen = target
            ? !isClosed(target.status)
            : lines.some((l) => !isClosed(l.status));
          const stillProcessing = target?.status === "processing" || lines.some((l) => l.status === "processing");
          if ((stillOpen || stillProcessing) && attempts < (stillProcessing ? 40 : 6)) {
            attempts += 1;
            window.setTimeout(() => {
              if (!cancelled) void load();
            }, 1500);
          }
        }
      } catch {
        if (!cancelled) {
          setError("Could not load your payment details.");
          setLoading(false);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [token, paymentState, requestedItemId]);

  const schedules = (data?.schedules ?? []).filter((row) =>
    requestedInvoiceId ? row.invoiceId === requestedInvoiceId : true,
  );
  const schedule = requestedItemId
    ? schedules.find((row) => row.lineItems.some((line) => line.id === requestedItemId)) ?? null
    : schedules.length === 1
      ? schedules[0] ?? null
      : null;
  const lines = schedule?.lineItems ?? [];
  const showInvoiceList = !requestedItemId && !requestedInvoiceId && schedules.length > 1;
  const checkoutNotice = resolveCheckoutNotice({
    checkoutReturn,
    lineItems: loading
      ? null
      : (requestedItemId
          ? checkoutReturnLines(requestedItemId, lines)
          : lines
        ).map((line) => ({
          id: line.id,
          status: line.status,
          amount: line.amount,
          paidAmount: line.paidAmount,
          paidAt: line.paidAt ?? null,
          refundedAmount: line.refundedAmount ?? null,
        })),
    baseline: null,
  });

  const boundLine = requestedItemId
    ? lines.find((l) => l.id === requestedItemId) ?? null
    : null;
  const boundMissing = Boolean(requestedItemId) && data != null && !boundLine;

  // Without a chosen schedule, only name an invoice when there is no doubt which one it is.
  const invoice = data?.invoices?.find((i) => i.id === (schedule?.invoiceId ?? requestedInvoiceId))
    ?? (!schedule && !requestedItemId && !requestedInvoiceId && data?.invoices?.length === 1 ? data.invoices[0] : null);
  const paidTotal = lines.reduce((sum, l) => {
    if (l.status !== "paid" && l.status !== "partially_paid" && l.status !== "partially_refunded" && l.status !== "refunded") {
      return sum;
    }
    const paid = Number(l.paidAmount) || (l.status === "paid" ? l.amount : 0);
    return sum + Math.max(0, paid - Number(l.refundedAmount ?? 0));
  }, 0);
  const remaining = Math.max(0, (schedule?.totalAmount ?? 0) - paidTotal);
  const balanceDue = invoice?.balanceDue ?? remaining;
  const contractedTotal = invoice?.total ?? schedule?.totalAmount ?? 0;
  const overpaid = Math.max(0, Math.round((paidTotal - contractedTotal) * 100) / 100);

  const mappedLines = lines.map((l) => ({
    amount: l.amount,
    paidAmount: l.paidAmount,
    dueDate: l.dueDate ?? null,
    status: l.status,
    label: l.label ?? undefined,
    obligationKind: l.obligationKind,
    sortOrder: l.sortOrder,
    id: l.id,
  }));

  // Voided or hidden invoices are not sent to this page, so an old link has nothing to show.
  const requestedInvoiceUnavailable = Boolean(
    data && requestedInvoiceId && !schedule && !data.invoices?.some((i) => i.id === requestedInvoiceId),
  );

  // Bound link → that obligation only when it is actually due (if still open and not already debiting).
  // A future installment stays scheduled. The invoice list link must not turn it into "due now".
  // Unbound → amount-due-now (venue business day), never a future installment.
  let payableLine: ScheduleLine | null = null;
  // A typed-in bank account still waiting for its test deposits: no second way to pay that installment.
  const verifyingLine = boundLine
    ? (boundLine.bankVerification ? boundLine : null)
    : lines.find((l) => l.bankVerification) ?? null;
  const boundCurrentlyDue = Boolean(
    boundLine
    && data?.businessToday
    && isInstallmentCurrentlyDue(boundLine.dueDate ?? null, data.businessToday),
  );
  if (
    boundLine
    && boundCurrentlyDue
    && !isClosed(boundLine.status)
    && boundLine.status !== "processing"
    && !boundLine.bankVerification
    && Number(boundLine.amount) > 0
  ) {
    payableLine = boundLine;
  } else if (!requestedItemId && data?.businessToday) {
    // A bank payment in flight must not hide another installment that is due.
    const collectibleLines = linesNotInFlight(mappedLines)
      .filter((line) => !lines.find((l) => l.id === line.id)?.bankVerification);
    const due = resolveAmountDueNow({
      balanceDue,
      scheduleLines: collectibleLines,
      today: data.businessToday,
    });
    if (due.kind === "next_installment") {
      const open = pickNextOpenPaymentLine(collectibleLines);
      payableLine = open ? lines.find((l) => l.id === open.id) ?? null : null;
    }
  }

  const earlyPayLine = !payableLine && !requestedItemId && data?.businessToday
    ? (() => {
        const collectibleLines = linesNotInFlight(mappedLines)
          .filter((line) => !lines.find((l) => l.id === line.id)?.bankVerification);
        const open = pickNextOpenPaymentLine(collectibleLines);
        if (!open || isInstallmentCurrentlyDue(open.dueDate ?? null, data.businessToday)) return null;
        return lines.find((l) => l.id === open.id) ?? null;
      })()
    : null;
  const earlyPayAmount = earlyPayLine
    ? Math.min(
        earlyPayLine.status === "partially_paid"
          ? Math.max(0, Number(earlyPayLine.amount) - Number(earlyPayLine.paidAmount ?? 0))
          : Number(earlyPayLine.amount),
        Math.max(0, balanceDue),
      )
    : 0;

  const boundAlreadyPaid = Boolean(boundLine && isClosed(boundLine.status));
  // Checkout can return success before the bank debit starts (microdeposit
  // verification) or while the webhook is still in flight. Ledger amounts stay
  // authoritative until the line is paid or processing.
  const bankPaymentProcessing =
    checkoutNotice === "processing" ||
    boundLine?.status === "processing" ||
    (!requestedItemId && lines.some((line) => line.status === "processing"));
  const invoiceVoided = invoice?.status === "void";
  if (invoiceVoided) payableLine = null;
  const payableAmount = payableLine
    ? Math.min(
        payableLine.status === "partially_paid"
          ? Math.max(0, Number(payableLine.amount) - Number(payableLine.paidAmount ?? 0))
          : Number(payableLine.amount),
        Math.max(0, balanceDue),
      )
    : 0;
  const displayRemaining = invoiceVoided ? 0 : balanceDue;
  const invoiceLabel = invoiceHumanLabel({
    displayName: invoice?.displayName ?? schedule?.title,
    invoiceNumber: invoice?.invoiceNumber ?? "Invoice",
  });
  const onlinePaymentsReady = data?.onlinePaymentsReady === true;
  const canPayOnline = Boolean(payableLine) && onlinePaymentsReady && !boundMissing;
  const autopayOffered = data?.autopayOffered === true;
  const scheduleId = schedule?.id ?? null;
  const brand = context.venue.primaryColor || "#5D6F5D";
  const coupleName = clientDisplayName(context);
  const eventDateLabel = context.event?.eventDate
    ? formatDue(context.event.eventDate)
    : null;
  const cardFeePercent =
    data?.cardFee?.enabled && data.cardFee.percent != null && data.cardFee.percent > 0
      ? data.cardFee.percent
      : null;
  const feeOn = cardFeePercent != null && payableAmount > 0;
  const earlyFeeOn = cardFeePercent != null && earlyPayAmount > 0;
  const { feeTaxAmount } = creditCardChargePreview(
    payableAmount,
    feeOn ? cardFeePercent : null,
    data?.feeTaxable === true ? invoice?.taxRatePercent ?? null : null,
  );
  const { feeTaxAmount: earlyFeeTaxAmount } = creditCardChargePreview(
    earlyPayAmount,
    earlyFeeOn ? cardFeePercent : null,
    data?.feeTaxable === true ? invoice?.taxRatePercent ?? null : null,
  );

  async function payEarly(itemId: string, choice: "debit_or_prepaid" | "bank_transfer" = "debit_or_prepaid") {
    if (!onlinePaymentsReady) return;
    if (earlyFeeOn && choice !== "bank_transfer") {
      setError(null);
      setPayingByCard(true);
      return;
    }
    setPaying(true);
    setError(null);
    try {
      const res = await fetch("/api/portal/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, itemId, enrollAutopay, cardChoice: choice }),
      });
      const json = (await res.json()) as { checkoutUrl?: string; error?: string };
      if (!res.ok || !json.checkoutUrl) {
        setError(json.error ?? "Could not start checkout.");
        setPaying(false);
        return;
      }
      window.location.href = json.checkoutUrl;
    } catch {
      setError("Could not start checkout.");
      setPaying(false);
    }
  }

  async function payNow(choice: "debit_or_prepaid" | "bank_transfer") {
    if (!payableLine || !onlinePaymentsReady || !(payableAmount > 0)) return;
    setPaying(true);
    setError(null);
    try {
      const res = await fetch("/api/portal/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, itemId: payableLine.id, enrollAutopay, cardChoice: choice }),
      });
      const json = (await res.json()) as { checkoutUrl?: string; error?: string; message?: string };
      if (!res.ok || !json.checkoutUrl) {
        setError(json.error ?? json.message ?? "Could not start checkout.");
        setPaying(false);
        return;
      }
      window.location.href = json.checkoutUrl;
    } catch {
      setError("Could not start checkout.");
      setPaying(false);
    }
  }

  const invoiceSettled = displayRemaining <= 0.009;
  const confirmed =
    !invoiceVoided && (
      boundAlreadyPaid ||
      checkoutNotice === "confirmed" ||
      (payableLine == null && paidTotal > 0 && invoiceSettled && !requestedItemId && checkoutReturn !== "success")
    );
  const nothingDueNow = !invoiceVoided && !confirmed && payableLine == null && paidTotal > 0 && !invoiceSettled;

  return (
    <div className="min-h-screen bg-[#F7F5F1] text-foreground">
      <header
        className="px-4 py-8 text-white"
        style={{ backgroundColor: brand }}
        data-testid="invoice-payment-plan-header"
      >
        <div className="mx-auto flex max-w-2xl items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            {context.venue.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={context.venue.logoUrl}
                alt={context.venue.name}
                className="h-12 w-12 rounded-lg object-contain"
                style={{ background: "rgba(255,255,255,0.15)" }}
              />
            ) : null}
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest opacity-80">
                Invoice &amp; Payment Plan
              </p>
              <h1 className="mt-1 font-heading text-2xl font-semibold">{context.venue.name}</h1>
            </div>
          </div>
          <div className="text-right">
            <p className="text-lg font-semibold tracking-wide">
              {invoice?.invoiceNumber ?? ""}
            </p>
            <p className="text-sm opacity-80">{invoiceLabel}</p>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-8">
        <AutopayReplaceReturn token={token} onError={setReplaceError} onChanged={() => {
          void fetch(`/api/portal/payments?token=${encodeURIComponent(token)}`)
            .then((res) => res.json())
            .then((payload: SchedulePayload) => setData(payload));
        }} />
        {replaceError ? (
          <p className="mb-4 text-sm text-destructive">{replaceError}</p>
        ) : null}
        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : showInvoiceList ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">Choose an invoice to open.</p>
            {schedules.map((row) => {
              const rowInvoice = data?.invoices?.find((item) => item.id === row.invoiceId);
              const rowPaid = row.lineItems.reduce((sum, line) => {
                if (line.status !== "paid" && line.status !== "partially_paid" && line.status !== "partially_refunded" && line.status !== "refunded") {
                  return sum;
                }
                const paid = Number(line.paidAmount) || (line.status === "paid" ? line.amount : 0);
                return sum + Math.max(0, paid - Number(line.refundedAmount ?? 0));
              }, 0);
              const rowOverpaid = Math.max(0, Math.round((rowPaid - Number(rowInvoice?.total ?? row.totalAmount)) * 100) / 100);
              const rowLines = row.lineItems.map((line) => ({
                ...line,
                dueDate: line.dueDate ?? null,
                label: line.label ?? undefined,
              }));
              const next = pickNextOpenPaymentLine(rowLines);
              const dueWhileProcessing = next?.status === "processing"
                ? pickNextOpenPaymentLine(linesNotInFlight(rowLines))
                : null;
              const open = dueWhileProcessing && data?.businessToday
                && isInstallmentCurrentlyDue(dueWhileProcessing.dueDate, data.businessToday)
                ? dueWhileProcessing
                : next;
              const openIsDue = Boolean(
                open
                && data?.businessToday
                && isInstallmentCurrentlyDue(open.dueDate ?? null, data.businessToday),
              );
              const invoiceHref = `/p/${token}?invoice=${encodeURIComponent(row.invoiceId ?? "")}${
                openIsDue && open ? `&item=${encodeURIComponent(open.id)}` : ""
              }`;
              return (
                <div key={row.id} className="rounded-2xl border border-border bg-white p-5 shadow-sm">
                  <p className="text-sm font-semibold text-heading">
                    {portalListInvoiceTitle(rowInvoice, row.title)}
                  </p>
                  {rowInvoice?.invoiceNumber && portalListInvoiceTitle(rowInvoice, row.title) !== rowInvoice.invoiceNumber ? (
                    <p className="mt-1 text-xs text-muted-foreground">{rowInvoice.invoiceNumber}</p>
                  ) : null}
                  <p className="mt-1 text-sm text-muted-foreground">
                    {rowInvoice?.status === "void"
                      ? "This invoice was voided. Nothing is due."
                      : `Balance ${formatCurrency(rowInvoice?.balanceDue ?? 0)}`}
                  </p>
                  {rowOverpaid > 0 ? (
                    <p className="mt-1 text-sm font-medium text-heading">
                      Overpaid {formatCurrency(rowOverpaid)}
                    </p>
                  ) : null}
                  {rowInvoice?.status === "void" ? (
                    <p className="mt-2 text-sm text-muted-foreground">Nothing is due on this invoice.</p>
                  ) : open ? (
                    <a
                      className="mt-3 inline-flex text-sm font-medium underline"
                      href={invoiceHref}
                    >
                      {onlinePaymentsReady && openIsDue ? "View and pay" : "View invoice"}
                    </a>
                  ) : rowOverpaid > 0 ? (
                    <p className="mt-2 text-sm text-muted-foreground">This invoice is overpaid. Nothing more is due.</p>
                  ) : (
                    <p className="mt-2 text-sm text-muted-foreground">Nothing is due on this invoice.</p>
                  )}
                </div>
              );
            })}
          </div>
        ) : requestedInvoiceUnavailable ? (
          <div className="space-y-4 rounded-2xl border border-border bg-white p-6 shadow-sm">
            <p className="text-sm font-semibold text-heading">This invoice is not available</p>
            <p className="text-sm text-muted-foreground">
              There is nothing to pay on it. Please contact {context.venue.name} if you were expecting an
              invoice here.
            </p>
          </div>
        ) : boundMissing ? (
          <div className="space-y-4 rounded-2xl border border-border bg-white p-6 shadow-sm">
            <p className="text-sm font-semibold text-heading">This payment link is not valid</p>
            <p className="text-sm text-muted-foreground">
              The requested payment could not be found. Please contact {context.venue.name} for a new
              payment link.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="rounded-2xl border border-border bg-white p-6 shadow-sm">
              <p className="text-sm text-muted-foreground">Prepared for</p>
              <p className="text-lg font-semibold text-heading">{coupleName}</p>
              {eventDateLabel ? (
                <p className="mt-1 text-sm text-muted-foreground">
                  {context.event?.name ? `${context.event.name} · ` : ""}
                  {eventDateLabel}
                </p>
              ) : null}

              {invoiceVoided ? (
                <p className="mt-4 text-sm font-medium text-heading" data-testid="portal-invoice-voided">
                  This invoice was voided. Nothing is due.
                </p>
              ) : null}
              {invoiceVoided ? lines.filter((line) => (line.status === "paid" || line.status === "partially_refunded") && line.paidAt).map((line) => {
                const kept = Math.max(0, Number(line.paidAmount ?? line.amount) - Number(line.refundedAmount ?? 0));
                const fee = Number(line.methodFeeAmount ?? 0);
                const feeTax = Number(line.methodFeeTaxAmount ?? 0);
                if (!(kept > 0.009)) return null;
                return (
                  <div key={`void-receipt-${line.id}`} className="mt-3 rounded-xl bg-muted/40 p-3 text-sm">
                    <p className="font-medium text-heading">Receipt · {line.label || "Payment"}</p>
                    <p className="text-muted-foreground">
                      {formatCurrency(kept)} received
                      {fee > 0 ? ` · card fee ${formatCurrency(fee)}` : ""}
                      {feeTax > 0 ? ` · fee tax ${formatCurrency(feeTax)}` : ""}
                      {fee > 0 ? ` · charged ${formatCurrency(kept + fee + feeTax)}` : ""}
                    </p>
                  </div>
                );
              }) : null}

              <div className="mt-6 grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl bg-muted/40 p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    Total contracted
                  </p>
                  <p className="mt-1 text-base font-semibold text-heading">
                    {formatCurrency(contractedTotal)}
                  </p>
                </div>
                <div className="rounded-xl bg-muted/40 p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    Paid to date
                  </p>
                  <p className="mt-1 text-base font-semibold text-heading">
                    {formatCurrency(paidTotal)}
                  </p>
                </div>
                <div className="rounded-xl bg-muted/40 p-3">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    Balance remaining
                  </p>
                  <p className="mt-1 text-base font-semibold text-heading">
                    {formatCurrency(displayRemaining)}
                  </p>
                </div>
                {overpaid > 0 ? (
                  <div className="rounded-xl bg-muted/40 p-3">
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">
                      Overpaid
                    </p>
                    <p className="mt-1 text-base font-semibold text-heading">
                      {formatCurrency(overpaid)}
                    </p>
                  </div>
                ) : null}
              </div>
            </div>

            {verifyingLine?.bankVerification ? (
              <BankVerificationNotice
                token={token}
                itemId={verifyingLine.id}
                label={verifyingLine.label || "this payment"}
                amountLabel={formatCurrency(
                  Math.min(
                    verifyingLine.status === "partially_paid"
                      ? Math.max(0, Number(verifyingLine.amount) - Number(verifyingLine.paidAmount ?? 0))
                      : Number(verifyingLine.amount),
                    Math.max(0, balanceDue),
                  ),
                )}
                verification={verifyingLine.bankVerification}
                onChanged={async () => {
                  const res = await fetch(`/api/portal/payments?token=${encodeURIComponent(token)}`);
                  setData((await res.json()) as SchedulePayload);
                  setCanceledVerification(true);
                }}
              />
            ) : checkoutNotice === "confirming" && !canceledVerification ? (
              <div className="space-y-2 rounded-2xl border border-border bg-white p-6 shadow-sm">
                <p className="text-sm font-semibold text-heading">Confirming your payment</p>
                <p className="text-sm text-muted-foreground">
                  Checkout finished. Your balance updates when the payment is confirmed.
                </p>
              </div>
            ) : bankPaymentProcessing ? (
              <div className="space-y-2 rounded-2xl border border-border bg-white p-6 shadow-sm">
                <p className="text-sm font-semibold text-heading">Payment processing</p>
                <p className="text-sm text-muted-foreground">
                  Your bank payment is processing. It is not marked paid until it clears.
                </p>
              </div>
            ) : null}

            {(checkoutNotice === "confirming" && !verifyingLine && !canceledVerification)
              || (bankPaymentProcessing && !payableLine)
              || (verifyingLine && !payableLine) ? null : confirmed ? (
              <div className="space-y-4 rounded-2xl border border-border bg-white p-6 shadow-sm">
                <p className="text-sm font-semibold text-emerald-700">Payment received</p>
                <p className="text-sm text-muted-foreground">
                  {boundAlreadyPaid
                    ? `Thank you — ${formatCurrency(Number(boundLine!.amount) + Number(remainingBalanceLine(boundLine!, lines.filter((line) => isClosed(line.status)))?.amount ?? 0))} for ${boundLine!.label || "this payment"} has already been received.`
                    : "Thank you — your payment has been received."}
                </p>
                {lines.filter((line) => (line.status === "paid" || line.status === "partially_refunded") && line.paidAt).map((line) => {
                  const kept = Math.max(0, Number(line.paidAmount ?? line.amount) - Number(line.refundedAmount ?? 0));
                  const fee = Number(line.methodFeeAmount ?? 0);
                  const feeTax = Number(line.methodFeeTaxAmount ?? 0);
                  return (
                    <div key={`receipt-${line.id}`} className="rounded-xl bg-muted/40 p-3 text-sm">
                      <p className="font-medium text-heading">Receipt · {line.label || "Payment"}</p>
                      <p className="text-muted-foreground">
                        {formatCurrency(kept)} received
                        {fee > 0 ? ` · card fee ${formatCurrency(fee)}` : ""}
                        {feeTax > 0 ? ` · fee tax ${formatCurrency(feeTax)}` : ""}
                        {fee > 0 ? ` · charged ${formatCurrency(kept + fee + feeTax)}` : ""}
                      </p>
                    </div>
                  );
                })}
                <div className="rounded-xl bg-muted/40 p-4 text-sm text-muted-foreground">
                  <p className="font-medium text-heading">What&apos;s next?</p>
                  <p className="mt-1">
                    {data?.coupleWorkspaceReady
                      ? "Your client workspace is ready."
                      : data?.coupleInvitationSent
                        ? "Your venue has sent an invitation to your client workspace."
                        : "Your venue is completing your booking setup. You'll receive an invitation when your client workspace is ready."}
                  </p>
                </div>
              </div>
            ) : nothingDueNow ? (
              <div className="space-y-3 rounded-2xl border border-border bg-white p-6 shadow-sm">
                <p className="text-sm font-semibold text-heading">Nothing is due right now</p>
                <p className="text-sm text-muted-foreground">
                  {formatCurrency(paidTotal)} has been received. {formatCurrency(displayRemaining)} remains on the payment plan.
                </p>
                {lines.filter((line) => (line.status === "paid" || line.status === "partially_refunded") && line.paidAt).map((line) => {
                  const kept = Math.max(0, Number(line.paidAmount ?? line.amount) - Number(line.refundedAmount ?? 0));
                  const fee = Number(line.methodFeeAmount ?? 0);
                  const feeTax = Number(line.methodFeeTaxAmount ?? 0);
                  return (
                    <div key={line.id} className="rounded-xl bg-muted/40 p-3 text-sm">
                      <p className="font-medium text-heading">Receipt · {line.label || "Payment"}</p>
                      <p className="text-muted-foreground">
                        {formatCurrency(kept)} received
                        {fee > 0 ? ` · card fee ${formatCurrency(fee)}` : ""}
                        {feeTax > 0 ? ` · fee tax ${formatCurrency(feeTax)}` : ""}
                        {fee > 0 ? ` · charged ${formatCurrency(kept + fee + feeTax)}` : ""}
                      </p>
                    </div>
                  );
                })}
                {error && <p className="text-sm text-destructive">{error}</p>}
                {earlyPayLine && earlyPayAmount > 0 ? (
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">
                      {earlyPayLine.label || "Next payment"} is due {earlyPayLine.dueDate ? formatDue(earlyPayLine.dueDate) : "later"}. You can pay it early.
                    </p>
                    {onlinePaymentsReady ? (
                      earlyFeeOn && payingByCard ? (
                        <CardPaymentForm
                          key={earlyPayLine.id}
                          token={token}
                          itemId={earlyPayLine.id}
                          enrollAutopay={enrollAutopay}
                          brand={brand}
                          onCancel={() => setPayingByCard(false)}
                        />
                      ) : earlyFeeOn ? (
                        <div className="space-y-2">
                          <p className="text-sm text-muted-foreground">
                            Credit cards include a {cardFeePercent}% fee.{" "}
                            {data?.acceptsBankTransfer
                              ? "Debit cards, prepaid cards, and bank transfers do not."
                              : "Debit and prepaid cards do not."}
                            {earlyFeeTaxAmount > 0
                              ? ` Tax on the card fee is ${formatCurrency(earlyFeeTaxAmount)}.`
                              : ""}
                            {" "}You&apos;ll see your total before you pay.
                          </p>
                          <Button
                            type="button"
                            onClick={() => {
                              void payEarly(earlyPayLine.id);
                            }}
                            disabled={paying}
                            data-testid="invoice-pay-early"
                          >
                            Pay {formatCurrency(earlyPayAmount)} early
                          </Button>
                          {data?.acceptsBankTransfer ? (
                            <Button
                              type="button"
                              variant="outline"
                              disabled={paying}
                              onClick={() => void payEarly(earlyPayLine.id, "bank_transfer")}
                            >
                              {paying ? "Starting checkout…" : `Bank transfer · ${formatCurrency(earlyPayAmount)}`}
                            </Button>
                          ) : null}
                        </div>
                      ) : (
                      <Button
                        type="button"
                        onClick={() => {
                          void payEarly(earlyPayLine.id);
                        }}
                        disabled={paying}
                        data-testid="invoice-pay-early"
                      >
                        Pay {formatCurrency(earlyPayAmount)} early
                      </Button>
                      )
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        Contact your venue to pay this remaining balance before the due date.
                      </p>
                    )}
                  </div>
                ) : null}
              </div>
            ) : payableLine ? (
              <div className="space-y-4 rounded-2xl border border-border bg-white p-6 shadow-sm">
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">
                    Amount due now
                  </p>
                  <p className="mt-1 text-3xl font-semibold text-heading">
                    {formatCurrency(payableAmount)}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {payableLine.label || "Payment"}
                    {payableLine.dueDate ? ` · due ${formatDue(payableLine.dueDate)}` : " · due now"}
                  </p>
                  {payableLine.status === "partially_paid" && portalLineNote(payableLine, formatCurrency) ? (
                    <p className="mt-1 text-sm text-muted-foreground">{portalLineNote(payableLine, formatCurrency)}</p>
                  ) : null}
                </div>
                {error && <p className="text-sm text-destructive">{error}</p>}
                {!onlinePaymentsReady ? (
                  <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-4">
                    <p className="text-sm font-medium text-heading">How to pay</p>
                    {(data?.offlinePaymentMethods?.length ?? 0) > 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {context.venue.name} accepts{" "}
                        {data!.offlinePaymentMethods!
                          .map((m) => m.label)
                          .join(", ")
                          .replace(/, ([^,]*)$/, ", and $1")}
                        .
                      </p>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        {context.venue.name} collects payment outside of online checkout.
                      </p>
                    )}
                    {data?.offlinePaymentInstructions?.trim() ? (
                      <p className="whitespace-pre-line text-sm text-foreground">
                        {data.offlinePaymentInstructions.trim()}
                      </p>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        Contact {context.venue.name} for payment details if you need help.
                      </p>
                    )}
                  </div>
                ) : (
                  <>
                    {feeOn && payingByCard ? (
                      <CardPaymentForm
                        key={payableLine.id}
                        token={token}
                        itemId={payableLine.id}
                        enrollAutopay={enrollAutopay}
                        brand={brand}
                        onCancel={() => setPayingByCard(false)}
                      />
                    ) : feeOn ? (
                      <div className="space-y-2">
                        <p className="text-sm text-muted-foreground">
                          Credit cards include a {cardFeePercent}% fee.{" "}
                          {data?.acceptsBankTransfer
                            ? "Debit cards, prepaid cards, and bank transfers do not."
                            : "Debit and prepaid cards do not."}
                          {feeTaxAmount > 0
                            ? ` Tax on the card fee is ${formatCurrency(feeTaxAmount)}.`
                            : ""}
                          {" "}You&apos;ll see your total before you pay.
                        </p>
                        <Button
                          type="button"
                          className="w-full"
                          style={{ backgroundColor: brand }}
                          disabled={paying || !canPayOnline}
                          onClick={() => { setError(null); setPayingByCard(true); }}
                          data-testid="invoice-pay-now"
                        >
                          Pay by card
                        </Button>
                        {data?.acceptsBankTransfer ? (
                          <Button
                            type="button"
                            variant="outline"
                            className="w-full"
                            disabled={paying || !canPayOnline}
                            onClick={() => void payNow("bank_transfer")}
                          >
                            {paying ? "Starting checkout…" : `Bank transfer · ${formatCurrency(payableAmount)}`}
                          </Button>
                        ) : null}
                      </div>
                    ) : (
                    <Button
                      type="button"
                      className="w-full"
                      style={{ backgroundColor: brand }}
                      disabled={paying || !canPayOnline}
                      onClick={() => void payNow("debit_or_prepaid")}
                      data-testid="invoice-pay-now"
                    >
                      {paying ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          Starting checkout…
                        </>
                      ) : (
                        `Pay ${formatCurrency(payableAmount)} Now`
                      )}
                    </Button>
                    )}
                    {feeOn && payingByCard ? null : (
                      <AutopayOptIn
                        offered={autopayOffered}
                        checked={enrollAutopay}
                        onChange={setEnrollAutopay}
                      />
                    )}
                  </>
                )}
              </div>
            ) : null}

            {scheduleId && !invoiceVoided ? (
              <AutopayControls
                token={token}
                scheduleId={scheduleId}
                offered={autopayOffered}
                enrollment={(data?.autopay ?? []).find((item) => item.scheduleId === scheduleId) ?? null}
                onChanged={() => {
                  void fetch(`/api/portal/payments?token=${encodeURIComponent(token)}`)
                    .then((res) => res.json())
                    .then((payload: SchedulePayload) => setData(payload));
                }}
              />
            ) : null}

            <div className="rounded-2xl border border-border bg-white p-6 shadow-sm">
              <p className="text-sm font-semibold text-heading">Payment plan</p>
              {lines.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">No installment schedule is on file.</p>
              ) : (
                <div className="mt-4 divide-y divide-border">
                  {lines.map((l) => {
                    const showPaid = isClosed(l.status);
                    const refunded = l.status === "refunded" || l.status === "partially_refunded";
                    const lineNote = l.status === "partially_paid" ? portalLineNote(l, formatCurrency) : null;
                    return (
                      <div
                        key={l.id}
                        className="flex items-start justify-between gap-3 py-3 text-sm"
                        data-testid="invoice-schedule-line"
                      >
                        <div>
                          <p className="font-medium text-heading">
                            {l.label || "Payment"}
                            {l.status === "refunded" ? " — Refunded"
                              : l.status === "partially_refunded" ? ` — ${formatCurrency(Number(l.refundedAmount ?? 0))} refunded`
                              : showPaid ? " — Paid"
                              : invoiceVoided && !showPaid ? " — Nothing due"
                              : isNothingDueLine(l) ? " — Nothing due" : ""}
                          </p>
                          <p className="text-muted-foreground">Due {formatDue(l.dueDate)}</p>
                          {lineNote ? <p className="text-muted-foreground">{lineNote}</p> : null}
                          {showPaid && Number(l.methodFeeAmount ?? 0) > 0 ? (
                            <p className="text-muted-foreground">
                              Card fee {formatCurrency(Number(l.methodFeeAmount ?? 0))}
                              {Number(l.methodFeeTaxAmount ?? 0) > 0 ? ` · fee tax ${formatCurrency(Number(l.methodFeeTaxAmount ?? 0))}` : ""}
                              {` · charged ${formatCurrency(Math.max(0, Number(l.paidAmount ?? l.amount) - Number(l.refundedAmount ?? 0)) + Number(l.methodFeeAmount ?? 0) + Number(l.methodFeeTaxAmount ?? 0))}`}
                            </p>
                          ) : null}
                        </div>
                        <p className="font-medium text-heading">{
                          invoiceVoided && !isClosed(l.status) && !refunded
                            ? "—"
                            : `${formatCurrency(
                                !isClosed(l.status) && !refunded && balanceDue != null
                                  ? Math.min(
                                      l.status === "partially_paid"
                                        ? Math.max(0, Number(l.amount) - Number(l.paidAmount ?? 0))
                                        : Number(l.amount),
                                      Math.max(0, balanceDue),
                                    )
                                  : portalLineKept(l) ?? l.amount,
                              )}${refunded ? " kept" : ""}`
                        }</p>
                      </div>
                    );
                  })}
                </div>
              )}
              <p className="mt-4 text-center text-xs text-muted-foreground">
                Reference: {invoice?.invoiceNumber ?? "—"}
              </p>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
