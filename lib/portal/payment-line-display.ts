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
