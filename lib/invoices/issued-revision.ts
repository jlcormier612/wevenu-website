/**
 * Issued-invoice revision math.
 *
 * Collected receipts stay unchanged. The unpaid plan is reshaped so the
 * amount still collectible equals the revised balance due. A total below
 * the amount already paid leaves an overpayment; it does not refund.
 */

const MONEY_EPS = 0.009;

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export const ISSUED_REVISION_STATUSES = ["sent", "partially_paid", "paid"] as const;

export function isIssuedRevisionStatus(status: string): boolean {
  return (ISSUED_REVISION_STATUSES as readonly string[]).includes(status);
}

export type RevisionPlanLine = {
  id: string;
  label: string;
  amount: number;
  paidAmount: number | null;
  status: string;
  dueDate: string | null;
};

export type RevisionPlanAlignment = {
  closePartialIds: string[];
  amountUpdates: Array<{ id: string; amount: number }>;
  addAmount: number | null;
};

function openRemaining(line: RevisionPlanLine): number {
  if (line.status === "partially_paid") {
    return Math.max(0, roundMoney(line.amount - Number(line.paidAmount ?? 0)));
  }
  if (line.status === "pending" || line.status === "overdue") {
    return Math.max(0, roundMoney(line.amount));
  }
  return 0;
}

function isOpenLine(line: RevisionPlanLine): boolean {
  return line.status === "pending" || line.status === "overdue" || line.status === "partially_paid";
}

/**
 * Reshape unpaid installments to the revised balance.
 * Paid, refunded, cancelled, and processing rows are left alone.
 */
export function planIssuedRevisionAlignment(input: {
  balanceDue: number;
  lines: readonly RevisionPlanLine[];
  /**
   * When a refund puts money back on the invoice, that money keeps the
   * refunded installment's due date. It is not folded into a later installment.
   */
  increaseDueDate?: string | null;
}): RevisionPlanAlignment {
  const balanceDue = Math.max(0, roundMoney(input.balanceDue));
  const closePartialIds: string[] = [];
  const amountUpdates: Array<{ id: string; amount: number }> = [];

  if (balanceDue <= MONEY_EPS) {
    for (const line of input.lines) {
      if (line.status === "partially_paid") closePartialIds.push(line.id);
      else if ((line.status === "pending" || line.status === "overdue") && line.amount > MONEY_EPS) {
        amountUpdates.push({ id: line.id, amount: 0 });
      }
    }
    return { closePartialIds, amountUpdates, addAmount: null };
  }

  const open = input.lines.filter(isOpenLine);
  const currentOpen = roundMoney(open.reduce((sum, line) => sum + openRemaining(line), 0));
  let delta = roundMoney(balanceDue - currentOpen);

  if (open.length === 0) {
    return { closePartialIds, amountUpdates, addAmount: balanceDue };
  }

  if (Math.abs(delta) <= MONEY_EPS) {
    return { closePartialIds, amountUpdates, addAmount: null };
  }

  if (delta > 0) {
    if (input.increaseDueDate) {
      const sameDay = open.find((line) => line.dueDate === input.increaseDueDate);
      if (sameDay) {
        amountUpdates.push({ id: sameDay.id, amount: roundMoney(sameDay.amount + delta) });
        return { closePartialIds, amountUpdates, addAmount: null };
      }
      return { closePartialIds, amountUpdates, addAmount: delta };
    }
    const last = open[open.length - 1]!;
    amountUpdates.push({ id: last.id, amount: roundMoney(last.amount + delta) });
    return { closePartialIds, amountUpdates, addAmount: null };
  }

  for (let i = open.length - 1; i >= 0 && delta < -MONEY_EPS; i--) {
    const line = open[i]!;
    const reducible = openRemaining(line);
    if (reducible <= MONEY_EPS) continue;
    const reduceBy = Math.min(reducible, roundMoney(-delta));
    const nextAmount = roundMoney(line.amount - reduceBy);
    if (line.status === "partially_paid" && nextAmount <= Number(line.paidAmount ?? 0) + MONEY_EPS) {
      closePartialIds.push(line.id);
    } else {
      amountUpdates.push({ id: line.id, amount: Math.max(0, nextAmount) });
    }
    delta = roundMoney(delta + reduceBy);
  }

  return { closePartialIds, amountUpdates, addAmount: null };
}

/**
 * When a refund reopens a balance and nothing else is open, it is due when the
 * refunded installment was due. Money paid early must not become due sooner.
 */
export function remainingBalanceDueDate(
  lines: readonly Pick<RevisionPlanLine, "status" | "dueDate">[],
  today: string,
): string {
  return lines
    .filter((line) => line.status === "refunded" || line.status === "partially_refunded")
    .reduce((latest, line) => (line.dueDate && line.dueDate > latest ? line.dueDate : latest), today);
}

/** Due date for money a refund just put back on the invoice. A past date becomes today. */
export function refundReopenedDueDate(dueDate: string | null | undefined, today: string): string {
  if (!dueDate) return today;
  return dueDate < today ? today : dueDate;
}

export type OverpaymentActivity = {
  type: string;
  title?: string | null;
  description: string | null;
  createdAt?: string | null;
};

function creditAmountFromActivity(activity: OverpaymentActivity): number {
  if (activity.type !== "overpayment_credited") return 0;
  const encoded = /^amount:(-?\d+(?:\.\d+)?)/.exec(activity.description ?? "");
  const titled = /Overpayment credited: \$(\d+(?:\.\d+)?)/.exec(activity.title ?? "");
  const raw = encoded?.[1] ?? titled?.[1];
  if (!raw) return 0;
  const amount = Number(raw);
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}

function chronologicalActivities(activities: readonly OverpaymentActivity[]): OverpaymentActivity[] {
  return [...activities].sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
}

export function creditedOverpaymentFromActivities(
  activities: readonly OverpaymentActivity[],
): number {
  let total = 0;
  for (const activity of activities) total += creditAmountFromActivity(activity);
  return roundMoney(total);
}

/**
 * Credits that still apply to the overpayment currently on the invoice.
 * A credit settles the overpayment that was open when it was recorded.
 * Once that overpayment is cleared, a later overpayment starts over.
 */
export function creditsAppliedToCurrentOverpayment(
  activities: readonly OverpaymentActivity[],
): number {
  const ordered = chronologicalActivities(activities);
  let credits = 0;
  for (const activity of ordered) {
    if (activity.type === "overpayment_cleared") {
      credits = 0;
      continue;
    }
    credits = roundMoney(credits + creditAmountFromActivity(activity));
  }
  return roundMoney(credits);
}

export function unresolvedOverpaid(overpaid: number, credited: number): number {
  return Math.max(0, roundMoney(overpaid - credited));
}

export function unresolvedOverpaidFromActivities(
  overpaid: number,
  activities: readonly OverpaymentActivity[],
): number {
  if (overpaid <= MONEY_EPS) return 0;
  return unresolvedOverpaid(overpaid, creditsAppliedToCurrentOverpayment(activities));
}

export function hasOpenOverpaymentCredit(activities: readonly OverpaymentActivity[]): boolean {
  const ordered = chronologicalActivities(activities);
  let open = false;
  for (const activity of ordered) {
    if (activity.type === "overpayment_cleared") open = false;
    else if (creditAmountFromActivity(activity) > 0) open = true;
  }
  return open;
}

export function overpaymentCreditDescription(amount: number, note: string): string {
  return `amount:${roundMoney(amount).toFixed(2)}|${note.trim()}`;
}

/** Open installment amounts still waiting to be collected. */
export function openPlanRemaining(lines: readonly RevisionPlanLine[]): number {
  return roundMoney(lines.reduce((sum, line) => sum + openRemaining(line), 0));
}
