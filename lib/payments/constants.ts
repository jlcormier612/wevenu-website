/**
 * Payments reference data and display helpers (Sprint 16).
 */
import { formatMoneyDisplay } from "@/lib/money/format";
import type { PaymentItemStatus, PaymentObligationKind, PaymentPlanReviewStatus, PaymentSchedule, PaymentScheduleStatus, PaymentLineItem } from "@/lib/payments/types";

export type Option = { value: string; label: string };

export const PAYMENT_METHODS: Option[] = [
  { value: "cash",          label: "Cash" },
  { value: "check",         label: "Check" },
  { value: "bank_transfer", label: "Bank Transfer / ACH" },
  { value: "credit_card",   label: "Credit Card" },
  { value: "venmo",         label: "Venmo / Zelle" },
  { value: "stripe",        label: "Stripe" },
  { value: "other",         label: "Other" },
];

export function paymentMethodLabel(value: string | null): string {
  if (!value) return "";
  return PAYMENT_METHODS.find((m) => m.value === value)?.label ?? value;
}

/** Offline methods the venue preference surface can name. */
const PREFERENCE_OFFLINE_METHODS = ["check", "cash", "bank_transfer", "other"];

/**
 * Methods a coordinator may record against. Uses Venue Payment Collection
 * Preferences. Online-only or missing offline methods fall back to the
 * preference offline set (check, cash, ACH, other) — not card or Stripe.
 * Venmo / Zelle is always offered so Phase 2 fee recording stays available.
 */
export function offlineRecordMethodOptions(acceptedMethods?: string[] | null): Option[] {
  const accepted = (acceptedMethods ?? [])
    .map((m) => (m === "ach" ? "bank_transfer" : m))
    .filter((m) => m !== "online");
  const allowed = accepted.length > 0 ? accepted : PREFERENCE_OFFLINE_METHODS;
  const include = new Set([...allowed, "venmo"]);
  return PAYMENT_METHODS.filter((m) => include.has(m.value));
}

export const STATUS_LABEL: Record<PaymentItemStatus, string> = {
  pending:            "Pending",
  processing:         "Processing",
  overdue:            "Overdue",
  partially_paid:     "Partially Paid",
  paid:               "Paid",
  cancelled:          "Cancelled",
  partially_refunded: "Partially Refunded",
  refunded:           "Refunded",
};

export function formatMoney(
  amount: number | null | undefined,
  currency = "USD",
): string {
  return formatMoneyDisplay(amount, currency);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return new Date(Number(y), Number(m) - 1, Number(d)).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric",
  });
}

export function daysUntil(iso: string): number {
  const dateOnly = iso.slice(0, 10);
  const [year, month, day] = dateOnly.split("-").map(Number);
  const target = Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)
    ? new Date(year, month - 1, day)
    : new Date(iso);
  target.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

/**
 * Overdue, including a partly paid installment whose date has passed. Only
 * unpaid installments are ever saved as "overdue", so the partly paid ones are
 * checked against the venue's own date. Nothing is owed on a paid invoice.
 */
export function isInstallmentOverdue(
  item: Pick<PaymentLineItem, "status" | "amount" | "paidAmount" | "dueDate">,
  invoiceStatus: string | null | undefined,
  today: string | undefined,
): boolean {
  // A $0 installment left by a credit owes nothing.
  if (item.status === "overdue") return item.amount == null || Number(item.amount) > 0;
  return item.status === "partially_paid"
    && invoiceStatus !== "paid"
    && today != null && item.dueDate != null && item.dueDate < today
    && item.amount - (item.paidAmount ?? 0) > 0.009;
}

/**
 * What a payment plan still owes. A credit can lower the invoice before the
 * plan is updated, so the plan never shows more than the invoice balance.
 */
export function paymentPlanBalance(
  planTotal: number,
  totalPaid: number,
  invoiceBalanceDue?: number | null,
): number {
  const balance = planTotal - totalPaid;
  if (invoiceBalanceDue == null) return balance;
  return Math.round(Math.min(balance, Math.max(0, invoiceBalanceDue)) * 100) / 100;
}

/**
 * A paid invoice closes its plan: nothing is left to collect, so a plan whose
 * installments still add up to an older total is history, not a problem.
 */
export function planClosedByPaidInvoice(
  invoice: { status: string; balanceDue: number } | null | undefined,
  lines: readonly { status: string }[],
): boolean {
  return Boolean(
    invoice
    && invoice.status === "paid"
    && invoice.balanceDue <= 0.009
    && !lines.some((line) => line.status === "processing"),
  );
}

/** The total to show for a plan. A closed plan shows what the invoice came to. */
export function planDisplayTotal(
  schedule: Pick<PaymentSchedule, "totalAmount" | "invoiceStatus" | "invoiceTotal">,
  scheduleStatus: PaymentScheduleStatus,
): number {
  return schedule.invoiceStatus === "paid" && scheduleStatus === "complete" && schedule.invoiceTotal != null
    ? schedule.invoiceTotal
    : schedule.totalAmount;
}

/**
 * Stored rows can keep status "paid" after a refund. The refunded amount is
 * the truth: a fully refunded installment is refunded, and a partial refund
 * is partially refunded, even when the stored status was left behind.
 */
export function refundAwareInstallmentStatus(line: {
  status: string;
  amount?: number | null;
  paidAmount?: number | null;
  refundedAmount?: number | null;
}): string {
  if (line.status === "cancelled" || line.status === "refunded" || line.status === "partially_refunded") {
    return line.status;
  }
  const refunded = Number(line.refundedAmount ?? 0);
  if (!(refunded > 0.009)) return line.status;
  const collected = Number(line.paidAmount ?? line.amount ?? 0);
  if (refunded >= collected - 0.001) return "refunded";
  return "partially_refunded";
}

function installmentDueToday(
  item: Pick<PaymentLineItem, "status" | "amount" | "paidAmount" | "dueDate">,
  today: string | undefined,
): boolean {
  if (!today || item.dueDate !== today) return false;
  if (item.status === "pending" || item.status === "overdue") return Number(item.amount) > 0.009;
  if (item.status === "partially_paid") return item.amount - (item.paidAmount ?? 0) > 0.009;
  return false;
}

/** Derive the schedule-level status from its line items. `today` is the venue's date. */
export function deriveScheduleStatus(
  items: PaymentLineItem[],
  invoiceStatus?: string | null,
  today?: string,
): PaymentScheduleStatus {
  if (invoiceStatus === "void") return "voided";
  if (items.length === 0) return "no_payments";
  const active = items
    .filter((i) => i.status !== "cancelled")
    .map((i) => ({ ...i, status: refundAwareInstallmentStatus(i) as PaymentLineItem["status"] }));
  if (active.length === 0) return "no_payments";
  const processing = active.some((i) => i.status === "processing");
  // A paid invoice has nothing left to collect, whatever its installments still say.
  if (invoiceStatus === "paid" && !processing) return "complete";
  // A draft plan has not been sent. Due-today or stored overdue lines are not
  // money the couple was asked to pay, so they are not Needs Attention.
  if (invoiceStatus === "draft") return processing ? "processing" : "on_track";
  if (active.some((i) => isInstallmentOverdue(i, invoiceStatus, today) || i.status === "refunded" || i.status === "partially_refunded")) return "attention";
  if (active.some((i) => installmentDueToday(i, today))) return "attention";
  if (active.every((i) => i.status === "paid")) {
    // Installments can still say paid after a full refund while the invoice owes the money again.
    if (invoiceStatus && invoiceStatus !== "paid") return "attention";
    return "complete";
  }
  if (processing) return "processing";
  return "on_track";
}

/**
 * What one installment still contributes to the plan. A refunded installment
 * keeps its original amount on record, and the refunded money is owed again on
 * another installment, so only what was kept counts here.
 */
export function installmentPlanAmount(line: {
  amount: number;
  status?: string;
  paidAmount?: number | null;
  refundedAmount?: number | null;
}): number {
  if (line.status === "cancelled") return 0;
  const amount = Number(line.amount) || 0;
  const refunded = Number(line.refundedAmount ?? 0);
  if ((line.status !== "refunded" && line.status !== "partially_refunded") || !(refunded > 0)) return amount;
  const kept = Math.max(0, Number(line.paidAmount ?? amount) - refunded);
  return Math.round(Math.min(amount, kept) * 100) / 100;
}

/**
 * Payment-plan overview copy from authoritative installment + invoice state.
 * Example: Sent / Partially Paid / 1 of 4 installments paid / $8,000 paid / $24,000 remaining.
 */
export function paymentPlanOverview(input: {
  invoiceStatus: string | null | undefined;
  invoiceBalanceDue?: number | null;
  items: readonly (Pick<PaymentLineItem, "status" | "amount" | "paidAmount"> & { refundedAmount?: number | null })[];
}): {
  invoiceLabel: string;
  paidInstallments: number;
  totalInstallments: number;
  paidAmount: number;
  remainingAmount: number;
  summaryLine: string;
} {
  const active = input.items
    .filter((i) => i.status !== "cancelled")
    .map((i) => ({ ...i, status: refundAwareInstallmentStatus(i) }));
  const paidInstallments = active.filter((i) => {
    if (i.status === "paid") return true;
    if (i.status !== "partially_refunded") return false;
    const kept = Math.max(0, Number(i.paidAmount ?? i.amount) - Number(i.refundedAmount ?? 0));
    return kept > 0.009;
  }).length;
  const totalInstallments = active.length;
  const paidAmount = computeTotalPaid(active as PaymentLineItem[]);
  const planTotal = active.reduce((sum, i) => sum + installmentPlanAmount(i), 0);
  const planRemaining = Math.max(0, planTotal - paidAmount);
  const remainingAmount = input.invoiceBalanceDue != null
    ? Math.max(0, Number(input.invoiceBalanceDue))
    : planRemaining;
  let invoiceLabel = "Sent";
  if (input.invoiceStatus === "paid" || remainingAmount <= 0) invoiceLabel = "Paid";
  else if (input.invoiceStatus === "partially_paid" || paidAmount > 0) {
    invoiceLabel = "Partially Paid";
  } else if (input.invoiceStatus === "draft") invoiceLabel = "Draft";
  else if (input.invoiceStatus === "void") invoiceLabel = "Void";
  const money = (n: number) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);
  const summaryLine = [
    invoiceLabel,
    totalInstallments > 0
      ? `${paidInstallments} of ${totalInstallments} installments paid`
      : null,
    `${money(paidAmount)} paid`,
    `${money(remainingAmount)} remaining`,
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    invoiceLabel,
    paidInstallments,
    totalInstallments,
    paidAmount,
    remainingAmount,
    summaryLine,
  };
}

/** Statuses holding money that can be given back, including a partly paid installment. */
export const REFUNDABLE_STATUSES = ["paid", "partially_paid", "partially_refunded"] as const;

export function isRefundableStatus(status: string): boolean {
  return (REFUNDABLE_STATUSES as readonly string[]).includes(status);
}

/** Payment history line for a refund, naming any fee that went back with it. */
export function refundActivityTitle(outcome: {
  stripeRefundTotal: number;
  feeRefundedNow: number;
  feeTaxRefundedNow: number;
}): string {
  const fees = [
    outcome.feeRefundedNow > 0 ? `${formatMoney(outcome.feeRefundedNow)} payment fee` : null,
    outcome.feeTaxRefundedNow > 0 ? `${formatMoney(outcome.feeTaxRefundedNow)} fee tax` : null,
  ].filter(Boolean).join(" and ");
  return `Refund issued: ${formatMoney(outcome.stripeRefundTotal)}${fees ? ` (includes ${fees})` : ""}`;
}

/** Total amount actually retained across collected line items, net of any refund (TR-M3). */
export function computeTotalPaid(items: PaymentLineItem[]): number {
  return items
    .filter(
      (i) =>
        i.status === "paid"
        || i.status === "partially_paid"
        || i.status === "partially_refunded"
        || i.status === "refunded",
    )
    .reduce((sum, i) => sum + (i.paidAmount ?? i.amount) - (i.refundedAmount ?? 0), 0);
}

/**
 * Booking Financial Architecture Phase 3c — "Payment Plans should NEVER
 * automatically move... surface a clear Needs Review state." A direct
 * comparison, not a timestamp or revision counter: current whenever the
 * schedule's own total matches its Invoice's total right now, or whenever
 * a coordinator already reviewed and accepted this exact mismatch.
 */
export function paymentPlanReviewStatus(
  schedule: Pick<PaymentSchedule, "totalAmount" | "acknowledgedInvoiceTotal">,
  invoiceTotal: number | null,
): PaymentPlanReviewStatus {
  if (invoiceTotal == null) return "current"; // no linked invoice — nothing to compare against
  if (schedule.totalAmount === invoiceTotal) return "current";
  if (schedule.acknowledgedInvoiceTotal === invoiceTotal) return "current";
  return "needs_review";
}

export const OBLIGATION_KIND_OPTIONS: { value: PaymentObligationKind; label: string }[] = [
  { value: "deposit", label: "Initial Payment" },
  { value: "booking_retainer", label: "Booking Retainer" },
  { value: "installment", label: "Planning Payment" },
  { value: "final", label: "Final Payment" },
  { value: "other", label: "Other" },
];

export function obligationKindLabel(kind: PaymentObligationKind | null | undefined): string {
  if (!kind) return "";
  return OBLIGATION_KIND_OPTIONS.find((o) => o.value === kind)?.label ?? kind;
}

/**
 * Reusable payment timing rule for starters / presets.
 * Stored schedules keep concrete due_date only — the rule is not re-stored on lines.
 *
 * Preferred customer-facing anchors (new schedules):
 *   due_today | after_execution | before_event | on_event | specific date (dueDate override)
 *
 * Legacy (still resolve for already-created templates/schedules):
 *   at_booking | after_booking — never offer as preferred new builder choices.
 *
 * before_event days 0 ≡ on_event (event day). Those stay distinct from due_today /
 * at_booking (agreement/booking anchors, not the event calendar day).
 */
export type PaymentTiming =
  | { type: "due_today" }
  | { type: "after_execution"; days: number }
  | { type: "before_event"; days: number }
  | { type: "on_event" }
  /** @deprecated Prefer due_today for new schedules. Kept for existing presets/templates. */
  | { type: "at_booking" }
  /** @deprecated Prefer after_execution for new schedules. Kept for existing templates. */
  | { type: "after_booking"; days: number };

export type SchedulePresetItem = {
  label: string;
  pctOfTotal: number;
  timing: PaymentTiming;
  /** Authoritative — never re-derived from label later. */
  obligationKind: PaymentObligationKind;
};

/** Schedule template presets for quick setup — structures only; amounts derive from the linked invoice. */
export type SchedulePreset = {
  id: string;
  label: string;
  description: string;
  items: SchedulePresetItem[];
};

/**
 * Hello to Cheers payment-plan starters + legacy certified splits.
 * Percentages: keep existing thirds / 50-50 / 30-70 math; wedding_four uses
 * equal quarters as structure (not a venue deposit policy).
 * Do not invent cancellation fees, late fees, or legal payment language here.
 */
export const SCHEDULE_PRESETS: SchedulePreset[] = [
  {
    id: "thirds",
    label: "Standard Wedding — 3 Payments",
    description: "Initial payment due today, a planning payment, and final payment before the event.",
    items: [
      { label: "Initial Payment", pctOfTotal: 33.33, timing: { type: "due_today" }, obligationKind: "deposit" },
      { label: "Planning Payment", pctOfTotal: 33.33, timing: { type: "before_event", days: 90 }, obligationKind: "installment" },
      { label: "Final Payment", pctOfTotal: 33.34, timing: { type: "before_event", days: 30 }, obligationKind: "final" },
    ],
  },
  {
    id: "wedding_four",
    label: "Standard Wedding — 4 Payments",
    description: "Initial payment due today, two planning payments, and final payment before the event.",
    items: [
      { label: "Initial Payment", pctOfTotal: 25, timing: { type: "due_today" }, obligationKind: "deposit" },
      { label: "Planning Payment 1", pctOfTotal: 25, timing: { type: "before_event", days: 120 }, obligationKind: "installment" },
      { label: "Planning Payment 2", pctOfTotal: 25, timing: { type: "before_event", days: 60 }, obligationKind: "installment" },
      { label: "Final Payment", pctOfTotal: 25, timing: { type: "before_event", days: 30 }, obligationKind: "final" },
    ],
  },
  {
    id: "custom",
    label: "Custom Payment Schedule",
    description: "Build a payment schedule that matches the way your venue does business.",
    items: [],
  },
  {
    id: "fifty_fifty",
    label: "50% Initial + 50% Final",
    description: "Half due today, half before the event (certified split).",
    items: [
      { label: "Initial Payment (50%)", pctOfTotal: 50, timing: { type: "due_today" }, obligationKind: "deposit" },
      { label: "Final Payment (50%)", pctOfTotal: 50, timing: { type: "before_event", days: 30 }, obligationKind: "final" },
    ],
  },
  {
    id: "deposit_30_70",
    label: "30% Initial + 70% Final",
    description: "Smaller initial payment due today, larger final before the event (certified split).",
    items: [
      { label: "Initial Payment (30%)", pctOfTotal: 30, timing: { type: "due_today" }, obligationKind: "deposit" },
      { label: "Final Payment (70%)", pctOfTotal: 70, timing: { type: "before_event", days: 30 }, obligationKind: "final" },
    ],
  },
  {
    id: "fifty_25_25",
    label: "50% Initial + 25% + 25%",
    description: "Half due today, then two even planning/final payments before the event.",
    items: [
      { label: "Initial Payment (50%)", pctOfTotal: 50, timing: { type: "due_today" }, obligationKind: "deposit" },
      { label: "Planning Payment (25%)", pctOfTotal: 25, timing: { type: "before_event", days: 60 }, obligationKind: "installment" },
      { label: "Final Payment (25%)", pctOfTotal: 25, timing: { type: "before_event", days: 14 }, obligationKind: "final" },
    ],
  },
];
