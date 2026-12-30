/** Voiding never refunds. Staff see what has been paid before they confirm. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { voidInvoiceWarning } from "@/lib/invoices/void-warning";

describe("void warning", () => {
  it("says how much was paid, that it isn't refunded, and what stays unpaid", () => {
    const { moneyPaid, lines } = voidInvoiceWarning({ paid: 500, balanceDue: 1500.5, processing: 0 });
    assert.equal(moneyPaid, true);
    assert.match(lines[0]!, /^\$500(\.00)? has been paid\. Voiding doesn't refund it\.$/);
    assert.match(lines.at(-1)!, /remaining \$1,500\.50/);
  });

  it("does not mention a refund when nothing was paid", () => {
    const { moneyPaid, lines } = voidInvoiceWarning({ paid: 0, balanceDue: 40, processing: 0 });
    assert.equal(moneyPaid, false);
    assert.deepEqual(lines, ["The client won't be able to pay this invoice."]);
  });

  it("warns about a bank payment that hasn't cleared", () => {
    const { lines } = voidInvoiceWarning({ paid: 0, balanceDue: 40, processing: 20 });
    assert.match(lines[0]!, /bank payment of \$20(\.00)? is still going through/);
  });

  it("is what the Void button opens", () => {
    const detail = readFileSync("components/invoices/invoice-detail.tsx", "utf8");
    assert.match(detail, /onClick=\{\(\) => setVoidOpen\(true\)\}/);
    assert.doesNotMatch(detail, /confirm\("Void/);
    assert.match(readFileSync("components/invoices/void-invoice-dialog.tsx", "utf8"), /href=\{`\/payments\/\$\{scheduleId\}`\}/);
  });

  it("keeps the payment plan, and its refund, reachable after voiding", () => {
    const detail = readFileSync("components/invoices/invoice-detail.tsx", "utf8");
    const voided = detail.slice(detail.indexOf("This invoice was voided."));
    assert.match(voided.slice(0, 500), /linkedScheduleId && \([\s\S]*href=\{`\/payments\/\$\{linkedScheduleId\}`\}/);
  });

  it("zeros the stored balance and cancels unpaid lines when an invoice is voided", () => {
    assert.match(readFileSync("lib/invoices/service.ts", "utf8"), /settleVoidedInvoice/);
    const repo = readFileSync("lib/invoices/repository.ts", "utf8");
    assert.match(repo, /export async function settleVoidedInvoice/);
    assert.match(repo, /balance_due: 0/);
    assert.match(repo, /\.in\("status", \["pending", "overdue"\]\)/);
  });

  it("does not offer to collect or send on a voided invoice's plan", () => {
    const plan = readFileSync("components/payments/payment-schedule-detail.tsx", "utf8");
    assert.match(plan, /!invoiceVoid && \(autopayOffered \|\| autopay\)/);
    assert.match(plan, /invoice\.status === "draft" \? "Preview and send →" : "View invoice"/);
    assert.match(plan, /is still recorded as paid/);
    assert.doesNotMatch(plan, /hasn't been refunded/);
    const printDoc = readFileSync("components/invoices/invoice-print-document.tsx", "utf8");
    assert.match(printDoc, /This invoice was voided\. Nothing is due\./);
    assert.match(printDoc, /invoiceVoided \? "Voided"/);
    assert.match(printDoc, /item\.type === "discount" \|\| item\.type === "deposit" \? `−\$\{formatCurrency\(item\.unitPrice\)\}`/);
    assert.match(plan, /when online payments are ready/);
    assert.doesNotMatch(plan, /once you&apos;ve connected a Stripe account/);
  });
});
