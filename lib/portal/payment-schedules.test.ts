import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isInstallmentStillOwed,
  planTotalsFromSchedules,
  remainingBalanceFromSchedules,
  selectCanonicalPaymentSchedules,
} from "@/lib/portal/payment-schedules";
import { buildUnifiedTaskList } from "@/lib/portal/unified-tasks";

describe("selectCanonicalPaymentSchedules", () => {
  it("keeps newest schedule when invoice_id collides", () => {
    const out = selectCanonicalPaymentSchedules([
      {
        id: "old",
        title: "Old",
        invoiceId: "inv",
        createdAt: "2026-01-01T00:00:00Z",
        lineItems: [{ id: "a", label: "A", amount: 1, dueDate: null, status: "pending" }],
      },
      {
        id: "new",
        title: "New",
        invoiceId: "inv",
        createdAt: "2026-06-01T00:00:00Z",
        lineItems: [{ id: "b", label: "B", amount: 2, dueDate: null, status: "pending" }],
      },
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0]?.id, "new");
    assert.equal(remainingBalanceFromSchedules(out), 2);
  });

  it("does not collapse distinct invoices", () => {
    const out = selectCanonicalPaymentSchedules([
      {
        id: "1",
        title: "One",
        invoiceId: "inv-a",
        createdAt: "2026-01-01",
        lineItems: [{ id: "a", label: "A", amount: 10, dueDate: null, status: "pending" }],
      },
      {
        id: "2",
        title: "Two",
        invoiceId: "inv-b",
        createdAt: "2026-01-02",
        lineItems: [{ id: "b", label: "B", amount: 20, dueDate: null, status: "pending" }],
      },
    ]);
    assert.equal(out.length, 2);
    assert.equal(remainingBalanceFromSchedules(out), 30);
  });
});

describe("client Home totals after a refund, a credit, or a revision", () => {
  const refunded = {
    id: "plan-1",
    title: "Plan",
    invoiceId: "inv-1",
    lineItems: [
      { id: "a", label: "Initial Payment", amount: 10.63, dueDate: "2026-12-21", status: "refunded", paidAmount: 10.63, refundedAmount: 10.63 },
      { id: "b", label: "Planning Payment 1", amount: 10.63, dueDate: "2026-12-22", status: "paid", paidAmount: 10.63 },
      { id: "c", label: "Remaining balance", amount: 10.63, dueDate: "2026-12-21", status: "overdue" },
      { id: "d", label: "Final Payment", amount: 0, dueDate: "2026-12-24", status: "overdue" },
    ],
  };

  it("uses the invoice balance, so refunded money is owed once", () => {
    assert.deepEqual(
      planTotalsFromSchedules([refunded], [{ id: "inv-1", total: 21.26, balanceDue: 10.63 }]),
      { total: 21.26, remaining: 10.63 },
    );
  });

  it("does not count a voided invoice as paid progress", () => {
    assert.deepEqual(
      planTotalsFromSchedules(
        [
          refunded,
          { id: "void-plan", title: "Void", invoiceId: "inv-void", lineItems: [{ id: "v", label: "Deposit", amount: 2500, dueDate: null, status: "pending" }] },
        ],
        [
          { id: "inv-1", total: 21.26, balanceDue: 10.63, status: "partially_paid" },
          { id: "inv-void", total: 9500, balanceDue: 0, status: "void" },
        ],
      ),
      { total: 21.26, remaining: 10.63 },
    );
  });

  it("includes an issued invoice that has no payment schedule", () => {
    assert.deepEqual(
      planTotalsFromSchedules(
        [refunded],
        [
          { id: "inv-1", total: 21.26, balanceDue: 10.63, status: "partially_paid" },
          { id: "inv-bare", invoiceNumber: "INV-1", displayName: "Scan1 mark issued check", total: 1, balanceDue: 1, status: "sent" },
        ],
      ),
      { total: 22.26, remaining: 11.63 },
    );
  });

  it("falls back to the installments when the plan has no invoice", () => {
    const { remaining } = planTotalsFromSchedules([{
      ...refunded,
      invoiceId: null,
      lineItems: [{ id: "x", label: "Final", amount: 50, dueDate: null, status: "pending" }],
    }]);
    assert.equal(remaining, 50);
  });

  it("asks the client to pay only the installment that is still owed", () => {
    assert.deepEqual(refunded.lineItems.filter(isInstallmentStillOwed).map((line) => line.id), ["c"]);
    const tasks = buildUnifiedTaskList({
      venueTasks: [], requests: [], paymentSchedules: [refunded], questionnaire: null, documents: [],
      timelineHasUnpublishedChanges: false,
    });
    assert.deepEqual(tasks.filter((task) => task.kind === "payment").map((task) => task.id), ["payment_c"]);
  });
});
