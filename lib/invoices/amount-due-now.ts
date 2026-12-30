/**
 * Invoice "Amount Due Now" — next open payment-schedule installment that is
 * actually payable now, not the full outstanding balance (Balance Remaining)
 * and not a future installment.
 */

export type AmountDueNowLine = {
  amount: number;
  /** Money already received on this installment. Used when status is partially_paid. */
  paidAmount?: number | null;
  dueDate: string | null;
  status: string;
  label?: string;
  obligationKind?: string | null;
};

type NextInstallmentFields = {
  amount: number;
  dueDate: string | null;
  label: string | null;
  obligationKind: string | null;
};

export type AmountDueNowResult =
  | ({ kind: "next_installment" } & NextInstallmentFields)
  | ({ kind: "scheduled_future" } & NextInstallmentFields)
  | { kind: "paid_in_full" }
  | { kind: "no_amount" }
  | { kind: "balance_only"; reason: "no_schedule" | "no_open_lines" };

const OPEN_STATUSES = new Set(["pending", "overdue", "processing", "partially_paid"]);

/** Date-only YYYY-MM-DD: missing date is treated as due now. */
export function isInstallmentCurrentlyDue(dueDate: string | null, today: string): boolean {
  if (!dueDate) return true;
  return dueDate <= today;
}

/** Next open schedule line by due date (nulls last), then sort order if provided. */
export function pickNextOpenPaymentLine<T extends AmountDueNowLine & { sortOrder?: number }>(
  lines: T[],
): T | null {
  const open = lines.filter((l) => {
    if (!OPEN_STATUSES.has(l.status)) return false;
    const paid = l.status === "partially_paid" ? Number(l.paidAmount ?? 0) : 0;
    return Math.max(0, Math.round((Number(l.amount) - paid) * 100) / 100) > 0;
  });
  if (open.length === 0) return null;
  return [...open].sort((a, b) => {
    const ad = a.dueDate ?? "9999-99-99";
    const bd = b.dueDate ?? "9999-99-99";
    if (ad !== bd) return ad.localeCompare(bd);
    return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
  })[0] ?? null;
}

/** Lines a client can still start paying. A bank payment in flight is not one of them. */
export function linesNotInFlight<T extends { status: string }>(lines: T[]): T[] {
  return lines.filter((line) => line.status !== "processing");
}

function installmentFields(next: AmountDueNowLine, balanceDue?: number): NextInstallmentFields {
  const paid = next.status === "partially_paid" ? Number(next.paidAmount ?? 0) : 0;
  const stillDue = Math.max(0, Math.round((next.amount - paid) * 100) / 100);
  const capped = balanceDue == null
    ? stillDue
    : Math.max(0, Math.round(Math.min(stillDue, Math.max(0, balanceDue)) * 100) / 100);
  return {
    amount: capped,
    dueDate: next.dueDate,
    label: next.label ?? null,
    obligationKind: next.obligationKind ?? null,
  };
}

/**
 * Resolve the customer-facing "Amount Due Now" figure.
 * When a linked schedule exists, use the next open line amount.
 * When that line's due date is after `today`, it is scheduled — not payable now.
 * When there is no schedule (or no open lines) but balance remains, do not
 * mislabel the full balance as "due now" — callers should show an honest alt.
 */
export function resolveAmountDueNow(input: {
  balanceDue: number;
  scheduleLines: AmountDueNowLine[] | null;
  /** Venue-local calendar date (YYYY-MM-DD). Required to distinguish due-now vs future. */
  today?: string;
  /** Invoice total. A $0 draft with nothing collected is not paid in full. */
  invoiceTotal?: number | null;
  amountPaid?: number | null;
}): AmountDueNowResult {
  if (!(input.balanceDue > 0)) {
    const total = input.invoiceTotal;
    const paid = input.amountPaid ?? 0;
    if (total != null && !(total > 0) && !(paid > 0)) return { kind: "no_amount" };
    return { kind: "paid_in_full" };
  }

  if (input.scheduleLines == null) {
    return { kind: "balance_only", reason: "no_schedule" };
  }

  const next = pickNextOpenPaymentLine(input.scheduleLines);
  if (!next) {
    return { kind: "balance_only", reason: "no_open_lines" };
  }

  if (input.today && !isInstallmentCurrentlyDue(next.dueDate, input.today)) {
    return { kind: "scheduled_future", ...installmentFields(next, input.balanceDue) };
  }

  return { kind: "next_installment", ...installmentFields(next, input.balanceDue) };
}
