/**
 * Amount a couple may be charged for one installment.
 * Never more than the installment still unpaid, and never more than the
 * linked invoice balance still owed.
 */

const MONEY_EPS = 0.009;

export function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function installmentStillDue(input: {
  amount: number;
  paidAmount?: number | null;
  status: string;
}): number {
  if (input.status === "partially_paid") {
    return Math.max(0, roundMoney(Number(input.amount) - Math.max(0, Number(input.paidAmount ?? 0))));
  }
  if (input.status === "pending" || input.status === "overdue") {
    return Math.max(0, roundMoney(Number(input.amount)));
  }
  return 0;
}

export function collectibleInstallmentAmount(input: {
  amount: number;
  paidAmount?: number | null;
  status: string;
  invoiceBalanceDue: number | null;
}): number {
  const remaining = installmentStillDue(input);
  if (input.invoiceBalanceDue == null) return remaining;
  return roundMoney(Math.min(remaining, Math.max(0, Number(input.invoiceBalanceDue))));
}

export function invoiceOpenToCouplePayment(input: {
  status: string | null | undefined;
  isCoupleVisible?: boolean | null;
}): boolean {
  if (!input.status) return false;
  if (input.status === "draft" || input.status === "void") return false;
  if (input.isCoupleVisible === false) return false;
  return true;
}

export function capturedInstallmentExceedsBalance(input: {
  installmentCollected: number;
  invoiceBalanceDue: number;
}): boolean {
  return roundMoney(input.installmentCollected) > roundMoney(input.invoiceBalanceDue) + MONEY_EPS;
}

/** Client-facing checkout refusal. Draft and void must not read as already paid. */
export function checkoutNotPayableMessage(input: {
  itemStatus: string;
  invoiceStatus?: string | null;
  isCoupleVisible?: boolean | null;
}): string {
  if (input.invoiceStatus === "draft") {
    return "This invoice is still a draft and is not available for payment.";
  }
  if (input.invoiceStatus === "void") {
    return "This invoice has been voided and cannot be paid.";
  }
  if (input.isCoupleVisible === false) {
    return "This invoice is not available for payment.";
  }
  if (input.itemStatus === "processing") {
    return "This bank payment is still processing.";
  }
  if (input.itemStatus === "paid" || input.itemStatus === "waived") {
    return "This payment has already been handled.";
  }
  return "This payment cannot be collected right now.";
}

export function staffCollectionBlockedMessage(invoiceStatus: string | null | undefined): string | null {
  if (invoiceStatus === "draft") return "A draft invoice cannot accept a recorded payment.";
  if (invoiceStatus === "void") return "A voided invoice cannot accept a recorded payment.";
  return null;
}

type CollectedFee = {
  feeKind?: string | null;
  fee: number;
  feeRefunded: number;
  feeTax: number;
  feeTaxRefunded: number;
};

function amountLeft(collected: number, refunded: number): number {
  return Math.max(0, roundMoney(collected - refunded));
}

/**
 * The payment fee, and its tax, that go back with a refund. Card rules require
 * a partial refund to return a matching share of a card fee. Shares are taken
 * from the running total, so several partial refunds return exactly the fee.
 * A Venmo / Zelle fee goes back only with a full refund.
 */
export function feeReturnedWithRefund(input: CollectedFee & {
  collected: number;
  /** Refunded toward the invoice so far, including this refund. */
  refundedTotal: number;
}): { fee: number; feeTax: number } {
  const full = input.refundedTotal >= input.collected - 0.001;
  const share = full ? 1 : input.feeKind === "venmo_zelle" ? 0 : input.refundedTotal / input.collected;
  return {
    fee: amountLeft(roundMoney(input.fee * share), input.feeRefunded),
    feeTax: amountLeft(roundMoney(input.feeTax * share), input.feeTaxRefunded),
  };
}

/**
 * Splits a refund made in Stripe that isn't on record yet. Stripe only reports
 * one total, which covers the installment, its card fee and the fee's tax. The
 * three parts always add up to what Stripe returned, so a repeated notice
 * finds nothing left to record.
 */
export function installmentRefundFromStripe(input: CollectedFee & {
  stripeRefundedTotal: number;
  collected: number;
  refunded: number;
}): { amount: number; fee: number; feeTax: number } {
  const added = roundMoney(
    input.stripeRefundedTotal - input.refunded - input.feeRefunded - input.feeTaxRefunded,
  );
  const refundable = amountLeft(input.collected, input.refunded);
  const feeLeft = amountLeft(input.fee, input.feeRefunded);
  const feeTaxLeft = amountLeft(input.feeTax, input.feeTaxRefunded);
  if (!(added > 0) || !(refundable > 0)) return { amount: 0, fee: 0, feeTax: 0 };
  if (added >= roundMoney(refundable + feeLeft + feeTaxLeft)) {
    return { amount: refundable, fee: feeLeft, feeTax: feeTaxLeft };
  }

  const share = input.feeKind === "venmo_zelle"
    ? 0
    : input.stripeRefundedTotal / (input.collected + input.fee + input.feeTax);
  let fee = amountLeft(roundMoney(input.fee * share), input.feeRefunded);
  let feeTax = amountLeft(roundMoney(input.feeTax * share), input.feeTaxRefunded);
  let amount = roundMoney(added - fee - feeTax);
  if (amount <= 0) {
    amount = Math.min(added, refundable);
    fee = 0;
    feeTax = 0;
  }
  if (amount > refundable) {
    const extra = roundMoney(amount - refundable);
    const toFee = Math.min(extra, amountLeft(feeLeft, fee));
    amount = refundable;
    fee = roundMoney(fee + toFee);
    feeTax = roundMoney(feeTax + extra - toFee);
  }
  return { amount, fee, feeTax };
}
