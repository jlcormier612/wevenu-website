import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  computeInvoiceBalanceDue,
  computeInvoiceOverpaid,
} from "@/lib/payments/invoice-balance";
import {
  creditedOverpaymentFromActivities,
  creditsAppliedToCurrentOverpayment,
  openPlanRemaining,
  overpaymentCreditDescription,
  planIssuedRevisionAlignment,
  unresolvedOverpaid,
  unresolvedOverpaidFromActivities,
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

  it("a refund that is still owed does not move that money onto a later installment", () => {
    const alignment = planIssuedRevisionAlignment({
      balanceDue: 8500,
      increaseDueDate: "2026-12-28",
      lines: [
        { id: "dep", label: "Deposit", amount: 2500, paidAmount: 2500, status: "refunded", dueDate: "2026-12-28" },
        { id: "bal", label: "Remaining balance", amount: 7000, paidAmount: 1000, status: "partially_paid", dueDate: "2027-09-18" },
      ],
    });
    assert.equal(alignment.addAmount, 2500);
    assert.deepEqual(alignment.amountUpdates, []);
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

  it("a partial credit still reduces the overpayment that is currently open", () => {
    const activities = [
      { type: "overpayment_credited", title: "Overpayment credited: $40.00", description: "Held as client credit", createdAt: "2026-12-21T15:00:00.000Z" },
    ];
    assert.equal(creditsAppliedToCurrentOverpayment(activities), 40);
    assert.equal(unresolvedOverpaidFromActivities(100, activities), 60);
  });

  it("an earlier credit does not hide a later overpayment after the first one was cleared", () => {
    const activities = [
      { type: "overpayment_credited", title: "Overpayment credited: $100.00", description: "Sandbox revision proof credit", createdAt: "2026-12-21T15:00:00.000Z" },
      { type: "invoice_revised", title: "Invoice revised: line item updated", description: null, createdAt: "2026-12-21T15:10:00.000Z" },
      { type: "overpayment_cleared", title: "Overpayment no longer outstanding", description: null, createdAt: "2026-12-21T15:10:01.000Z" },
      { type: "invoice_revised", title: "Invoice revised: line item updated", description: null, createdAt: "2026-12-21T15:20:00.000Z" },
    ];
    assert.equal(creditedOverpaymentFromActivities(activities), 100);
    assert.equal(creditsAppliedToCurrentOverpayment(activities), 0);
    assert.equal(unresolvedOverpaidFromActivities(50, activities), 50);
  });

  it("a refund that only shrinks the overpayment keeps the earlier credit applied", () => {
    const activities = [
      { type: "overpayment_credited", title: "Overpayment credited: $40.00", description: "Held as client credit", createdAt: "2026-12-21T15:00:00.000Z" },
    ];
    assert.equal(unresolvedOverpaidFromActivities(60, activities), 20);
  });
});
