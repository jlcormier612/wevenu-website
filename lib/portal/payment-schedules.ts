/**
 * Portal payment-schedule canonicalization.
 *
 * Booking Financial Architecture (Decision 5): one Payment Plan per Invoice.
 * When duplicate schedules share an invoice_id (seed re-application, accidental
 * re-create), portal surfaces must show ONE obligation set / ONE remaining
 * balance — never sum every overlapping schedule.
 *
 * Schedules for different invoices (legitimately distinct plans) and
 * grandfathered schedules with no invoice_id stay distinct.
 */

import { computePortalScheduleTotals } from "@/lib/portal/payment-totals";
import { invoicesWithoutPaymentPlan, type PortalInvoiceRef } from "@/lib/portal/payment-obligations";

export type PortalPaymentLineItem = {
  id: string;
  label: string;
  amount: number;
  dueDate: string | null;
  status: string;
  paidAmount?: number | null;
  refundedAmount?: number | null;
};

export type PortalPaymentScheduleLike = {
  id: string;
  title: string;
  invoiceId?: string | null;
  createdAt?: string | null;
  totalAmount?: number;
  lineItems: PortalPaymentLineItem[];
};

/** Newest schedule wins when multiple rows share the same invoice_id. */
export function selectCanonicalPaymentSchedules<T extends PortalPaymentScheduleLike>(
  schedules: T[],
): T[] {
  const byKey = new Map<string, T>();

  // Prefer highest createdAt; when equal / missing, keep first-seen stable then
  // allow a later higher id to break ties deterministically for tests.
  const ranked = [...schedules].sort((a, b) => {
    const ac = a.createdAt ?? "";
    const bc = b.createdAt ?? "";
    if (ac !== bc) return bc.localeCompare(ac);
    return b.id.localeCompare(a.id);
  });

  for (const s of ranked) {
    const key = s.invoiceId ? `invoice:${s.invoiceId}` : `schedule:${s.id}`;
    if (!byKey.has(key)) byKey.set(key, s);
  }

  // Preserve a stable presentation order: newest createdAt first (matches RPC).
  return [...byKey.values()].sort((a, b) => {
    const ac = a.createdAt ?? "";
    const bc = b.createdAt ?? "";
    if (ac !== bc) return bc.localeCompare(ac);
    return b.id.localeCompare(a.id);
  });
}

/** The invoice figures a plan is measured against, when the plan has an invoice. */
export type PortalInvoiceBalanceRef = {
  id: string;
  invoiceNumber?: string;
  displayName?: string | null;
  total?: number | null;
  balanceDue?: number | null;
  status?: string | null;
  dueDate?: string | null;
};

/**
 * True when the client still has this installment to pay. Money refunded from an
 * installment is owed again on another one, so the refunded installment is not
 * payable itself, and neither is one a credit has brought down to $0.
 */
export function isInstallmentStillOwed(line: {
  status: string;
  amount: number;
  paidAmount?: number | null;
  refundedAmount?: number | null;
}): boolean {
  const refunded = Number(line.refundedAmount ?? 0);
  const collected = Number(line.paidAmount ?? line.amount ?? 0);
  const fullyRefunded = refunded > 0.009 && refunded >= collected - 0.001;
  if (
    line.status === "paid"
    || line.status === "cancelled"
    || line.status === "refunded"
    || line.status === "partially_refunded"
    || fullyRefunded
  ) {
    return false;
  }
  return line.amount > 0;
}

/**
 * Once an invoice is paid in full or voided, no unpaid installment is still owed.
 * Paid and refunded history stays. A partly paid installment reads as paid for
 * what was received, and an unpaid one reads as $0.
 */
export function closeSettledPlanLines<T extends PortalPaymentScheduleLike>(
  schedules: T[],
  invoices: readonly (PortalInvoiceBalanceRef & { status?: string | null })[],
): T[] {
  return schedules.map((schedule) => {
    const invoice = schedule.invoiceId ? invoices.find((row) => row.id === schedule.invoiceId) : undefined;
    if (!invoice || invoice.status === "draft") return schedule;
    const voided = invoice.status === "void";
    const settled = invoice.balanceDue != null && Number(invoice.balanceDue) <= 0.009;
    if (!voided && !settled) return schedule;
    return {
      ...schedule,
      lineItems: (schedule.lineItems ?? []).map((line) => {
        if (line.status === "partially_paid") {
          return { ...line, status: "paid", amount: Number(line.paidAmount ?? 0) };
        }
        if (line.status === "pending" || line.status === "overdue") {
          return { ...line, status: "pending", amount: 0 };
        }
        return line;
      }),
    };
  });
}

/**
 * Plan total and remaining across canonical schedules. The invoice is the
 * record of what is owed; installments are only summed when there is none.
 */
export function planTotalsFromSchedules(
  schedules: PortalPaymentScheduleLike[],
  invoices: readonly PortalInvoiceBalanceRef[] = [],
): { total: number; remaining: number } {
  let total = 0;
  let remaining = 0;
  for (const schedule of selectCanonicalPaymentSchedules(schedules)) {
    const lines = computePortalScheduleTotals(schedule.lineItems);
    const invoice = schedule.invoiceId
      ? invoices.find((row) => row.id === schedule.invoiceId)
      : undefined;
    // A voided invoice is history. Counting its total as paid progress makes the
    // couple's home card read nearly complete while money is still owed.
    if (invoice?.status === "void" || invoice?.status === "draft") continue;
    total += invoice?.total ?? lines.planTotal;
    remaining += invoice?.balanceDue ?? lines.remaining;
  }
  // An issued invoice with no payment schedule is still owed. Couple home
  // remaining has to include it, the same way Couple Payments already does.
  for (const invoice of invoicesWithoutPaymentPlan(invoices as PortalInvoiceRef[], schedules)) {
    if (!(Number(invoice.balanceDue ?? 0) > 0.009) && !(Number(invoice.total ?? 0) > 0.009)) continue;
    total += Number(invoice.total ?? 0);
    remaining += Math.max(0, Number(invoice.balanceDue ?? 0));
  }
  return { total: Math.round(total * 100) / 100, remaining: Math.round(remaining * 100) / 100 };
}

/** Unpaid remaining across canonical schedules — refund-net, cancelled excluded. */
export function remainingBalanceFromSchedules(
  schedules: PortalPaymentScheduleLike[],
  invoices: readonly PortalInvoiceBalanceRef[] = [],
): number {
  return planTotalsFromSchedules(schedules, invoices).remaining;
}
