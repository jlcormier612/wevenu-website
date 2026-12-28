/**
 * Whether a payment line may receive a client payment reminder.
 * Overdue reminders are created after the line flips to overdue; upcoming
 * reminders only apply while the line is still pending/partial.
 */

export const PAYMENT_REMINDER_TERMINAL_STATUSES = [
  "paid",
  "cancelled",
  "refunded",
  "partially_refunded",
] as const;

export type PaymentReminderLine = {
  status: string;
  amount: number;
  paid_amount?: number | null;
  refunded_amount?: number | null;
};

export type PaymentReminderEligibility =
  | { eligible: true }
  | {
      eligible: false;
      reason: "missing" | "terminal" | "zero_balance" | "processing" | "wrong_phase";
      terminalSkip: boolean;
    };

export function paymentLineOutstanding(item: PaymentReminderLine): number {
  if (item.status === "cancelled") return 0;
  if (item.status === "paid" && item.paid_amount == null) return 0;
  if (item.status === "refunded") return 0;
  const paid = Number(item.paid_amount ?? 0);
  const refunded = Number(item.refunded_amount ?? 0);
  return Math.max(0, Number(item.amount) - paid + refunded);
}

export function paymentLineStillOwes(item: PaymentReminderLine): boolean {
  if (PAYMENT_REMINDER_TERMINAL_STATUSES.includes(item.status as (typeof PAYMENT_REMINDER_TERMINAL_STATUSES)[number])) {
    return false;
  }
  return paymentLineOutstanding(item) > 0;
}

/** What a reminder asks for: what is left on the installment, never more than the invoice still owes. */
export function paymentReminderAmount(
  item: PaymentReminderLine,
  invoiceBalanceDue?: number | null,
): number {
  const outstanding = paymentLineOutstanding(item);
  const amount = invoiceBalanceDue == null
    ? outstanding
    : Math.min(outstanding, Math.max(0, Number(invoiceBalanceDue)));
  return Math.round(amount * 100) / 100;
}

/** Draft, void, paid, and couple-hidden invoices must not dun the couple. */
export function invoiceAllowsPaymentReminder(
  status: string | null | undefined,
  isCoupleVisible: boolean | null | undefined = true,
  balanceDue?: number | null,
): boolean {
  if (status === "draft" || status === "void" || status === "paid") return false;
  if (balanceDue != null && Number(balanceDue) <= 0.009) return false;
  if (isCoupleVisible === false) return false;
  return true;
}

export function isPaymentLineEligibleForReminder(
  item: PaymentReminderLine | null | undefined,
  reminderType: string,
): PaymentReminderEligibility {
  if (!item) {
    return { eligible: false, reason: "missing", terminalSkip: true };
  }
  if (item.status === "processing") {
    return { eligible: false, reason: "processing", terminalSkip: false };
  }
  if (PAYMENT_REMINDER_TERMINAL_STATUSES.includes(item.status as (typeof PAYMENT_REMINDER_TERMINAL_STATUSES)[number])) {
    return { eligible: false, reason: "terminal", terminalSkip: true };
  }
  if (paymentLineOutstanding(item) <= 0) {
    return { eligible: false, reason: "zero_balance", terminalSkip: true };
  }

  const isOverdueReminder = reminderType === "overdue";
  if (isOverdueReminder) {
    if (item.status === "overdue" || item.status === "pending" || item.status === "partially_paid") {
      return { eligible: true };
    }
    return { eligible: false, reason: "wrong_phase", terminalSkip: true };
  }

  // Upcoming / before-due: the overdue detector owns the line after the flip.
  if (item.status === "pending" || item.status === "partially_paid") {
    return { eligible: true };
  }
  return { eligible: false, reason: "wrong_phase", terminalSkip: true };
}

export type PastDueOverdueStart = "pending_flip" | "partial_keep_status" | "none";

/**
 * A line whose due date has already passed.
 * pending still flips to overdue.
 * partially_paid keeps that status so the recorded partial payment stays visible,
 * and starts the overdue reminder series once.
 */
export function pastDueOverdueStart(
  line: PaymentReminderLine,
  hasExistingOverdueReminder: boolean,
): PastDueOverdueStart {
  if (!paymentLineStillOwes(line)) return "none";
  if (line.status === "pending") return "pending_flip";
  if (line.status !== "partially_paid") return "none";
  if (hasExistingOverdueReminder) return "none";
  return "partial_keep_status";
}
