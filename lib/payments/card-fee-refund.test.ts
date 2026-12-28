/**
 * Card rules: a partial refund returns a matching share of the card fee. Before
 * this, the venue kept the whole fee until the payment was fully refunded.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { feeReturnedWithRefund, installmentRefundFromStripe, roundMoney } from "@/lib/payments/collectible";
import { refundActivityTitle } from "@/lib/payments/constants";

const card = { feeKind: "card", feeRefunded: 0, feeTax: 0, feeTaxRefunded: 0 };

describe("the card fee on a partial refund", () => {
  it("returns $15 of a $30 fee, and half its tax, when half of $1,000 is refunded", () => {
    assert.deepEqual(
      feeReturnedWithRefund({ ...card, collected: 1000, refundedTotal: 500, fee: 30, feeTax: 2.4 }),
      { fee: 15, feeTax: 1.2 },
    );
  });

  it("returns exactly the fee and tax across many uneven partial refunds", () => {
    for (const collected of [4, 10.63, 333.33, 1000, 4821.17]) {
      const fee = roundMoney(collected * 0.03);
      const feeTax = roundMoney(fee * 0.0825);
      const totals = { refunded: 0, feeRefunded: 0, feeTaxRefunded: 0 };
      while (totals.refunded < collected) {
        const next = roundMoney(Math.min(collected, totals.refunded + collected / 7));
        const back = feeReturnedWithRefund({ ...card, ...totals, collected, refundedTotal: next, fee, feeTax });
        assert.ok(back.fee >= 0 && back.feeTax >= 0);
        totals.refunded = next;
        totals.feeRefunded = roundMoney(totals.feeRefunded + back.fee);
        totals.feeTaxRefunded = roundMoney(totals.feeTaxRefunded + back.feeTax);
      }
      assert.deepEqual(totals, { refunded: collected, feeRefunded: fee, feeTaxRefunded: feeTax });
    }
  });

  it("keeps a Venmo / Zelle fee until the payment is fully refunded", () => {
    const venmo = { ...card, feeKind: "venmo_zelle", collected: 100, fee: 2 };
    assert.equal(feeReturnedWithRefund({ ...venmo, refundedTotal: 50 }).fee, 0);
    assert.equal(feeReturnedWithRefund({ ...venmo, refundedTotal: 100 }).fee, 2);
  });
});

describe("a partial refund made in Stripe", () => {
  it("counts the card fee as part of what Stripe returned", () => {
    assert.deepEqual(
      installmentRefundFromStripe({ ...card, collected: 1000, refunded: 0, fee: 30, stripeRefundedTotal: 515 }),
      { amount: 500, fee: 15, feeTax: 0 },
    );
  });

  it("always adds up to Stripe's total, so a repeated notice records nothing", () => {
    const base = { ...card, collected: 40, refunded: 0, fee: 1.2, feeTax: 0.1 };
    for (let total = 1; total <= 4130; total++) {
      const stripeRefundedTotal = total / 100;
      const split = installmentRefundFromStripe({ ...base, stripeRefundedTotal });
      assert.ok(split.amount > 0 && split.amount <= 40 && split.fee >= 0 && split.feeTax >= 0, String(total));
      assert.equal(roundMoney(split.amount + split.fee + split.feeTax), stripeRefundedTotal);
      const again = installmentRefundFromStripe({
        ...base, stripeRefundedTotal, refunded: split.amount, feeRefunded: split.fee, feeTaxRefunded: split.feeTax,
      });
      assert.equal(again.amount, 0);
    }
  });
});

it("the payment history names the fee and tax that went back", () => {
  assert.equal(
    refundActivityTitle({ stripeRefundTotal: 516.2, feeRefundedNow: 15, feeTaxRefundedNow: 1.2 }),
    "Refund issued: $516.20 (includes $15 payment fee and $1.20 fee tax)",
  );
  assert.equal(refundActivityTitle({ stripeRefundTotal: 20, feeRefundedNow: 0, feeTaxRefundedNow: 0 }), "Refund issued: $20");
});
