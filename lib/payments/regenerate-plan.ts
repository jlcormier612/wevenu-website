/**
 * Which installments a regenerated payment plan adds.
 *
 * Collected, cancelled, partly paid and processing installments stay on the
 * plan. Only the money they do not already cover is split again. Once money
 * has been received there is no second initial payment, and an installment
 * keeps the date it already had when the plan cannot work one out.
 */
import type { SchedulePresetItem } from "@/lib/payments/constants";
import { allocatePresetAmounts, resolvePresetItemDueDate } from "@/lib/payments/starters";
import type { PaymentLineItem, PaymentObligationKind } from "@/lib/payments/types";

export type RegeneratedLine = {
  label: string;
  amount: number;
  dueDate: string | null;
  obligationKind: PaymentObligationKind;
  sortOrder: number;
};

type ExistingLine = Pick<
  PaymentLineItem,
  "status" | "amount" | "paidAmount" | "dueDate" | "obligationKind" | "sortOrder"
>;

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function isReplaced(line: ExistingLine): boolean {
  return line.status === "pending" || line.status === "overdue";
}

/** Money still to come on installments that regenerating leaves in place. */
function keptStillToCome(lines: readonly ExistingLine[]): number {
  return lines.reduce((sum, line) => {
    if (line.status !== "partially_paid" && line.status !== "processing") return sum;
    return sum + Math.max(0, Number(line.amount) - Number(line.paidAmount ?? 0));
  }, 0);
}

export function planRegeneratedLines(input: {
  presetItems: readonly SchedulePresetItem[];
  invoiceTotal: number;
  alreadyCollected: number;
  existing: readonly ExistingLine[];
  eventDate: string | null;
  bookingDate: string | null;
  /** The venue's own date. */
  today: string;
}): RegeneratedLine[] {
  const toSplit = roundMoney(
    input.invoiceTotal - input.alreadyCollected - keptStillToCome(input.existing),
  );
  if (input.presetItems.length === 0 || toSplit <= 0) return [];

  const paymentStarted = input.existing.some(
    (line) => line.status === "partially_paid" || line.status === "processing",
  ) || input.alreadyCollected > 0.009;
  const later = input.presetItems.filter((item) => item.timing.type !== "due_today");
  const items = paymentStarted && later.length > 0 ? later : [...input.presetItems];

  const pctTotal = items.reduce((sum, item) => sum + item.pctOfTotal, 0);
  const amounts = allocatePresetAmounts(
    toSplit,
    items.map((item) => ({ pctOfTotal: (item.pctOfTotal / pctTotal) * 100 })),
  );

  const replaced = input.existing
    .filter((line) => isReplaced(line) && line.dueDate)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const datesByKind = (kind: PaymentObligationKind) =>
    replaced.filter((line) => line.obligationKind === kind).map((line) => line.dueDate!);
  const planningDates = datesByKind("installment");
  // The initial payment's date is never a final date: it would ask for
  // everything on the day the plan started.
  const finalDate = datesByKind("final").at(-1)
    ?? replaced.filter((line) => line.obligationKind !== "deposit" && line.obligationKind !== "booking_retainer").at(-1)?.dueDate
    ?? null;

  let planningIndex = 0;
  const firstSort = input.existing
    .filter((line) => !isReplaced(line))
    .reduce((max, line) => Math.max(max, line.sortOrder + 1), 0);

  return items.map((item, i) => {
    const previous = item.obligationKind === "installment"
      ? planningDates[planningIndex++] ?? planningDates.at(-1) ?? finalDate
      : item.obligationKind === "final" ? finalDate : null;
    return {
      label: item.label,
      amount: amounts[i] ?? 0,
      dueDate: resolvePresetItemDueDate(item, {
        eventDate: input.eventDate,
        bookingDate: input.bookingDate,
        today: input.today,
      }) ?? previous,
      obligationKind: item.obligationKind,
      sortOrder: firstSort + i,
    };
  });
}
