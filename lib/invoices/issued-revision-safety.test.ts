/**
 * Issued-invoice revision must stay a separate path from ordinary draft edits,
 * must not email on save, and must not rewrite collected receipts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

const service = readFileSync(resolve("lib/invoices/service.ts"), "utf8");
const actions = readFileSync(resolve("app/(app)/invoices/actions.ts"), "utf8");
const payments = readFileSync(resolve("lib/payments/service.ts"), "utf8");
const editor = readFileSync(resolve("components/invoices/invoice-line-items-editor.tsx"), "utf8");
const detail = readFileSync(resolve("components/invoices/invoice-detail.tsx"), "utf8");
const portal = readFileSync(resolve("components/portal/payment-section.tsx"), "utf8");
const checkout = readFileSync(resolve("lib/stripe/checkout.ts"), "utf8");
const webhook = readFileSync(resolve("lib/stripe/webhook-handlers.ts"), "utf8");

function body(src: string, startMarker: string, endMarker: string): string {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, `${startMarker} must exist`);
  const end = src.indexOf(endMarker, start + startMarker.length);
  assert.ok(end > start, `${endMarker} must follow ${startMarker}`);
  return src.slice(start, end);
}

describe("issued invoice revision stays separate from draft edits", () => {
  it("ordinary add and remove still require a draft invoice", () => {
    for (const fn of ["addLineItem", "removeLineItem"]) {
      const end = fn === "addLineItem" ? "\nasync function finishIssuedInvoiceRevision(" : "\nexport async function applyPostPaymentCredit(";
      const fnBody = body(service, `export async function ${fn}(`, end);
      assert.match(fnBody, /assertInvoiceEditable/);
      assert.doesNotMatch(fnBody, /assertIssuedInvoiceRevisable/);
    }
  });

  it("revision writes go through the issued-invoice guard and do not email", () => {
    for (const fn of [
      "reviseIssuedInvoiceAddLine",
      "reviseIssuedInvoiceRemoveLine",
      "reviseIssuedInvoiceUpdateLine",
      "creditIssuedInvoiceOverpayment",
    ]) {
      const next = fn === "creditIssuedInvoiceOverpayment" ? "\nexport async function removeLineItem(" : "\nexport async function ";
      const fnBody = body(service, `export async function ${fn}(`, next);
      assert.match(fnBody, /assertIssuedInvoiceRevisable/);
      assert.doesNotMatch(fnBody, /sendEmail/);
    }
    const finish = body(service, "async function finishIssuedInvoiceRevision(", "async function assertIssuedInvoiceRevisable(");
    assert.match(finish, /alignIssuedInvoicePaymentPlan/);
    assert.doesNotMatch(finish, /sendEmail/);
    assert.doesNotMatch(finish, /sendInvoiceAndPaymentPlan/);
  });

  it("revision actions revalidate and do not send", () => {
    for (const fn of [
      "reviseIssuedInvoiceAddLineAction",
      "reviseIssuedInvoiceRemoveLineAction",
      "reviseIssuedInvoiceUpdateLineAction",
      "creditIssuedInvoiceOverpaymentAction",
    ]) {
      const fnBody = body(actions, `export async function ${fn}(`, "\nexport async function ");
      assert.doesNotMatch(fnBody, /sendEmail/);
      assert.doesNotMatch(fnBody, /sendInvoiceAndPaymentPlanAction/);
      assert.doesNotMatch(fnBody, /sendRevisedInvoiceAndPaymentPlanAction/);
    }
  });

  it("the line editor uses revision actions only in revision mode", () => {
    assert.match(editor, /revisionMode\s*\?\s*await reviseIssuedInvoiceAddLineAction/);
    assert.match(editor, /revisionMode\s*\?\s*await reviseIssuedInvoiceRemoveLineAction/);
    assert.match(editor, /await addLineItemAction/);
    assert.match(editor, /await removeLineItemAction/);
  });

  it("saving a revision does not send; sending is a later explicit action", () => {
    assert.match(detail, /data-testid="revise-issued-invoice"/);
    assert.match(detail, /data-testid="send-revised-invoice"/);
    assert.match(detail, /Saving does not email the client/);
    assert.match(detail, /data-testid="invoice-overpaid"/);
    assert.match(detail, /data-testid="credit-invoice-overpayment"/);
    assert.match(detail, /unresolvedOverpaidFromActivities/);
  });

  it("a closed overpayment is recorded so a later credit cycle starts clean", () => {
    assert.match(service, /overpayment_cleared/);
    assert.match(service, /settleClosedOverpaymentCycle/);
    assert.match(payments, /settleClosedOverpaymentCycle/);
  });
});

describe("issued invoice revision keeps collected money and blocks zero-dollar collection", () => {
  it("plan alignment updates unpaid lines and does not rewrite paid receipts", () => {
    const fn = body(payments, "export async function alignIssuedInvoicePaymentPlan(", "\nexport async function ");
    assert.match(fn, /planIssuedRevisionAlignment/);
    assert.match(fn, /repo\.updateLineItem/);
    assert.doesNotMatch(fn, /sendEmail/);
    assert.doesNotMatch(fn, /refundLineItem/);
  });

  it("plan alignment sets schedule total to the invoice total after refunds", () => {
    const fn = body(payments, "export async function alignIssuedInvoicePaymentPlan(", "\nexport async function ");
    assert.match(fn, /updateScheduleTotalAmount\(\s*supabase,\s*venueId,\s*schedule\.id,\s*Number\(invoice\.total\)\s*\)/);
    assert.doesNotMatch(fn, /syncScheduleTotalFromActiveLines/);
  });

  it("a refund realigns the unpaid plan after an overpayment revision", () => {
    const fn = body(payments, "export async function refundLineItem_(", "\n/**\n * After an issued invoice total changes");
    assert.match(fn, /alignIssuedInvoicePaymentPlan/);
    assert.match(webhook, /alignIssuedInvoicePaymentPlan/);
  });

  it("portal pay and checkout refuse a zero-amount installment", () => {
    assert.match(portal, /item\.amount > 0/);
    assert.match(checkout, /Number\(ctx\.itemAmount\) > 0/);
  });
});
