/**
 * Exclusive percent tax on invoice rollups: (charges − discounts) × rate.
 * Deposits never enter the base. Existing tax lines are ignored when computing
 * a new/refreshed tax amount so tax cannot compound on itself.
 */

import { roundMoney } from "@/lib/commercial-selections/constants";
import { computeInvoiceTotals } from "@/lib/invoices/constants";
import { normalizePercent, taxableBaseFromRollups } from "@/lib/invoices/financial-terms";
import type { InvoiceLineItemType } from "@/lib/invoices/types";

export type TaxRollupLine = { type: InvoiceLineItemType; amount: number };

/** Lines that contribute to the exclusive-tax base (excludes tax + deposits). */
export function rollupLinesForExclusiveTax(lines: TaxRollupLine[]): TaxRollupLine[] {
  return lines.filter((l) => l.type !== "tax" && l.type !== "deposit");
}

/**
 * Freeze a percent-tax dollar amount from the authoritative rollup.
 * Returns 0 when the rate is missing/invalid or the taxable base is 0.
 */
export function exclusiveTaxAmountFromRollup(
  lines: TaxRollupLine[],
  taxRatePercent: number | string | null | undefined,
): { taxableBase: number; taxRatePercent: number | null; taxAmount: number } {
  const pct = normalizePercent(taxRatePercent);
  const { subtotal, discountAmount } = computeInvoiceTotals(rollupLinesForExclusiveTax(lines));
  const taxableBase = taxableBaseFromRollups(subtotal, discountAmount);
  if (pct == null || pct <= 0) {
    return { taxableBase, taxRatePercent: pct, taxAmount: 0 };
  }
  return {
    taxableBase,
    taxRatePercent: pct,
    taxAmount: roundMoney((taxableBase * pct) / 100),
  };
}

/**
 * Discount that lowers the invoice total by exactly `reduction`. Percent tax
 * falls along with the discount, so a discount for the full amount would take
 * too much off. When no cent lands exactly, the client gets the extra cent.
 */
export function discountForTotalReduction(
  lines: (TaxRollupLine & { taxRateMode?: "percent" | "fixed" | null; taxRateValue?: number | null })[],
  reduction: number,
): number {
  const target = roundMoney(reduction);
  const rates = lines
    .filter((l) => l.type === "tax" && l.taxRateMode === "percent" && l.taxRateValue != null)
    .map((l) => Number(l.taxRateValue));
  if (rates.length === 0 || !(target > 0)) return target;

  const base = rollupLinesForExclusiveTax(lines);
  const totalWith = (discount: number) => {
    const next: TaxRollupLine[] = [...base, { type: "discount", amount: discount }];
    const { subtotal, discountAmount } = computeInvoiceTotals(next);
    const tax = rates.reduce((sum, rate) => sum + exclusiveTaxAmountFromRollup(next, rate).taxAmount, 0);
    return roundMoney(subtotal - discountAmount + tax);
  };
  const before = totalWith(0);
  const estimate = roundMoney(target / (1 + rates.reduce((sum, rate) => sum + rate, 0) / 100));
  for (const cents of [-2, -1, 0, 1, 2]) {
    const discount = roundMoney(estimate + cents / 100);
    if (discount > 0 && roundMoney(before - totalWith(discount)) >= target) return discount;
  }
  return target;
}

/** Percentage discount frozen against charge subtotal only (same rollup as tax base charges). */
export function percentDiscountAmountFromRollup(
  lines: TaxRollupLine[],
  discountPercent: number | string | null | undefined,
): number {
  const pct = normalizePercent(discountPercent);
  if (pct == null || pct <= 0) return 0;
  const { subtotal } = computeInvoiceTotals(rollupLinesForExclusiveTax(lines));
  return roundMoney((subtotal * pct) / 100);
}
