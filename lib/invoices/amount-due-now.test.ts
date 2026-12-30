import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { resolveAmountDueNow, pickNextOpenPaymentLine } from "@/lib/invoices/amount-due-now";
import { buildPaymentRequestEmail } from "@/lib/invoices/payment-request-email";

describe("resolveAmountDueNow", () => {
  it("uses the next open installment, not the full balance", () => {
    const r = resolveAmountDueNow({
      balanceDue: 3200,
      today: "2026-09-08",
      scheduleLines: [
        { amount: 800, dueDate: "2026-09-08", status: "pending", label: "Deposit" },
        { amount: 2400, dueDate: "2026-10-17", status: "pending", label: "Remaining balance" },
      ],
    });
    assert.equal(r.kind, "next_installment");
    if (r.kind !== "next_installment") return;
    assert.equal(r.amount, 800);
    assert.equal(r.label, "Deposit");
  });

  it("does not treat a future first installment as due now", () => {
    const r = resolveAmountDueNow({
      balanceDue: 10000,
      today: "2026-09-29",
      scheduleLines: [
        { amount: 2500, dueDate: "2026-12-01", status: "pending", label: "Initial Payment" },
      ],
    });
    assert.equal(r.kind, "scheduled_future");
    if (r.kind !== "scheduled_future") return;
    assert.equal(r.amount, 2500);
  });

  it("does not label full balance as due now when there is no schedule", () => {
    const r = resolveAmountDueNow({ balanceDue: 3200, scheduleLines: null });
    assert.equal(r.kind, "balance_only");
    if (r.kind !== "balance_only") return;
    assert.equal(r.reason, "no_schedule");
  });

  it("treats a partially paid installment as still due for the unpaid remainder", () => {
    const r = resolveAmountDueNow({
      balanceDue: 60,
      today: "2026-11-17",
      scheduleLines: [
        { amount: 100, paidAmount: 40, dueDate: "2026-11-02", status: "partially_paid", label: "Native installment" },
      ],
    });
    assert.equal(r.kind, "next_installment");
    if (r.kind !== "next_installment") return;
    assert.equal(r.amount, 60);
    assert.equal(r.label, "Native installment");
  });

  it("is paid in full when balance is zero", () => {
    assert.equal(resolveAmountDueNow({ balanceDue: 0, scheduleLines: [] }).kind, "paid_in_full");
  });

  it("does not call a $0 draft with nothing collected paid in full", () => {
    assert.equal(
      resolveAmountDueNow({ balanceDue: 0, scheduleLines: null, invoiceTotal: 0, amountPaid: 0 }).kind,
      "no_amount",
    );
  });

  it("does not tell the client a $0 draft is paid in full", () => {
    const email = buildPaymentRequestEmail({
      clientFirstName: "Avery",
      clientEmail: "avery@example.com",
      venueName: "Test Venue",
      venueEmail: null,
      invoiceLabel: "Invoice",
      invoiceNumber: "INV-0",
      dueNow: { kind: "no_amount" },
      dueDate: null,
      totalContracted: 0,
      paidToDate: 0,
      remainingAfter: 0,
      balanceDue: 0,
      portalPayUrl: null,
    });
    assert.match(email.text, /No amount yet/);
    assert.doesNotMatch(email.text, /Paid in full/);
  });

  it("still says paid in full when a real invoice balance is zero", () => {
    assert.equal(
      resolveAmountDueNow({ balanceDue: 0, scheduleLines: [], invoiceTotal: 10000, amountPaid: 10000 }).kind,
      "paid_in_full",
    );
  });

  it("skips a zero-amount unpaid installment so it cannot be collected", () => {
    const next = pickNextOpenPaymentLine([
      { amount: 0, dueDate: "2026-09-01", status: "pending", label: "Closed remainder" },
      { amount: 250, dueDate: "2026-10-17", status: "pending", label: "Remaining" },
    ]);
    assert.equal(next?.label, "Remaining");
  });

  it("picks earliest due open line", () => {
    const next = pickNextOpenPaymentLine([
      { amount: 2400, dueDate: "2026-10-17", status: "pending", label: "Remaining" },
      { amount: 800, dueDate: "2026-09-01", status: "overdue", label: "Deposit" },
    ]);
    assert.equal(next?.amount, 800);
  });
});
