/**
 * A refund asks whether the client still owes the money. When they don't, the
 * invoice is credited by the balance the refund reopened, so no reminder goes out.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { computeInvoiceTotals } from "@/lib/invoices/constants";
import { discountForTotalReduction, exclusiveTaxAmountFromRollup } from "@/lib/invoices/exclusive-tax";
import type { InvoiceLineItemType } from "@/lib/invoices/types";

type Line = { type: InvoiceLineItemType; amount: number; taxRateMode?: "percent" | "fixed" | null; taxRateValue?: number | null };

/** Same steps as the app: add the discount, refresh percent tax, total. */
function totalAfterCredit(lines: Line[], credit: number): number {
  const discount = discountForTotalReduction(lines, credit);
  const next = [...lines, { type: "discount" as const, amount: discount }];
  return computeInvoiceTotals(next.map((l) => (
    l.type === "tax" && (l as Line).taxRateMode === "percent"
      ? { ...l, amount: exclusiveTaxAmountFromRollup(next, (l as Line).taxRateValue).taxAmount }
      : l
  ))).total;
}

const taxed: Line[] = [
  { type: "item", amount: 100 },
  { type: "tax", amount: 7, taxRateMode: "percent", taxRateValue: 7 },
];

describe("credit after a refund", () => {
  it("takes the amount off as is when there is no percent tax", () => {
    assert.equal(discountForTotalReduction([{ type: "item", amount: 10 }], 4), 4);
    const fixed: Line[] = [{ type: "item", amount: 10 }, { type: "tax", amount: 1, taxRateMode: "fixed", taxRateValue: 1 }];
    assert.equal(totalAfterCredit(fixed, 11), 0);
  });

  it("lowers a taxed invoice by the refund, not the refund plus tax", () => {
    assert.equal(totalAfterCredit(taxed, 53.5), 53.5);
    assert.equal(totalAfterCredit(taxed, 107), 0);
  });

  it("never leaves the client owing, and is at most a cent over", () => {
    for (let cents = 1; cents <= 10700; cents += 7) {
      const removed = Math.round(107 * 100 - totalAfterCredit(taxed, cents / 100) * 100);
      assert.ok(removed >= cents && removed <= cents + 1, `${cents} -> ${removed}`);
    }
  });
});

describe("refund flow", () => {
  const service = readFileSync(resolve("lib/payments/service.ts"), "utf8");
  const fn = service.slice(
    service.indexOf("export async function refundLineItem_"),
    service.indexOf("export async function alignIssuedInvoicePaymentPlan"),
  );
  const form = readFileSync(resolve("components/payments/payment-schedule-detail.tsx"), "utf8");

  it("reads the invoice before Stripe moves money", () => {
    assert.ok(fn.indexOf("const invoiceBefore") > 0);
    assert.ok(fn.indexOf("const invoiceBefore") < fn.indexOf("await refundStripePayment("));
  });

  it("credits before the plan is realigned, so nothing comes due", () => {
    assert.ok(fn.indexOf("applyPostPaymentCredit(") > fn.indexOf("reconcileInvoiceBalance("));
    assert.ok(fn.indexOf("applyPostPaymentCredit(") < fn.indexOf("await alignIssuedInvoicePaymentPlan("));
  });

  it("tells staff when the refund worked and the credit did not", () => {
    assert.match(fn, /ok: true,\s*warning: `The refund went through, but the invoice wasn't credited/);
    assert.match(form, /result\.warning/);
  });

  it("keeps the original amount on a refunded payment when nothing is owed", () => {
    assert.match(form, /!isPaid && !isRefunded && !isPartiallyRefunded && invoiceBalanceDue != null/);
  });

  it("does not call a fully credited invoice a draft", () => {
    const invoice = readFileSync(resolve("components/invoices/invoice-detail.tsx"), "utf8");
    assert.match(invoice, /\{status === "draft" && invoice\.total <= 0 && \(/);
  });

  it("needs an answer before the refund can be issued", () => {
    assert.match(form, /Does the client still owe this money\?/);
    assert.match(form, /asksIfOwed && stillOwed === null/);
  });
});
