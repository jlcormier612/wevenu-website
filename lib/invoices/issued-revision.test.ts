import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  computeInvoiceBalanceDue,
  computeInvoiceOverpaid,
} from "@/lib/payments/invoice-balance";
import {
  creditedOverpaymentFromActivities,
  openPlanRemaining,
  overpaymentCreditDescription,
  planIssuedRevisionAlignment,
  unresolvedOverpaid,
} from "@/lib/invoices/issued-revision";

const paid = {
  id: "paid-1",
  label: "First payment",
  amount: 600,
  paidAmount: 600,
  status: "paid",
  dueDate: "2026-12-25",
};
const unpaid = {
  id: "open-1",
  label: "Last payment",
  amount: 400,
  paidAmount: null,
  status: "pending",
  dueDate: "2027-03-25",
};

describe("issued invoice revision", () => {
  it("raising the total adds the difference to the last unpaid installment", () => {
    const alignment = planIssuedRevisionAlignment({
      balanceDue: 550,
      lines: [paid, unpaid],
    });
    assert.deepEqual(alignment.amountUpdates, [{ id: "open-1", amount: 550 }]);
    assert.equal(alignment.addAmount, null);
    assert.deepEqual(alignment.closePartialIds, []);
  });

  it("lowering the total above the amount paid reduces the unpaid installment", () => {
    const alignment = planIssuedRevisionAlignment({
      balanceDue: 250,
      lines: [paid, unpaid],
    });
    assert.deepEqual(alignment.amountUpdates, [{ id: "open-1", amount: 250 }]);
  });

  it("lowering the total below the amount paid stops collection and does not change the receipt", () => {
    const lines = [paid, unpaid];
    const balanceDue = computeInvoiceBalanceDue(500, [
      { amount: 600, status: "paid", paidAmount: 600 },
      { amount: 400, status: "pending", paidAmount: null },
    ]);
    assert.equal(balanceDue, 0);
    assert.equal(
      computeInvoiceOverpaid(500, [
        { amount: 600, status: "paid", paidAmount: 600 },
        { amount: 400, status: "pending", paidAmount: null },
      ]),
      100,
    );

    const alignment = planIssuedRevisionAlignment({ balanceDue, lines });
    assert.deepEqual(alignment.amountUpdates, [{ id: "open-1", amount: 0 }]);
    assert.equal(paid.paidAmount, 600);
    assert.equal(paid.amount, 600);
  });

  it("a later refund that restores a balance puts that balance back on the unpaid installment", () => {
    const alignment = planIssuedRevisionAlignment({
      balanceDue: 100,
      lines: [paid, { ...unpaid, amount: 0 }],
    });
    assert.deepEqual(alignment.amountUpdates, [{ id: "open-1", amount: 100 }]);
    assert.equal(openPlanRemaining([{ ...unpaid, amount: 0 }]), 0);
  });

  it("credits reduce the unresolved overpayment without treating the credit as a refund", () => {
    const credited = creditedOverpaymentFromActivities([
      { type: "overpayment_credited", description: overpaymentCreditDescription(40, "Held as client credit") },
      { type: "line_item_added", description: "amount:999" },
    ]);
    assert.equal(credited, 40);
    assert.equal(unresolvedOverpaid(100, credited), 60);
  });

  it("reads a credited amount from the activity title when the note is stored separately", () => {
    const credited = creditedOverpaymentFromActivities([
      { type: "overpayment_credited", title: "Overpayment credited: $25.00", description: "Held as client credit" },
    ]);
    assert.equal(credited, 25);
  });
});
