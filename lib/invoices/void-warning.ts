import { formatCurrency } from "@/lib/invoices/constants";

const MONEY_EPS = 0.009;

/** What staff need to know before voiding, with the real amounts. */
export function voidInvoiceWarning(input: {
  /** Collected and not refunded. */
  paid: number;
  balanceDue: number;
  /** Bank payments started and not yet cleared. */
  processing: number;
}): { moneyPaid: boolean; lines: string[] } {
  const moneyPaid = input.paid > MONEY_EPS;
  const lines: string[] = [];
  if (moneyPaid) {
    lines.push(
      `${formatCurrency(input.paid)} has been paid. Voiding doesn't refund it.`,
      "If the client should get it back, an owner can refund it from the payment plan, before or after you void.",
    );
  }
  if (input.processing > MONEY_EPS) {
    lines.push(
      `A bank payment of ${formatCurrency(input.processing)} is still going through. If it clears after you void, it won't be applied, and you'll need to refund it in Stripe.`,
    );
  }
  lines.push(
    moneyPaid && input.balanceDue > MONEY_EPS
      ? `The client won't be able to pay the remaining ${formatCurrency(input.balanceDue)}.`
      : "The client won't be able to pay this invoice.",
  );
  return { moneyPaid, lines };
}
