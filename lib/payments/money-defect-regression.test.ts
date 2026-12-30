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
import { paymentPlanOverview } from "@/lib/payments/constants";
import { assertRequestablePaymentPlan, scheduledPlanTotal } from "@/lib/payments/reconcile-commitment";
import { creditCardChargePreview, methodFeeTaxAmount } from "@/lib/payments/method-fees";
import { buildReceiptBody, staffPaymentFailureNote } from "@/lib/stripe/notify";
import { formatAgreementToday } from "@/lib/contracts/merge";
import { linesNotInFlight, pickNextOpenPaymentLine, resolveAmountDueNow } from "@/lib/invoices/amount-due-now";
import { visibleQuickBooksSyncStatus } from "@/lib/quickbooks/display-status";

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

  it("checkout below the Stripe minimum returns a refusal instead of a server error", () => {
    const checkout = readFileSync(resolve("lib/stripe/checkout.ts"), "utf8");
    assert.match(checkout, /amount_too_small/);
    assert.match(checkout, /below the \$0\.50 online minimum/);
  });

  it("agreement date and couple signed date use the venue timezone", () => {
    const merge = readFileSync(resolve("lib/contracts/merge.ts"), "utf8");
    const service = readFileSync(resolve("lib/contracts/service.ts"), "utf8");
    const docs = readFileSync(resolve("components/portal/couple-documents-section.tsx"), "utf8");
    const route = readFileSync(resolve("app/api/portal/documents/route.ts"), "utf8");
    assert.match(merge, /formatAgreementToday/);
    assert.match(merge, /timeZone: timezone \|\| "America\/New_York"/);
    assert.match(service, /venueTimezone: venue\?\.timezone/);
    assert.match(route, /venueTimezone/);
    assert.match(docs, /fmtDate\(doc\.signedAt, venueTimezone\)/);
    assert.equal(
      formatAgreementToday("America/New_York", new Date("2026-12-23T03:11:13.575Z")),
      "December 22, 2026",
    );
  });

  it("paid financial page does not promise an invitation that was already sent", () => {
    const shell = readFileSync(resolve("components/portal/payment-access-shell.tsx"), "utf8");
    const route = readFileSync(resolve("app/api/portal/payments/route.ts"), "utf8");
    assert.match(route, /coupleInvitationSent/);
    assert.match(route, /client_invitations/);
    assert.match(shell, /Your venue has sent an invitation to your client workspace/);
  });

  it("a bank payment in flight does not hide another installment that is due", () => {
    const lines = [
      { id: "first", amount: 500, dueDate: "2026-12-20", status: "processing" },
      { id: "second", amount: 300, dueDate: "2026-12-26", status: "pending" },
      { id: "later", amount: 200, dueDate: "2027-03-01", status: "pending" },
    ];
    assert.equal(pickNextOpenPaymentLine(linesNotInFlight(lines))?.id, "second");
    const due = resolveAmountDueNow({ balanceDue: 1000, scheduleLines: linesNotInFlight(lines), today: "2026-12-26" });
    assert.equal(due.kind, "next_installment");
    assert.equal(due.kind === "next_installment" ? due.amount : null, 300);
    // With nothing else due yet, the page must not offer the future installment.
    const onlyFuture = resolveAmountDueNow({ balanceDue: 700, scheduleLines: linesNotInFlight([lines[0]!, lines[2]!]), today: "2026-12-26" });
    assert.equal(onlyFuture.kind, "scheduled_future");
    const shell = readFileSync(resolve("components/portal/payment-access-shell.tsx"), "utf8");
    assert.match(shell, /bankPaymentProcessing && !payableLine/);
  });

  it("staff schedule shows fee tax and no due countdown on processing or paid lines", () => {
    const detail = readFileSync(resolve("components/payments/payment-schedule-detail.tsx"), "utf8");
    const repo = readFileSync(resolve("lib/payments/repository.ts"), "utf8");
    assert.match(repo, /methodFeeTaxAmount: Number\(r\.method_fee_tax_amount \?\? 0\)/);
    assert.match(detail, /Tax on fee \$\{formatMoney\(item\.methodFeeTaxAmount/);
    assert.match(detail, /showDueCountdown = !isPaid && !isProcessing/);
    assert.match(detail, /showDueCountdown && days === 0 \? "Due today/);
  });

  it("only a connected venue sees the QuickBooks syncing label", () => {
    assert.equal(visibleQuickBooksSyncStatus("pending", false), "not_synced");
    assert.equal(visibleQuickBooksSyncStatus("pending", true), "pending");
    assert.equal(visibleQuickBooksSyncStatus("synced", false), "synced");
    assert.equal(visibleQuickBooksSyncStatus("failed", false), "failed");
  });

  it("the card payment review shows the full charge, including tax on the fee", () => {
    assert.deepEqual(creditCardChargePreview(1000, 3, 6.25), { feeAmount: 30, feeTaxAmount: 1.88, total: 1031.88 });
    assert.deepEqual(creditCardChargePreview(1000, 3, null), { feeAmount: 30, feeTaxAmount: 0, total: 1030 });
    assert.deepEqual(creditCardChargePreview(0.5, 3, null), { feeAmount: 0.02, feeTaxAmount: 0, total: 0.52 });
    const shell = readFileSync(resolve("components/portal/payment-access-shell.tsx"), "utf8");
    const section = readFileSync(resolve("components/portal/payment-section.tsx"), "utf8");
    const form = readFileSync(resolve("components/portal/card-payment-form.tsx"), "utf8");
    assert.match(shell, /Tax on the card fee is \$\{formatCurrency\(feeTaxAmount\)\}/);
    assert.match(section, /Tax on the card fee is \$\{formatMoney\(feeTaxAmount\)\}/);
    assert.match(form, /money\(review\.quote\.feeTaxAmount\)/);
    assert.match(form, /Pay \$\{money\(review\.quote\.total\)\}/);
  });

  it("the invoice list and an invalid link do not name an unrelated invoice", () => {
    const shell = readFileSync(resolve("components/portal/payment-access-shell.tsx"), "utf8");
    assert.doesNotMatch(shell, /schedule \? null : data\?\.invoices\?\.\[0\]/);
    assert.match(shell, /data\?\.invoices\?\.length === 1/);
    // A voided or hidden invoice says so instead of showing zeros.
    assert.match(shell, /requestedInvoiceUnavailable \? \(/);
    assert.match(shell, /This invoice is not available/);
  });

  it("a refunded installment is not counted twice once the refunded money is owed again", () => {
    const refunded = { amount: 8.5, status: "partially_refunded" as const, paidAmount: 8.5, refundedAmount: 4.25 };
    const owedAgain = { amount: 4.25, status: "pending" as const, paidAmount: null, refundedAmount: 0 };
    assert.equal(scheduledPlanTotal([refunded, owedAgain]), 8.5);
    assert.equal(assertRequestablePaymentPlan({ commitmentTotal: 8.5, lines: [refunded, owedAgain] }).ok, true);
    const full = { amount: 8.5, status: "refunded" as const, paidAmount: 8.5, refundedAmount: 8.5 };
    assert.equal(scheduledPlanTotal([full, { ...owedAgain, amount: 8.5 }]), 8.5);
    // Paid $10, invoice revised to $8, $2 returned.
    assert.equal(scheduledPlanTotal([{ amount: 10, status: "partially_refunded", paidAmount: 10, refundedAmount: 2 }]), 8);
    const overview = paymentPlanOverview({ invoiceStatus: "partially_paid", items: [refunded, owedAgain] });
    assert.equal(overview.paidAmount, 4.25);
    assert.equal(overview.remainingAmount, 4.25);
    assert.equal(overview.paidInstallments, 1);
    const fullyRefunded = paymentPlanOverview({
      invoiceStatus: "sent",
      invoiceBalanceDue: 400,
      items: [{ amount: 400, status: "paid", paidAmount: 400, refundedAmount: 400 }],
    });
    assert.equal(fullyRefunded.paidInstallments, 0);
    assert.equal(fullyRefunded.paidAmount, 0);
    assert.equal(fullyRefunded.remainingAmount, 400);
    assert.doesNotMatch(fullyRefunded.summaryLine, /Paid/);
    // A plan that really is short is still caught.
    assert.equal(assertRequestablePaymentPlan({ commitmentTotal: 8.5, lines: [refunded] }).ok, false);
    assert.match(readFileSync(resolve("lib/invoices/outbound.ts"), "utf8"), /refundedAmount: li\.refundedAmount/);
    // The client's invoice page says so on the refunded installment.
    const shell = readFileSync(resolve("components/portal/payment-access-shell.tsx"), "utf8");
    assert.match(shell, /l\.status === "refunded" \? " — Refunded"/);
    assert.match(shell, /!isClosed\(l\.status\) && !refunded && balanceDue != null/);
  });

  it("Refund and Record payment stay visible with or without a mouse", () => {
    const detail = readFileSync(resolve("components/payments/payment-schedule-detail.tsx"), "utf8");
    assert.doesNotMatch(detail, /[" :]opacity-0/);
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
