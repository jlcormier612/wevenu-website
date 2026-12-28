import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  capturedInstallmentExceedsBalance,
  collectibleInstallmentAmount,
  installmentRefundFromStripe,
  invoiceOpenToCouplePayment,
} from "@/lib/payments/collectible";
import { resolveAmountDueNow } from "@/lib/invoices/amount-due-now";
import { daysUntil } from "@/lib/payments/constants";
import { paymentPlanFact } from "@/lib/booking-journey/commercial-facts";

describe("payment collection guards", () => {
  it("does not open draft, void, or couple-hidden invoices", () => {
    assert.equal(invoiceOpenToCouplePayment({ status: "sent", isCoupleVisible: true }), true);
    assert.equal(invoiceOpenToCouplePayment({ status: "draft", isCoupleVisible: false }), false);
    assert.equal(invoiceOpenToCouplePayment({ status: "void", isCoupleVisible: true }), false);
    assert.equal(invoiceOpenToCouplePayment({ status: "partially_paid", isCoupleVisible: false }), false);
  });

  it("caps a stale installment to the invoice balance still owed", () => {
    assert.equal(collectibleInstallmentAmount({
      amount: 10,
      paidAmount: 0,
      status: "pending",
      invoiceBalanceDue: 6,
    }), 6);
    assert.equal(resolveAmountDueNow({
      balanceDue: 6,
      today: "2026-12-21",
      scheduleLines: [{ amount: 10, dueDate: "2026-12-21", status: "pending", label: "Installment" }],
    }).kind, "next_installment");
    const due = resolveAmountDueNow({
      balanceDue: 6,
      today: "2026-12-21",
      scheduleLines: [{ amount: 10, dueDate: "2026-12-21", status: "pending", label: "Installment" }],
    });
    if (due.kind === "next_installment") assert.equal(due.amount, 6);
  });

  it("counts a date-only due date as today in local calendar terms", () => {
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    assert.equal(daysUntil(iso), 0);
  });

  it("staff summary uses issued invoice balances and refund-net paid", () => {
    const fact = paymentPlanFact([
      {
        obligationKind: "installment",
        status: "paid",
        amount: 10,
        paidAmount: 10,
        refundedAmount: 0,
        invoiceId: "inv-1",
        invoiceTotal: 8,
        invoiceBalanceDue: 0,
        label: "Deposit",
      },
      {
        obligationKind: "installment",
        status: "pending",
        amount: 0,
        paidAmount: 0,
        invoiceId: "inv-1",
        invoiceTotal: 8,
        invoiceBalanceDue: 0,
        label: "Balance",
      },
      {
        obligationKind: "installment",
        status: "refunded",
        amount: 0.3,
        paidAmount: 0.3,
        refundedAmount: 0.3,
        invoiceId: "inv-2",
        invoiceTotal: 21.24,
        invoiceBalanceDue: 21.24,
        label: "Fee",
      },
      {
        obligationKind: "installment",
        status: "pending",
        amount: 10,
        invoiceId: "inv-3",
        invoiceTotal: 6,
        invoiceBalanceDue: 6,
        label: "Installment",
      },
    ]);
    assert.match(fact.detail ?? "", /Plan total \$35\.24/);
    assert.match(fact.detail ?? "", /Amount paid \$10/);
    assert.match(fact.detail ?? "", /Remaining balance \$27\.24/);
    assert.match(fact.detail ?? "", /Fee — Refunded/);
    assert.match(fact.detail ?? "", /Installment — \$6 due/);
    assert.doesNotMatch(fact.detail ?? "", /Fee — \$0\.30 due/);
  });

  it("refuses to apply a captured installment above the balance", () => {
    assert.equal(capturedInstallmentExceedsBalance({ installmentCollected: 10, invoiceBalanceDue: 6 }), true);
    assert.equal(capturedInstallmentExceedsBalance({ installmentCollected: 6, invoiceBalanceDue: 6 }), false);
  });

  it("keeps checkout, portal lists, and overdue marking on the new guards", () => {
    const sql = readFileSync("supabase/migrations/20270427010000_payment_collection_guards.sql", "utf8");
    assert.match(sql, /inv\.status not in \('draft', 'void'\)/);
    assert.match(sql, /v_invoice\.status in \('draft', 'void'\)/);
    assert.match(sql, /least\(v_remaining/);
    assert.match(sql, /timezone\(coalesce\(nullif\(v\.timezone/);
    const checkout = readFileSync("lib/stripe/checkout.ts", "utf8");
    assert.match(checkout, /htc_installment_amount/);
    assert.match(checkout, /expireOpenInvoiceCheckouts/);
    const webhook = readFileSync("lib/stripe/webhook-handlers.ts", "utf8");
    assert.match(webhook, /postCapturedPaymentNeedsReview/);
    const shell = readFileSync("components/portal/payment-access-shell.tsx", "utf8");
    assert.match(shell, /cardChoice/);
    assert.match(shell, /showInvoiceList/);
    const couple = readFileSync("components/portal/payment-section.tsx", "utf8");
    assert.match(couple, /maximumFractionDigits: 2/);
    assert.match(couple, /enrollAutopayBySchedule/);
    const notify = readFileSync("lib/stripe/notify.ts", "utf8");
    assert.match(notify, /channel: "portal"/);
    assert.doesNotMatch(notify, /reason \? ` — \$\{reason\}`/);
    assert.match(notify, /Remaining balance:/);
    const revision = readFileSync("lib/invoices/service.ts", "utf8");
    assert.match(revision, /expireOpenInvoiceCheckouts/);
    const checkoutRoute = readFileSync("app/api/portal/checkout/route.ts", "utf8");
    assert.match(checkoutRoute, /choiceProvided/);
    const autopay = readFileSync("lib/payments/autopay-service.ts", "utf8");
    assert.match(autopay, /completeAutopayReplaceFromReturn/);
    assert.match(autopay, /needs_acceptance/);
  });

  it("records a refund made in Stripe, including a full refund that returns the card fee", () => {
    const base = { collected: 2, refunded: 0, fee: 0, feeRefunded: 0, feeTax: 0, feeTaxRefunded: 0 };
    const withFee = { ...base, feeKind: "card", fee: 0.06 };
    const nothing = { amount: 0, fee: 0, feeTax: 0 };
    assert.deepEqual(installmentRefundFromStripe({ ...base, stripeRefundedTotal: 1 }), { amount: 1, fee: 0, feeTax: 0 });
    // $2.00 plus a $0.06 card fee, refunded in full from the Stripe Dashboard.
    assert.deepEqual(installmentRefundFromStripe({ ...withFee, stripeRefundedTotal: 2.06 }), { amount: 2, fee: 0.06, feeTax: 0 });
    assert.deepEqual(installmentRefundFromStripe({ ...withFee, refunded: 1, stripeRefundedTotal: 2.06 }), { amount: 1, fee: 0.06, feeTax: 0 });
    // Refunds started in Hello to Cheers are already on record.
    assert.deepEqual(installmentRefundFromStripe({ ...base, refunded: 1, stripeRefundedTotal: 1 }), nothing);
    assert.deepEqual(installmentRefundFromStripe({ ...withFee, refunded: 2, feeRefunded: 0.06, stripeRefundedTotal: 2.06 }), nothing);
    const webhook = readFileSync("lib/stripe/webhook-handlers.ts", "utf8");
    const handler = webhook.slice(webhook.indexOf("export async function handleChargeRefunded"), webhook.indexOf("function setupIntentIdFrom"));
    assert.match(handler, /enqueueQuickBooksSync\(item\.venue_id, "refund"/);
  });
});
