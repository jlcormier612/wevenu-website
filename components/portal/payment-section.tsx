"use client";

import * as React from "react";
import { getPaymentObservations } from "@/lib/luv/portal-observations";
import {
  CHECKOUT_BASELINE_STORAGE_KEY,
  parseCheckoutReturnQuery,
  readCheckoutBaseline,
  resolveCheckoutNotice,
  serializeCheckoutBaseline,
  settledPaidTotal,
  type CheckoutBaseline,
  type CheckoutNoticeKind,
} from "@/lib/portal/checkout-return-notice";
import { computePortalScheduleTotals } from "@/lib/portal/payment-totals";
import { formatPortalPaymentDate } from "@/lib/portal/payment-display-date";
import { scheduleRowPrimaryAmount } from "@/lib/portal/payment-schedule-row-amount";
import {
  isNothingDueLine,
  portalLineKept,
  portalLineNote,
  portalLineDue,
  portalLineStatus,
  portalPaymentMethodLabel,
} from "@/lib/portal/payment-line-display";
import {
  bareInvoiceNextStepCopy,
  invoicesWithoutPaymentPlan,
  labelForSchedule,
  portalInvoiceLabel,
} from "@/lib/portal/payment-obligations";
import { creditCardChargePreview } from "@/lib/payments/method-fees";
import { isInstallmentCurrentlyDue, pickNextOpenPaymentLine } from "@/lib/invoices/amount-due-now";
import { CardPaymentForm } from "@/components/portal/card-payment-form";
import { createPortal } from "react-dom";
import { BankVerificationNotice, type PortalBankVerification } from "@/components/portal/bank-verification-notice";
import { AutopayControls, AutopayOptIn, AutopayReplaceReturn, type PortalAutopayRow } from "@/components/portal/autopay-controls";

// ── Types ─────────────────────────────────────────────────────────────────────

// Work Package D8 — this was a hand-maintained copy of lib/payments/types.ts's
// real PaymentItemStatus, missing "partially_refunded" and "refunded" (both
// added there since). A refunded item fell through StatusPill's every
// explicit branch to the generic default below, which reads like a normal
// upcoming payment — a real, customer-facing correctness gap for a couple
// checking their own portal. Kept as this component's own local type
// (it receives plain data, not a live import) but now matching the real set.
type PaymentStatus = "pending" | "processing" | "overdue" | "paid" | "cancelled" | "partially_paid" | "partially_refunded" | "refunded";

type PortalPaymentItem = {
  id: string;
  label: string;
  amount: number;
  dueDate: string | null;
  status: PaymentStatus;
  paidAt: string | null;
  paidAmount: number | null;
  refundedAmount?: number | null;
  methodFeeAmount?: number | null;
  methodFeeTaxAmount?: number | null;
  paymentMethod: string | null;
  notes: string | null;
  sortOrder: number;
  bankVerification?: PortalBankVerification | null;
};

const CHECKOUT_POLL_MS = 2500;
const CHECKOUT_POLL_MAX_MS = 90_000;

type PortalPaymentSchedule = {
  id: string;
  title: string;
  totalAmount: number;
  currency: string;
  notes: string | null;
  invoiceId: string | null;
  createdAt: string;
  lineItems: PortalPaymentItem[];
};

// ── Palette ───────────────────────────────────────────────────────────────────
// Venue Brand Experience Phase 1: SAGE is the venue's own primary color now.
// ROSE stays Luv's persona identity, unchanged (her observation panel below).

const ROSE  = "#D8A7AA";
const SAGE  = "var(--venue-primary)";

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatMoney(amount: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency,
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(amount);
}

function formatDate(iso: string | null | undefined): string {
  return formatPortalPaymentDate(iso);
}

function daysUntilDate(iso: string, today: string | null): number | null {
  if (!today) return null;
  const due = iso.slice(0, 10);
  const dueMs = Date.parse(`${due}T12:00:00Z`);
  const todayMs = Date.parse(`${today}T12:00:00Z`);
  if (!Number.isFinite(dueMs) || !Number.isFinite(todayMs)) return null;
  return Math.round((dueMs - todayMs) / 86_400_000);
}

function computeTotals(schedule: PortalPaymentSchedule) {
  const totals = computePortalScheduleTotals(schedule.lineItems);
  return {
    paid: totals.paid,
    remaining: totals.remaining,
    planTotal: totals.planTotal,
  };
}

function nextUnpaidItem(items: PortalPaymentItem[]): PortalPaymentItem | null {
  const open = items
    .filter((i) => (i.status === "pending" || i.status === "overdue" || i.status === "processing" || i.status === "partially_paid") && i.amount > 0)
    .sort((a, b) => {
      if (!a.dueDate && !b.dueDate) return a.sortOrder - b.sortOrder;
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      return a.dueDate.localeCompare(b.dueDate) || a.sortOrder - b.sortOrder;
    });
  return open[0] ?? null;
}

// ── Status badge ──────────────────────────────────────────────────────────────

function StatusPill({ status, dueDate, businessToday, nothingDue = false }: { status: PaymentStatus; dueDate: string | null; businessToday: string | null; nothingDue?: boolean }) {
  const days = dueDate ? daysUntilDate(dueDate, businessToday) : null;

  if (nothingDue) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
        style={{ background: "#F3F4F6", color: "#374151" }}>
        Nothing due
      </span>
    );
  }

  if (status === "paid") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
        style={{ background: "#EDF7ED", color: "#2E6B2E" }}>
        ✓ Paid
      </span>
    );
  }
  if (status === "overdue" && days !== 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
        style={{ background: "#FEF2F2", color: "#991B1B" }}>
        Overdue
      </span>
    );
  }
  if (status === "processing") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
        style={{ background: "#EFF6FF", color: "#1D4ED8" }}>
        Processing
      </span>
    );
  }
  if (status === "refunded") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
        style={{ background: "#F3F4F6", color: "#4B5563" }}>
        Refunded
      </span>
    );
  }
  if (status === "partially_refunded") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
        style={{ background: "#F3F4F6", color: "#4B5563" }}>
        Partially refunded
      </span>
    );
  }
  if (status === "cancelled") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
        style={{ background: "#F3F4F6", color: "#6B7280" }}>
        Cancelled
      </span>
    );
  }
  if (days !== null && days === 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
        style={{ background: "#FEF3C7", color: "#92400E" }}>
        Due today
      </span>
    );
  }
  if (days !== null && days > 0 && days <= 14) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
        style={{ background: "#FEF3C7", color: "#92400E" }}>
        Due in {days}d
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
      style={{ background: "#F3F4F6", color: "#374151" }}>
      Upcoming
    </span>
  );
}

// ── Summary bar ───────────────────────────────────────────────────────────────

function SummaryBar({
  schedule, invoice, token, paidTotal, onlinePaymentsReady, cardFeePercent, acceptsBankTransfer,
  autopayOffered, enrollAutopay, onEnrollAutopayChange, businessToday,
}: {
  schedule: PortalPaymentSchedule;
  invoice: PortalInvoiceRow | null;
  token: string;
  paidTotal: number;
  onlinePaymentsReady: boolean;
  cardFeePercent: number | null;
  acceptsBankTransfer: boolean;
  autopayOffered: boolean;
  enrollAutopay: boolean;
  onEnrollAutopayChange: (next: boolean) => void;
  businessToday: string | null;
}) {
  const totals = computeTotals(schedule);
  const planTotal = invoice?.total ?? totals.planTotal;
  const displayPaid = totals.paid;
  const remaining = invoice?.balanceDue ?? totals.remaining;
  const overpaid = Math.max(0, Math.round((displayPaid - planTotal) * 100) / 100);
  const paidPct = planTotal > 0 ? Math.min(100, Math.round((displayPaid / planTotal) * 100)) : 0;
  const voided = invoice?.status === "void";
  const allPaid = !voided && remaining <= 0;
  const next = nextUnpaidItem(schedule.lineItems);
  const nextDue = next
    ? Math.min(next.status === "partially_paid" ? Math.max(0, next.amount - (next.paidAmount ?? 0)) : next.amount, remaining)
    : 0;

  return (
    <div className="space-y-4">
      <div
        className="rounded-2xl p-6 space-y-4"
        style={{ background: `linear-gradient(135deg, #F7F4F0 0%, #F2EDE6 100%)`, border: "1px solid #E8E2D8" }}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest mb-1" style={{ color: ROSE }}>
              Your Payment Plan
            </p>
            <p className="font-heading text-3xl font-medium text-heading">
              {formatMoney(planTotal, schedule.currency)}
            </p>
            <p className="text-sm text-muted-foreground mt-0.5">Total</p>
            {voided ? (
              <p className="text-sm text-heading mt-2">This invoice was voided. Nothing is due.</p>
            ) : null}
          </div>
          {allPaid && (
            <div className="flex h-12 w-12 items-center justify-center rounded-full text-2xl"
              style={{ background: "#EDF7ED" }}>
              ✓
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="h-2.5 w-full rounded-full overflow-hidden" style={{ background: "#E8E2D8" }}>
            <div
              className="h-full rounded-full transition-all duration-700"
              style={{ width: `${paidPct}%`, background: allPaid ? SAGE : ROSE }}
            />
          </div>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>{paidPct}% paid</span>
            {!allPaid && <span>{formatMoney(remaining, schedule.currency)} remaining</span>}
          </div>
        </div>

        <div className="flex gap-4">
          <div className="flex-1 rounded-xl p-3 text-center" style={{ background: "rgba(255,255,255,0.7)" }}>
            <p className="text-xs text-muted-foreground mb-0.5">Paid</p>
            <p className="text-base font-semibold" style={{ color: SAGE }}>{formatMoney(displayPaid, schedule.currency)}</p>
          </div>
          {!allPaid && (
            <div className="flex-1 rounded-xl p-3 text-center" style={{ background: "rgba(255,255,255,0.7)" }}>
              <p className="text-xs text-muted-foreground mb-0.5">Remaining</p>
              <p className="text-base font-semibold text-heading">{formatMoney(remaining, schedule.currency)}</p>
            </div>
          )}
          {overpaid > 0 && (
            <div className="flex-1 rounded-xl p-3 text-center" style={{ background: "rgba(255,255,255,0.7)" }}>
              <p className="text-xs text-muted-foreground mb-0.5">Overpaid</p>
              <p className="text-base font-semibold text-heading">{formatMoney(overpaid, schedule.currency)}</p>
            </div>
          )}
        </div>
      </div>

      {next && remaining > 0 && nextDue > 0 && (
        <div
          className="rounded-2xl p-5 space-y-3"
          style={{ background: "#FAFAF9", border: `1px solid ${ROSE}40` }}
        >
          <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: ROSE }}>
            Next Payment
          </p>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="font-heading text-2xl font-medium text-heading">
                {formatMoney(nextDue, schedule.currency)}
              </p>
              <p className="text-sm text-muted-foreground mt-0.5">
                {next.label}
                {next.dueDate ? ` · Due ${formatDate(next.dueDate)}` : ""}
              </p>
            </div>
            {next.bankVerification ? (
              <p className="text-xs text-muted-foreground">Waiting for bank verification</p>
            ) : onlinePaymentsReady && (next.status === "pending" || next.status === "overdue" || next.status === "partially_paid") && (
              <div>
                <PayNowButton
                  token={token}
                  itemId={next.id}
                  paidTotal={paidTotal}
                  installmentAmount={nextDue}
                  cardFeePercent={cardFeePercent}
                  feeTaxRatePercent={invoice?.taxRatePercent ?? null}
                  acceptsBankTransfer={acceptsBankTransfer}
                  enrollAutopay={enrollAutopay}
                  label={businessToday && !isInstallmentCurrentlyDue(next.dueDate, businessToday) ? "Pay early" : "Pay now"}
                />
                <AutopayOptIn
                  offered={autopayOffered}
                  checked={enrollAutopay}
                  onChange={onEnrollAutopayChange}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Pay Now ───────────────────────────────────────────────────────────────────

function PayNowButton({
  token, itemId, paidTotal, installmentAmount, cardFeePercent, feeTaxRatePercent, acceptsBankTransfer, enrollAutopay, label = "Pay now",
}: {
  token: string;
  itemId: string;
  paidTotal: number;
  installmentAmount?: number;
  cardFeePercent?: number | null;
  feeTaxRatePercent?: number | null;
  acceptsBankTransfer?: boolean;
  enrollAutopay?: boolean;
  label?: string;
}) {
  const [loading, setLoading] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [byCard, setByCard] = React.useState(false);
  const [verifying, setVerifying] = React.useState(false);
  const feeOn = cardFeePercent != null && cardFeePercent > 0 && (installmentAmount ?? 0) > 0;
  const { feeTaxAmount } = creditCardChargePreview(
    installmentAmount ?? 0,
    feeOn ? cardFeePercent : null,
    feeTaxRatePercent,
  );

  function rememberBaseline() {
    // Baseline for the return notice: Checkout redirect alone is not confirmation.
    try {
      const baseline: CheckoutBaseline = {
        itemId,
        paidTotal,
        at: Date.now(),
      };
      sessionStorage.setItem(CHECKOUT_BASELINE_STORAGE_KEY, serializeCheckoutBaseline(baseline));
    } catch {
      // sessionStorage may be unavailable; return notice still stays confirming.
    }
  }

  async function startCheckout(cardChoice: "debit_or_prepaid" | "bank_transfer") {
    setLoading(true);
    try {
      rememberBaseline();
      const res = await fetch("/api/portal/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, itemId, cardChoice, enrollAutopay: enrollAutopay === true }),
      });
      const data = await res.json() as { checkoutUrl?: string; error?: string };
      if (data.checkoutUrl) { window.location.href = data.checkoutUrl; return; }
      alert(data.error ?? "Could not start checkout.");
    } catch {
      alert("Could not start checkout.");
    } finally {
      setLoading(false);
    }
  }

  if (!feeOn) {
    return (
      <button
        type="button"
        onClick={() => void startCheckout("debit_or_prepaid")}
        disabled={loading}
        className="mt-1 inline-flex items-center rounded-full px-3 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
        style={{ background: SAGE }}
      >
        {loading ? "Loading…" : label}
      </button>
    );
  }

  return (
    <div className="space-y-2 text-left">
      {!open ? (
        <button
          type="button"
          onClick={() => { setByCard(!acceptsBankTransfer); setOpen(true); }}
          disabled={loading}
          className="mt-1 inline-flex items-center rounded-full px-3 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          style={{ background: SAGE }}
        >
          {label}
        </button>
      ) : (
        createPortal(
          // Not a modal dialog: the bank's verification window must stay usable above it.
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Payment"
            className={`fixed inset-0 z-[250] flex items-center justify-center bg-black/40 p-4 ${verifying ? "invisible" : ""}`}
          >
            <div className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-lg border border-border bg-popover p-5 text-left text-sm text-popover-foreground shadow-lg">
            <div className="space-y-1">
              <p className="font-heading text-lg font-medium text-heading">Pay {formatMoney(installmentAmount ?? 0)}</p>
              <p className="text-sm text-muted-foreground">
                Credit cards include a {cardFeePercent}% fee.{" "}
                {acceptsBankTransfer
                  ? "Debit cards, prepaid cards, and bank transfers do not."
                  : "Debit and prepaid cards do not."}
                {feeTaxAmount > 0 ? ` Tax on the card fee is ${formatMoney(feeTaxAmount)}.` : ""}
                {" "}You&apos;ll see your total before you pay.
              </p>
            </div>
            {byCard ? (
              <CardPaymentForm
                token={token}
                itemId={itemId}
                enrollAutopay={enrollAutopay === true}
                brand="var(--primary)"
                onCancel={() => { setOpen(false); setByCard(false); }}
                onPaid={rememberBaseline}
                onVerifying={setVerifying}
              />
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setByCard(true)}
                  className="w-full rounded-lg border border-border px-3 py-2 text-left text-sm font-medium text-foreground hover:bg-muted/40 disabled:opacity-50"
                >
                  Pay by card
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void startCheckout("bank_transfer")}
                  className="w-full rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-muted/40 disabled:opacity-50"
                >
                  <span className="font-medium text-foreground">Bank transfer</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    Installment only · {formatMoney(installmentAmount ?? 0)}
                  </span>
                </button>
                <button
                  type="button"
                  className="text-xs text-muted-foreground underline"
                  onClick={() => setOpen(false)}
                  disabled={loading}
                >
                  Cancel
                </button>
              </div>
            )}
            </div>
          </div>,
          document.body,
        )
      )}
    </div>
  );
}

// ── Payment timeline ──────────────────────────────────────────────────────────

function PaymentTimeline({
  items, token, paidTotal, onlinePaymentsReady, cardFeePercent, feeTaxRatePercent, acceptsBankTransfer, enrollAutopay, businessToday, balanceDue,
}: {
  items: PortalPaymentItem[];
  token: string;
  paidTotal: number;
  onlinePaymentsReady: boolean;
  cardFeePercent: number | null;
  feeTaxRatePercent: number | null;
  acceptsBankTransfer: boolean;
  businessToday: string | null;
  balanceDue: number | null;
  enrollAutopay: boolean;
}) {
  return (
    <div className="space-y-3">
      <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground px-1">
        Payment Schedule
      </p>
      <div className="space-y-2">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          const nothingDue = isNothingDueLine(item);
          const shownStatus = nothingDue ? "pending" : portalLineStatus(item, businessToday);
          const methodLabel = portalPaymentMethodLabel(item.paymentMethod);
          const lineNote = portalLineNote(item, (amount) => formatMoney(amount));
          const dueNow = Boolean(businessToday) && isInstallmentCurrentlyDue(item.dueDate, businessToday!);
          const nextOpen = pickNextOpenPaymentLine(items);
          const earlyPay = Boolean(businessToday) && !dueNow && nextOpen?.id === item.id;
          return (
            <div key={item.id} className="relative">
              {/* Connecting line */}
              {!isLast && (
                <div
                  className="absolute left-4 top-8 w-0.5 h-4"
                  style={{ background: item.status === "paid" ? "#B9D1C2" : "#E5E7EB" }}
                />
              )}

              <div
                className="flex items-start gap-4 rounded-xl p-4"
                style={{
                  background: shownStatus === "overdue"
                    ? "#FEF2F2"
                    : item.status === "paid"
                    ? "#F7FBF8"
                    : item.status === "processing"
                    ? "#EFF6FF"
                    : "#FAFAF9",
                  border: `1px solid ${
                    shownStatus === "overdue" ? "#FECACA"
                    : item.status === "paid" ? "#B9D1C2"
                    : item.status === "processing" ? "#BFDBFE"
                    : "#E8E2D8"
                  }`,
                }}
              >
                {/* Circle indicator */}
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold mt-0.5"
                  style={{
                    background: item.status === "paid" ? SAGE
                      : shownStatus === "overdue" ? "#FCA5A5"
                      : item.status === "processing" ? "#93C5FD"
                      : "#E8E2D8",
                    color: item.status === "paid" ? "white"
                      : shownStatus === "overdue" ? "#7F1D1D"
                      : item.status === "processing" ? "#1E3A8A"
                      : "#6B7280",
                  }}
                >
                  {item.status === "paid" ? "✓" : `${idx + 1}`}
                </div>

                {/* Content */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-heading">{item.label}</p>
                      {item.dueDate && (
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {item.status === "paid"
                            ? `Paid ${item.paidAt ? formatDate(item.paidAt) : "—"}`
                            : `Due ${formatDate(item.dueDate)}`}
                        </p>
                      )}
                      {lineNote && <p className="text-xs text-muted-foreground">{lineNote}</p>}
                      {item.status === "paid" && methodLabel && (
                        <p className="text-xs text-muted-foreground">{methodLabel}</p>
                      )}
                      {(item.status === "paid" || item.status === "partially_refunded") && Number(item.methodFeeAmount ?? 0) > 0 ? (
                        <p className="text-xs text-muted-foreground">
                          Card fee {formatMoney(Number(item.methodFeeAmount ?? 0))}
                          {Number(item.methodFeeTaxAmount ?? 0) > 0 ? ` · fee tax ${formatMoney(Number(item.methodFeeTaxAmount ?? 0))}` : ""}
                          {` · charged ${formatMoney(Math.max(0, Number(item.paidAmount ?? item.amount) - Number(item.refundedAmount ?? 0)) + Number(item.methodFeeAmount ?? 0) + Number(item.methodFeeTaxAmount ?? 0))}`}
                        </p>
                      ) : null}
                    </div>
                    <div className="shrink-0 text-right space-y-1">
                      <p className="text-sm font-semibold text-heading">
                        {formatMoney(
                          (item.status === "pending" || item.status === "overdue" || item.status === "partially_paid") && balanceDue != null
                            ? Math.min(
                                item.status === "partially_paid" ? Math.max(0, item.amount - (item.paidAmount ?? 0)) : scheduleRowPrimaryAmount(item),
                                Math.max(0, balanceDue),
                              )
                            : portalLineKept(item) ?? scheduleRowPrimaryAmount(item),
                        )}{portalLineKept(item) != null ? " kept" : ""}
                      </p>
                      <StatusPill status={shownStatus} dueDate={item.dueDate} businessToday={businessToday} nothingDue={nothingDue} />
                      {item.bankVerification ? (
                        <p className="text-xs text-muted-foreground">Waiting for bank verification</p>
                      ) : onlinePaymentsReady && (item.status === "pending" || item.status === "overdue" || item.status === "partially_paid") && item.amount > 0 && (balanceDue == null || balanceDue > 0) && (dueNow || earlyPay) && (
                        <div>
                          <PayNowButton
                            token={token}
                            itemId={item.id}
                            paidTotal={paidTotal}
                            installmentAmount={Math.min(
                              item.status === "partially_paid" ? Math.max(0, item.amount - (item.paidAmount ?? 0)) : item.amount,
                              balanceDue == null ? item.amount : balanceDue,
                            )}
                            cardFeePercent={cardFeePercent}
                            feeTaxRatePercent={feeTaxRatePercent}
                            acceptsBankTransfer={acceptsBankTransfer}
                            enrollAutopay={enrollAutopay}
                            label={earlyPay ? "Pay early" : "Pay now"}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Main section ──────────────────────────────────────────────────────────────

type PortalInvoiceRow = {
  id: string;
  invoiceNumber: string;
  displayName?: string | null;
  total?: number;
  balanceDue?: number;
  status?: string;
  dueDate?: string | null;
  amendsInvoiceId?: string | null;
  /** Sent only when the venue taxes payment fees. */
  taxRatePercent?: number | null;
};

type PortalPaymentsPayload = {
  schedules?: PortalPaymentSchedule[];
  invoices?: PortalInvoiceRow[];
  onlinePaymentsReady?: boolean;
  error?: string;
};

async function fetchPortalPayments(token: string): Promise<{
  schedules: PortalPaymentSchedule[];
  invoices: PortalInvoiceRow[];
  onlinePaymentsReady: boolean;
  offlinePaymentMethods: Array<{ value: string; label: string }>;
  offlinePaymentInstructions: string | null;
  cardFeePercent: number | null;
  acceptsBankTransfer: boolean;
  autopayOffered: boolean;
  autopay: PortalAutopayRow[];
  businessToday: string | null;
}> {
  const res = await fetch(`/api/portal/payments?token=${encodeURIComponent(token)}`);
  const data = await res.json() as PortalPaymentsPayload & {
    offlinePaymentMethods?: Array<{ value: string; label: string }>;
    offlinePaymentInstructions?: string | null;
    cardFee?: { enabled?: boolean; percent?: number | null };
    acceptsBankTransfer?: boolean;
    autopayOffered?: boolean;
    autopay?: PortalAutopayRow[];
    businessToday?: string | null;
  };
  const cardFeePercent =
    data.cardFee?.enabled && data.cardFee.percent != null && data.cardFee.percent > 0
      ? data.cardFee.percent
      : null;
  return {
    schedules: data.schedules ?? [],
    invoices: data.invoices ?? [],
    onlinePaymentsReady: data.onlinePaymentsReady === true,
    offlinePaymentMethods: data.offlinePaymentMethods ?? [],
    offlinePaymentInstructions: data.offlinePaymentInstructions ?? null,
    cardFeePercent,
    acceptsBankTransfer: data.acceptsBankTransfer === true,
    autopayOffered: data.autopayOffered === true,
    autopay: data.autopay ?? [],
    businessToday: data.businessToday ?? null,
  };
}

export function PaymentSection({ token }: { token: string }) {
  const [schedules, setSchedules] = React.useState<PortalPaymentSchedule[] | null>(null);
  const [invoices, setInvoices] = React.useState<PortalInvoiceRow[]>([]);
  const [onlinePaymentsReady, setOnlinePaymentsReady] = React.useState(false);
  const [offlinePaymentMethods, setOfflinePaymentMethods] = React.useState<
    Array<{ value: string; label: string }>
  >([]);
  const [offlinePaymentInstructions, setOfflinePaymentInstructions] = React.useState<string | null>(null);
  const [cardFeePercent, setCardFeePercent] = React.useState<number | null>(null);
  const [acceptsBankTransfer, setAcceptsBankTransfer] = React.useState(false);
  const [autopayOffered, setAutopayOffered] = React.useState(false);
  const [autopay, setAutopay] = React.useState<PortalAutopayRow[]>([]);
  const [enrollAutopayBySchedule, setEnrollAutopayBySchedule] = React.useState<Record<string, boolean>>({});
  const [businessToday, setBusinessToday] = React.useState<string | null>(null);
  const [replaceError, setReplaceError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [checkoutReturn, setCheckoutReturn] = React.useState<"success" | "cancelled" | null>(null);
  const [checkoutBaseline, setCheckoutBaseline] = React.useState<CheckoutBaseline | null>(null);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const payment = parseCheckoutReturnQuery(params.get("payment"));
    if (payment) {
      setCheckoutReturn(payment);
      params.delete("payment");
      const next = params.toString();
      const hash = window.location.hash || (payment === "success" || payment === "cancelled" ? "#payments" : "");
      window.history.replaceState(
        null,
        "",
        window.location.pathname + (next ? `?${next}` : "") + hash,
      );
    }
    try {
      setCheckoutBaseline(readCheckoutBaseline(sessionStorage.getItem(CHECKOUT_BASELINE_STORAGE_KEY)));
    } catch {
      setCheckoutBaseline(null);
    }
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchPortalPayments(token)
      .then((next) => {
        if (cancelled) return;
        setSchedules(next.schedules);
        setInvoices(next.invoices);
        setOnlinePaymentsReady(next.onlinePaymentsReady);
        setOfflinePaymentMethods(next.offlinePaymentMethods);
        setOfflinePaymentInstructions(next.offlinePaymentInstructions);
        setCardFeePercent(next.cardFeePercent);
        setAcceptsBankTransfer(next.acceptsBankTransfer);
        setAutopayOffered(next.autopayOffered);
        setAutopay(next.autopay);
        setBusinessToday(next.businessToday);
      })
      .catch(() => {
        if (cancelled) return;
        setSchedules([]);
        setInvoices([]);
        setOnlinePaymentsReady(false);
        setOfflinePaymentMethods([]);
        setOfflinePaymentInstructions(null);
        setCardFeePercent(null);
        setAcceptsBankTransfer(false);
        setAutopayOffered(false);
        setAutopay([]);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [token]);

  const scheduleList = schedules ?? [];
  const allItems = scheduleList.flatMap((row) => row.lineItems);
  const bareInvoices = invoicesWithoutPaymentPlan(invoices, scheduleList);
  const openInvoiceCount = scheduleList.filter((row) => {
    const invoice = row.invoiceId ? invoices.find((item) => item.id === row.invoiceId) : null;
    return invoice?.status !== "void" && invoice?.status !== "draft";
  }).length + bareInvoices.length;
  const checkoutNotice: CheckoutNoticeKind = resolveCheckoutNotice({
    checkoutReturn,
    lineItems: loading ? null : allItems,
    baseline: checkoutBaseline,
  });

  // Poll while Checkout returned and HTC has not reached settled paid yet
  // (awaiting reconciliation or ACH processing).
  React.useEffect(() => {
    if (checkoutNotice !== "confirming" && checkoutNotice !== "processing") return;
    const started = Date.now();
    let cancelled = false;
    const tick = async () => {
      if (cancelled) return;
      if (Date.now() - started > CHECKOUT_POLL_MAX_MS) return;
      try {
        const next = await fetchPortalPayments(token);
        if (!cancelled) {
          setSchedules(next.schedules);
          setInvoices(next.invoices);
          setOnlinePaymentsReady(next.onlinePaymentsReady);
          setOfflinePaymentMethods(next.offlinePaymentMethods);
          setOfflinePaymentInstructions(next.offlinePaymentInstructions);
          setCardFeePercent(next.cardFeePercent);
          setAcceptsBankTransfer(next.acceptsBankTransfer);
          setAutopayOffered(next.autopayOffered);
          setAutopay(next.autopay);
        }
      } catch {
        // Keep the current notice; next interval retries.
      }
    };
    const id = window.setInterval(() => { void tick(); }, CHECKOUT_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [checkoutNotice, token]);

  React.useEffect(() => {
    if (checkoutNotice !== "confirmed") return;
    try {
      sessionStorage.removeItem(CHECKOUT_BASELINE_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, [checkoutNotice]);

  if (loading) {
    return (
      <div className="space-y-6 px-1">
        <div>
          <div className="h-7 w-32 rounded-lg bg-muted/60 animate-pulse" />
          <div className="h-4 w-56 rounded bg-muted/40 animate-pulse mt-2" />
        </div>
        <div className="rounded-2xl border border-border bg-card p-6 space-y-4">
          <div className="grid grid-cols-3 gap-4">
            {[1, 2, 3].map(i => (
              <div key={i} className="rounded-xl border border-border bg-muted/20 p-4 space-y-2">
                <div className="h-3 w-16 rounded bg-muted/60 animate-pulse" />
                <div className="h-6 w-20 rounded bg-muted/60 animate-pulse" />
              </div>
            ))}
          </div>
          <div className="space-y-2 pt-2">
            {[1, 2, 3].map(i => (
              <div key={i} className="flex items-center gap-4 py-3 border-b border-border/50 last:border-0">
                <div className="h-4 w-4 rounded-full bg-muted/60 animate-pulse" />
                <div className="flex-1 h-4 rounded bg-muted/40 animate-pulse" />
                <div className="h-4 w-16 rounded bg-muted/40 animate-pulse" />
                <div className="h-4 w-14 rounded bg-muted/60 animate-pulse" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (scheduleList.length === 0 && bareInvoices.length === 0) {
    return (
      <div className="space-y-6 px-1">
        {checkoutNotice === "confirming" && (
          <div className="rounded-xl px-4 py-3 text-sm space-y-1" style={{ background: "#EFF6FF", border: "1px solid #BFDBFE", color: "#1E3A8A" }}>
            <p className="font-medium">Confirming your payment</p>
            <p>Checkout finished. We&apos;re waiting for your venue ledger to confirm the payment.</p>
          </div>
        )}
        {checkoutNotice === "processing" && (
          <div className="rounded-xl px-4 py-3 text-sm space-y-1" style={{ background: "#EFF6FF", border: "1px solid #BFDBFE", color: "#1E3A8A" }}>
            <p className="font-medium">Payment processing</p>
            <p>Your payment is processing. Your balance updates when it clears.</p>
          </div>
        )}
        {checkoutNotice === "cancelled" && (
          <div className="rounded-xl px-4 py-3 text-sm font-medium" style={{ background: "#FAFAF9", border: "1px solid #E8E2D8", color: "#57534E" }}>
            Checkout was cancelled — nothing was charged.
          </div>
        )}
        <div>
          <h2 className="font-heading text-2xl font-medium text-heading">Payments</h2>
          <p className="text-sm text-muted-foreground mt-1">Your payment schedule with your venue.</p>
        </div>
        <div
          data-portal-empty="guidance"
          className="htc-surface-guidance p-10 text-center"
        >
          <p className="mb-3 text-3xl">💳</p>
          <p className="mb-1 text-sm font-medium text-heading">No payment schedule yet</p>
          <p className="mx-auto max-w-xs text-xs text-muted-foreground">
            Your venue coordinator will set up your payment plan here. Check back soon or reach out if you have questions.
          </p>
        </div>
      </div>
    );
  }

  const luvObs = getPaymentObservations(allItems);
  const currency = scheduleList[0]?.currency ?? "USD";
  const remaining = scheduleList.reduce((sum, row) => {
    const invoice = row.invoiceId ? invoices.find((item) => item.id === row.invoiceId) : null;
    return sum + (invoice?.balanceDue ?? computeTotals(row).remaining);
  }, 0) + bareInvoices.reduce((sum, invoice) => sum + (invoice.balanceDue ?? 0), 0);
  const balanceFor = (row: PortalPaymentSchedule) =>
    (row.invoiceId ? invoices.find((item) => item.id === row.invoiceId)?.balanceDue : null) ?? computeTotals(row).remaining;
  const next = nextUnpaidItem(scheduleList.flatMap((row) =>
    row.lineItems
      .filter((item) => portalLineDue(item, balanceFor(row)) > 0)
      .map((item) => ({ ...item, amount: portalLineDue(item, balanceFor(row)) })),
  ));

  return (
    <div className="space-y-6 px-1">
      <AutopayReplaceReturn
        token={token}
        onChanged={() => {
          void fetchPortalPayments(token).then((next) => {
            setSchedules(next.schedules);
            setInvoices(next.invoices);
            setAutopay(next.autopay);
            setAutopayOffered(next.autopayOffered);
            setBusinessToday(next.businessToday);
          });
        }}
        onError={setReplaceError}
      />
      {replaceError ? (
        <div className="rounded-xl px-4 py-3 text-sm font-medium" style={{ background: "#FEF2F2", border: "1px solid #FECACA", color: "#991B1B" }}>
          {replaceError}
        </div>
      ) : null}
      {checkoutNotice === "confirming" && !allItems.some((item) => item.bankVerification) && (
        <div className="rounded-xl px-4 py-3 text-sm space-y-1" style={{ background: "#EFF6FF", border: "1px solid #BFDBFE", color: "#1E3A8A" }}>
          <p className="font-medium">Confirming your payment</p>
          <p>Checkout finished. Your balance updates when Hello to Cheers confirms the payment — this can take a moment.</p>
          <p>Current remaining balance: {formatMoney(remaining, currency)}</p>
        </div>
      )}
      {checkoutNotice === "processing" && (
        <div className="rounded-xl px-4 py-3 text-sm space-y-1" style={{ background: "#EFF6FF", border: "1px solid #BFDBFE", color: "#1E3A8A" }}>
          <p className="font-medium">Payment processing</p>
          <p>Your payment is processing (for example a bank transfer). It is not marked paid until it clears.</p>
          <p>Current remaining balance: {formatMoney(remaining, currency)}</p>
        </div>
      )}
      {checkoutNotice === "confirmed" && (
        <div className="rounded-xl px-4 py-3 text-sm space-y-1" style={{ background: "#F7FBF8", border: "1px solid #B9D1C2", color: "#1F5C3D" }}>
          <p className="font-medium">Payment confirmed</p>
          <p>Thank you — your payment is reflected on your plan.</p>
          <p>Remaining balance: {formatMoney(remaining, currency)}</p>
          {next?.dueDate && (
            <p>Next payment due: {formatDate(next.dueDate)}{next.amount != null ? ` · ${formatMoney(next.amount, currency)}` : ""}</p>
          )}
        </div>
      )}
      {checkoutNotice === "cancelled" && (
        <div className="rounded-xl px-4 py-3 text-sm font-medium" style={{ background: "#FAFAF9", border: "1px solid #E8E2D8", color: "#57534E" }}>
          Checkout was cancelled — nothing was charged.
        </div>
      )}
      {/* Header */}
      <div>
        <h2 className="font-heading text-2xl font-medium text-heading">Your Payments</h2>
        <p className="text-sm text-muted-foreground mt-1">
          What you&apos;ve paid, what&apos;s next, and how to pay.
        </p>
        {openInvoiceCount > 1 && remaining > 0 && (
          <div
            className="mt-3 rounded-xl px-4 py-3 space-y-1"
            style={{ background: "#F7F4F0", border: "1px solid #E8E2D8" }}
          >
            <p className="text-sm font-semibold text-heading">
              Combined outstanding: {formatMoney(remaining, currency)}
            </p>
            <p className="text-xs text-muted-foreground">
              This total adds remaining balances across {openInvoiceCount}{" "}
              invoices. Each invoice keeps its own schedule (if any) — an additional-charges invoice does not inherit
              another invoice&apos;s payment plan.
            </p>
          </div>
        )}
      </div>

      {!onlinePaymentsReady && (offlinePaymentMethods.length > 0 || offlinePaymentInstructions) && (
        <div
          className="rounded-xl px-4 py-3 space-y-2"
          style={{ background: "#FAFAF9", border: "1px solid #E8E2D8" }}
        >
          <p className="text-sm font-semibold text-heading">How to pay</p>
          {offlinePaymentMethods.length > 0 && (
            <p className="text-sm text-muted-foreground">
              Accepted methods:{" "}
              {offlinePaymentMethods.map((m) => m.label).join(", ").replace(/, ([^,]*)$/, ", and $1")}.
            </p>
          )}
          {offlinePaymentInstructions?.trim() && (
            <p className="whitespace-pre-line text-sm text-foreground">
              {offlinePaymentInstructions.trim()}
            </p>
          )}
        </div>
      )}

      {scheduleList.map((row) => {
        const rowPaid = settledPaidTotal(row.lineItems);
        return (
          <section key={row.id} className="space-y-4" aria-label={labelForSchedule(row, invoices)}>
            <h3 className="text-sm font-semibold text-heading">{labelForSchedule(row, invoices)}</h3>
            {row.lineItems.map((item) => item.bankVerification ? (
              <BankVerificationNotice
                key={item.id}
                token={token}
                itemId={item.id}
                label={item.label || "this payment"}
                amountLabel={formatMoney(
                  item.status === "partially_paid" ? Math.max(0, item.amount - (item.paidAmount ?? 0)) : item.amount,
                  row.currency,
                )}
                verification={item.bankVerification}
                onChanged={async () => {
                  const next = await fetchPortalPayments(token);
                  setSchedules(next.schedules);
                  setInvoices(next.invoices);
                  setCheckoutReturn(null);
                }}
              />
            ) : null)}
            <SummaryBar
              schedule={row}
              invoice={row.invoiceId ? invoices.find((item) => item.id === row.invoiceId) ?? null : null}
              token={token}
              paidTotal={rowPaid}
              onlinePaymentsReady={onlinePaymentsReady}
              cardFeePercent={cardFeePercent}
              acceptsBankTransfer={acceptsBankTransfer}
              autopayOffered={autopayOffered}
              enrollAutopay={enrollAutopayBySchedule[row.id] === true}
              onEnrollAutopayChange={(next) => setEnrollAutopayBySchedule((prev) => ({ ...prev, [row.id]: next }))}
              businessToday={businessToday}
            />
            <AutopayControls
              token={token}
              scheduleId={row.id}
              offered={autopayOffered}
              enrollment={autopay.find((item) => item.scheduleId === row.id) ?? null}
              onChanged={() => {
                void fetchPortalPayments(token).then((next) => {
                  setSchedules(next.schedules);
                  setInvoices(next.invoices);
                  setAutopayOffered(next.autopayOffered);
                  setAutopay(next.autopay);
                });
              }}
            />
            {row.lineItems.length > 0 && (
              <PaymentTimeline
                items={row.lineItems}
                token={token}
                paidTotal={rowPaid}
                onlinePaymentsReady={onlinePaymentsReady}
                cardFeePercent={cardFeePercent}
                feeTaxRatePercent={row.invoiceId ? invoices.find((item) => item.id === row.invoiceId)?.taxRatePercent ?? null : null}
                acceptsBankTransfer={acceptsBankTransfer}
                enrollAutopay={enrollAutopayBySchedule[row.id] === true}
                businessToday={businessToday}
                balanceDue={row.invoiceId ? invoices.find((item) => item.id === row.invoiceId)?.balanceDue ?? null : null}
              />
            )}
            {row.notes && (
              <div
                className="rounded-xl px-4 py-3"
                style={{ background: "#F7F4F0", border: "1px solid #E8E2D8" }}
              >
                <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground mb-1.5">Notes from your venue</p>
                <p className="text-sm text-foreground leading-relaxed">{row.notes}</p>
              </div>
            )}
          </section>
        );
      })}

      {bareInvoices.map((invoice) => {
        const bal = invoice.balanceDue ?? invoice.total ?? 0;
        return (
          <section key={invoice.id} className="rounded-2xl border border-border bg-card p-6 space-y-2" aria-label={portalInvoiceLabel(invoice)}>
            <h3 className="text-sm font-semibold text-heading">{portalInvoiceLabel(invoice)}</h3>
            {invoice.amendsInvoiceId ? (
              <p className="text-xs text-muted-foreground">
                Additional charges on a separate invoice — not covered by your earlier payment plan.
              </p>
            ) : null}
            <p className="text-sm text-heading">
              Invoice total: {formatMoney(invoice.total ?? bal, currency)}
            </p>
            <p className="text-sm text-heading">
              Balance: {formatMoney(bal, currency)}
            </p>
            <p className="text-xs text-muted-foreground">
              {invoice.dueDate ? `Due ${formatDate(invoice.dueDate)}` : "No due date set"}
            </p>
            <p className="text-xs text-muted-foreground">{bareInvoiceNextStepCopy(bal)}</p>
          </section>
        );
      })}

      {/* Luv observations */}
      {luvObs.length > 0 && (
        <div className="space-y-2">
          {luvObs.map(obs => (
            <div
              key={obs.id}
              className="rounded-xl px-4 py-3 flex items-start gap-2.5"
              style={{
                background: obs.kind === "flag" ? "#FDF5F5" : obs.kind === "nudge" ? "#FFFBF0" : "#F7FBF8",
                border: `1px solid ${obs.kind === "flag" ? "#D8A7AA40" : obs.kind === "nudge" ? "#D4A01740" : "#B9D1C230"}`,
              }}
            >
              <span style={{ color: ROSE, fontSize: 14, lineHeight: 1.5 }}>💗</span>
              <p className="text-sm leading-relaxed" style={{ color: "#5A3235" }}>{obs.text}</p>
            </div>
          ))}
        </div>
      )}

      {/* Contact footer */}
      <div
        className="rounded-xl px-4 py-3 flex items-start gap-3"
        style={{ background: "#FDF5F5", border: `1px solid ${ROSE}20` }}
      >
        <span style={{ color: ROSE }}>💗</span>
        <div>
          <p className="text-xs font-semibold" style={{ color: "#5A3235" }}>Questions about payments?</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Contact your venue coordinator through the Messages tab or reach out directly.
          </p>
        </div>
      </div>
    </div>
  );
}
