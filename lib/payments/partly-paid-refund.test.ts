/**
 * A partly paid installment holds real money, so it can be refunded.
 *
 * Found on Sandbox: a credit left a $6 installment with $4 owed. The client
 * paid the $4 online, the installment stayed partly paid, and a refund made in
 * Stripe was ignored while staff had no Refund button.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { remainingBalanceDueDate, refundReopenedDueDate } from "@/lib/invoices/issued-revision";
import { isRefundableStatus } from "@/lib/payments/constants";
import { refundLineItem } from "@/lib/payments/repository";

type Row = Record<string, unknown>;

function client(row: Row) {
  const patches: Row[] = [];
  const filters: unknown[][] = [];
  const query = (): Record<string, unknown> => {
    const chain: Record<string, unknown> = {
      eq: (...args: unknown[]) => { filters.push(["eq", ...args]); return chain; },
      in: (...args: unknown[]) => { filters.push(["in", ...args]); return chain; },
      or: (...args: unknown[]) => { filters.push(["or", ...args]); return chain; },
      maybeSingle: async () => ({ data: row }),
      select: async () => ({ data: [{ id: "line" }], error: null }),
    };
    return chain;
  };
  return {
    patches,
    filters,
    from: () => ({
      select: () => query(),
      update: (patch: Row) => { patches.push(patch); return query(); },
    }),
  };
}

const partlyPaid: Row = {
  status: "partially_paid", amount: 6, paid_amount: 4, refunded_amount: 0,
  method_fee_kind: "card", method_fee_amount: 0.12, method_fee_refunded_amount: 0,
  method_fee_tax_amount: 0, method_fee_tax_refunded_amount: 0,
};

describe("refunding a partly paid installment", () => {
  it("records part of it and returns the matching share of the card fee", async () => {
    const db = client(partlyPaid);
    const result = await refundLineItem(db as never, "venue", "line", 1);
    assert.ok(result.ok);
    assert.equal(result.newStatus, "partially_refunded");
    assert.equal(result.stripeRefundTotal, 1.03);
    assert.equal(db.patches[0]!.refunded_amount, 1);
    assert.equal(db.patches[0]!.method_fee_refunded_amount, 0.03);
  });

  it("refunds what was paid, not the installment amount, and returns the fee", async () => {
    const db = client(partlyPaid);
    const result = await refundLineItem(db as never, "venue", "line", 4);
    assert.ok(result.ok);
    assert.equal(result.newStatus, "refunded");
    assert.equal(result.stripeRefundTotal, 4.12);
    const tooMuch = await refundLineItem(client(partlyPaid) as never, "venue", "line", 5);
    assert.equal(tooMuch.ok, false);
  });

  it("does not overwrite a payment that lands at the same moment", async () => {
    const db = client(partlyPaid);
    await refundLineItem(db as never, "venue", "line", 1);
    assert.ok(db.filters.some((f) => f[0] === "eq" && f[1] === "paid_amount" && f[2] === 4));
  });

  it("never refunds an installment with no money on it", async () => {
    for (const status of ["pending", "overdue", "processing", "cancelled", "refunded"]) {
      assert.equal(isRefundableStatus(status), false);
      const result = await refundLineItem(client({ ...partlyPaid, status }) as never, "venue", "line", 1);
      assert.equal(result.ok, false);
    }
  });

  it("uses the same rule for the Refund button and refunds made in Stripe", () => {
    const button = readFileSync("components/payments/payment-schedule-detail.tsx", "utf8");
    const webhook = readFileSync("lib/stripe/webhook-handlers.ts", "utf8");
    assert.match(button, /canRefund = isRefundableStatus\(item\.status\) && currentUserRole === "owner"/);
    assert.match(webhook, /if \(!isRefundableStatus\(item\.status\)\) return;/);
  });
});

describe("when the reopened balance is due", () => {
  it("keeps a future due date, so autopay can't collect it early", () => {
    assert.equal(
      remainingBalanceDueDate([{ status: "partially_refunded", dueDate: "2027-05-16" }], "2026-12-27"),
      "2027-05-16",
    );
  });

  it("is due today when the refunded installment's date has passed", () => {
    assert.equal(
      remainingBalanceDueDate([{ status: "refunded", dueDate: "2026-12-01" }], "2026-12-27"),
      "2026-12-27",
    );
  });

  it("keeps the refunded installment's own due date when that date is still ahead", () => {
    assert.equal(refundReopenedDueDate("2027-09-18", "2026-12-28"), "2027-09-18");
    assert.equal(refundReopenedDueDate("2026-12-28", "2026-12-28"), "2026-12-28");
    assert.equal(refundReopenedDueDate("2026-12-01", "2026-12-28"), "2026-12-28");
  });
});
