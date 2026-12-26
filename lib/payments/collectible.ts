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

/**
 * How much of a refund made in Stripe still has to be recorded against the
 * installment. Stripe's total includes any card fee and fee tax given back;
 * the installment only ever records what was collected toward the invoice.
 */
export function installmentRefundFromStripe(input: {
  stripeRefundedTotal: number;
  collected: number;
  refunded: number;
  feeRefunded: number;
  feeTaxRefunded: number;
}): number {
  const recorded = input.refunded + input.feeRefunded + input.feeTaxRefunded;
  const added = Math.round((input.stripeRefundedTotal - recorded) * 100) / 100;
  const refundable = Math.round((input.collected - input.refunded) * 100) / 100;
  return Math.max(0, Math.min(added, refundable));
}
