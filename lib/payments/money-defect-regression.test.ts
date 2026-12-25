import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { paymentPlanFact } from "@/lib/booking-journey/commercial-facts";
import { paymentInstructionsForCheckoutState } from "@/lib/invoices/online-payment-instructions";
import {
  checkoutNotPayableMessage,
  staffCollectionBlockedMessage,
} from "@/lib/payments/collectible";
import { methodFeeTaxAmount } from "@/lib/payments/method-fees";
import { buildReceiptBody, staffPaymentFailureNote } from "@/lib/stripe/notify";

describe("money defect regressions", () => {
  it("draft and void checkout refusals do not say the payment was already handled", () => {
    assert.equal(
      checkoutNotPayableMessage({ itemStatus: "pending", invoiceStatus: "draft" }),
      "This invoice is still a draft and is not available for payment.",
    );
    assert.equal(
      checkoutNotPayableMessage({ itemStatus: "pending", invoiceStatus: "void" }),
      "This invoice has been voided and cannot be paid.",
    );
    assert.doesNotMatch(
      checkoutNotPayableMessage({ itemStatus: "pending", invoiceStatus: "void" }),
      /already been handled/,
    );
  });

  it("staff cannot record cash against a draft or void invoice", () => {
    assert.equal(staffCollectionBlockedMessage("void"), "A voided invoice cannot accept a recorded payment.");
    assert.equal(staffCollectionBlockedMessage("draft"), "A draft invoice cannot accept a recorded payment.");
    assert.equal(staffCollectionBlockedMessage("sent"), null);
    const service = readFileSync(resolve("lib/payments/service.ts"), "utf8");
    assert.match(service, /staffCollectionBlockedMessage/);
    const schedule = readFileSync(resolve("components/payments/payment-schedule-detail.tsx"), "utf8");
    assert.match(schedule, /invoiceCollectible/);
  });

  it("each invoice email mints its own financial link for that invoice", () => {
    const outbound = readFileSync(resolve("lib/invoices/outbound.ts"), "utf8");
    assert.match(outbound, /createPortalSession\(clientId, "Payment", "financial"\)/);
    assert.doesNotMatch(outbound, /sessions\.find/);
    assert.match(outbound, /params\.set\("invoice", invoiceId\)/);
  });

  it("staff payment summary groups lines under each invoice", () => {
    const fact = paymentPlanFact([
      {
        obligationKind: "deposit",
        status: "pending",
        amount: 100,
        dueDate: "2026-12-22",
        invoiceId: "inv-a",
        invoiceNumber: "INV-A",
        invoiceTotal: 100,
        invoiceBalanceDue: 100,
      },
      {
        obligationKind: "final",
        status: "pending",
        amount: 50,
        dueDate: "2027-01-01",
        invoiceId: "inv-b",
        invoiceNumber: "INV-B",
        invoiceTotal: 50,
        invoiceBalanceDue: 50,
      },
    ]);
    assert.match(fact.detail ?? "", /INV-A\n/);
    assert.match(fact.detail ?? "", /INV-B\n/);
    assert.ok((fact.detail ?? "").indexOf("INV-A") < (fact.detail ?? "").indexOf("INV-B"));
  });

  it("bare chooser and payments list show overpayment", () => {
    const shell = readFileSync(resolve("components/portal/payment-access-shell.tsx"), "utf8");
    const list = readFileSync(resolve("components/payments/payment-schedule-list.tsx"), "utf8");
    assert.match(shell, /Overpaid \{formatCurrency\(rowOverpaid\)\}/);
    assert.match(shell, /This invoice is overpaid/);
    assert.match(list, /Overpaid \$\{formatMoney\(s\.overpaid\)\}/);
    assert.match(list, />Overpaid</);
  });

  it("receipt lists the installment and the fee separately", () => {
    const body = buildReceiptBody({
      installmentAmount: 2.66,
      feeAmount: 0.08,
      feeTaxAmount: 0.01,
      feeLabel: "Card fee",
      invoiceNumber: "INV-1",
      balanceDue: 0,
      nextDueLabel: null,
      nextDueDate: null,
      nextDueAmount: null,
      method: "card",
    });
    assert.match(body, /Payment received: \$2\.66 via card/);
    assert.match(body, /Card fee: \$0\.08/);
    assert.match(body, /Tax on card fee: \$0\.01/);
    assert.match(body, /Total charged: \$2\.75/);
    assert.doesNotMatch(body, /Payment received: \$2\.75/);
  });

  it("hides stale Stripe-not-configured instructions when online checkout is ready", () => {
    assert.equal(
      paymentInstructionsForCheckoutState(
        "Online Stripe checkout is not configured for this demo venue.\nMail checks to the office.",
        true,
      ),
      "Mail checks to the office.",
    );
    assert.match(
      paymentInstructionsForCheckoutState("Online Stripe checkout is not configured for this demo venue.", false) ?? "",
      /not configured/,
    );
  });

  it("does not mark QuickBooks pending when the venue has no connection", () => {
    const queue = readFileSync(resolve("lib/quickbooks/queue.ts"), "utf8");
    assert.match(queue, /quickbooks_connections/);
    assert.match(queue, /if \(!connection\?\.id\) return/);
  });

  it("ACH return does not treat Checkout success as payment received", () => {
    const shell = readFileSync(resolve("components/portal/payment-access-shell.tsx"), "utf8");
    assert.match(shell, /resolveCheckoutNotice/);
    assert.match(shell, /Payment processing/);
    assert.doesNotMatch(shell, /paymentState === "success" \|\|/);
    assert.match(shell, /checkoutNotice === "confirmed"/);
    assert.doesNotMatch(shell, /paidTotal \+ payableAmount/);
    assert.match(shell, /boundLine\.status !== "processing"/);
    assert.match(shell, /bankPaymentProcessing/);
  });

  it("staff notes do not store the raw processor sentence", () => {
    const note = staffPaymentFailureNote(
      "Deposit",
      "The bank account has insufficient funds.",
    );
    assert.match(note, /insufficient funds/);
    assert.doesNotMatch(note, /The bank account has insufficient funds/);
    const notify = readFileSync(resolve("lib/stripe/notify.ts"), "utf8");
    assert.doesNotMatch(notify, /Payment processor detail/);
  });

  it("bank replace waits until the setup intent has succeeded", () => {
    const autopay = readFileSync(resolve("lib/payments/autopay-service.ts"), "utf8");
    assert.match(autopay, /setup\.status !== "succeeded"/);
    assert.match(autopay, /pending_replace_setup_intent_id/);
    assert.match(autopay, /previous payment method is unchanged/);
  });

  it("taxable fees collect tax at the invoice rate and stay out of the invoice balance", () => {
    assert.equal(methodFeeTaxAmount(0.08, 6.25, true), 0.01);
    assert.equal(methodFeeTaxAmount(0.08, 6.25, false), 0);
    assert.equal(methodFeeTaxAmount(30, 6.25, true), 1.88);
    const checkout = readFileSync(resolve("lib/stripe/checkout.ts"), "utf8");
    assert.match(checkout, /htc_method_fee_tax_amount/);
    assert.match(checkout, /methodFeeTaxAmount/);
  });
});
