/** How a client sees one installment's status, amount and payment method. */

type DisplayLine = {
  amount: number;
  paidAmount?: number | null;
  status: string;
  dueDate?: string | null;
};

/** An open installment that a credit brought down to $0. */
export function isNothingDueLine(line: Pick<DisplayLine, "amount" | "status">): boolean {
  return (line.status === "pending" || line.status === "overdue") && !(Number(line.amount) > 0);
}

/**
 * Only unpaid installments are saved as "overdue". A partly paid one whose
 * date has passed is overdue too.
 */
export function portalLineStatus<S extends string>(
  line: { status: S; dueDate?: string | null },
  businessToday: string | null,
): S | "overdue" {
  if (line.status === "partially_paid" && line.dueDate && businessToday
    && line.dueDate.slice(0, 10) < businessToday.slice(0, 10)) {
    return "overdue";
  }
  return line.status;
}

/** What is left on an installment, never more than its invoice still owes. */
export function portalLineDue(line: DisplayLine, invoiceBalanceDue?: number | null): number {
  const left = line.status === "partially_paid"
    ? Math.max(0, Number(line.amount) - Number(line.paidAmount ?? 0))
    : Number(line.amount);
  const due = invoiceBalanceDue == null ? left : Math.min(left, Math.max(0, Number(invoiceBalanceDue)));
  return Math.round(due * 100) / 100;
}

/**
 * What the client should read next to one installment: money they paid that was
 * kept after a refund, or money already received on a part-paid installment.
 */
export function portalLineNote(
  line: DisplayLine & { refundedAmount?: number | null; paymentMethod?: string | null },
  money: (amount: number) => string,
): string | null {
  const paid = Number(line.paidAmount ?? 0);
  if (line.status === "partially_refunded") {
    return `${money(Number(line.refundedAmount ?? 0))} of ${money(paid || Number(line.amount))} refunded`;
  }
  if (line.status !== "partially_paid" || !(paid > 0)) return null;
  const how = portalPaymentMethodLabel(line.paymentMethod);
  return how ? `${money(paid)} already ${how.charAt(0).toLowerCase()}${how.slice(1)}` : `${money(paid)} already paid`;
}

/** What was kept on a refunded installment. Null for any other installment. */
export function portalLineKept(
  line: DisplayLine & { refundedAmount?: number | null },
): number | null {
  if (line.status !== "refunded" && line.status !== "partially_refunded") return null;
  const kept = Number(line.paidAmount ?? line.amount) - Number(line.refundedAmount ?? 0);
  return Math.max(0, Math.round(kept * 100) / 100);
}

const METHOD_LABELS: Record<string, string> = {
  stripe: "Paid online",
  cash: "Paid in cash",
  check: "Paid by check",
  bank_transfer: "Paid by bank transfer",
  ach: "Paid by bank transfer",
  credit_card: "Paid by card",
  venmo: "Paid by Venmo / Zelle",
};

/** Plain wording for how a payment was made. Null when there is nothing useful to say. */
export function portalPaymentMethodLabel(method: string | null | undefined): string | null {
  if (!method || method === "other") return null;
  return METHOD_LABELS[method] ?? `Paid by ${method.replace(/_/g, " ")}`;
}
