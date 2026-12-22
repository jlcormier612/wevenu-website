/**
 * Phase 3 — optional autopay decisions.
 * Venue setting starts off. Charges use only an enrolled rental method,
 * never a tour-protection card. A revised installment does not auto-charge.
 */

import { computeMethodFeeAmount } from "@/lib/payments/method-fees";

export type VenueAutopayPrefs = {
  enabled: boolean;
};

export const DEFAULT_AUTOPAY_PREFS: VenueAutopayPrefs = {
  enabled: false,
};

export type AutopayEnrollmentStatus = "active" | "needs_acceptance" | "disabled" | "failed";

export type AutopayCardFunding = "credit" | "debit" | "prepaid" | "unknown";

export function normalizeAutopayPrefs(raw: unknown): VenueAutopayPrefs {
  const src =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return { enabled: src.enabled === true };
}

export function autopayOffered(prefs: VenueAutopayPrefs): boolean {
  return prefs.enabled === true;
}

function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Remaining installment dollars still owed on an unpaid line. */
export function installmentRemaining(amount: number, paidAmount: number | null | undefined): number {
  return roundMoney(Math.max(0, Number(amount) - Math.max(0, Number(paidAmount ?? 0))));
}

/**
 * Credit-card autopay may include the fee the client accepted at enrollment.
 * Debit, prepaid, unknown funding, and bank accounts pay the installment only.
 * A later venue fee-rate change does not raise the enrolled fee.
 */
export function autopayChargePlan(input: {
  installmentRemaining: number;
  invoiceBalanceDue: number | null;
  paymentMethodType: "card" | "us_bank_account";
  cardFunding: AutopayCardFunding | null;
  venueCardFeeOn: boolean;
  acceptedCardFeePercent: number | null;
}): { installmentAmount: number; feeAmount: number; chargeTotal: number; feeKind: "card" | null } {
  const remainingBalance = input.invoiceBalanceDue == null
    ? input.installmentRemaining
    : Math.max(0, Number(input.invoiceBalanceDue));
  const installmentAmount = roundMoney(Math.min(input.installmentRemaining, remainingBalance));
  const creditFee =
    input.paymentMethodType === "card"
    && input.cardFunding === "credit"
    && input.venueCardFeeOn
    && input.acceptedCardFeePercent != null
    && input.acceptedCardFeePercent > 0
    && installmentAmount > 0;
  const feeAmount = creditFee
    ? computeMethodFeeAmount(installmentAmount, input.acceptedCardFeePercent)
    : 0;
  return {
    installmentAmount,
    feeAmount,
    chargeTotal: roundMoney(installmentAmount + feeAmount),
    feeKind: feeAmount > 0 ? "card" : null,
  };
}

export function lineAmountAccepted(
  accepted: Record<string, number> | null | undefined,
  lineId: string,
  currentAmount: number,
): boolean {
  if (!accepted || !(lineId in accepted)) return false;
  return roundMoney(Number(accepted[lineId])) === roundMoney(currentAmount);
}

export function snapshotLineAmounts(
  lines: ReadonlyArray<{ id: string; amount: number; status: string }>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const line of lines) {
    if (line.status === "paid" || line.status === "cancelled" || line.status === "refunded") continue;
    out[line.id] = roundMoney(Number(line.amount));
  }
  return out;
}

export function invoiceVisibleToCouple(
  status: string | null | undefined,
  isCoupleVisible: boolean | null | undefined = true,
): boolean {
  if (!status) return true;
  if (status === "draft" || status === "void") return false;
  if (isCoupleVisible === false) return false;
  return true;
}

export function dueOnOrBefore(dueDate: string | null | undefined, venueToday: string): boolean {
  if (!dueDate) return false;
  return dueDate <= venueToday;
}
