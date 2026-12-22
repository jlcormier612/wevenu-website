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
