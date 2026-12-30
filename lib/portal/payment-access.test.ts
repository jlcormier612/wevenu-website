import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

describe("pre-portal payment access", () => {
  it("invoice email creates financial sessions when couple portal is not invited", () => {
    const source = readFileSync(resolve("lib/invoices/outbound.ts"), "utf8");
    assert.match(source, /createPortalSession\(clientId, "Payment", "financial"\)/);
    assert.doesNotMatch(
      source,
      /createPortalSession\([^,]+, "Payment", "couple"\)/,
    );
    assert.doesNotMatch(source, /createPortalSession\(clientId, "Documents", "couple"\)/);
    assert.match(source, /invoicePlanUrl/);
  });

  it("portal page routes financial access to PaymentAccessShell", () => {
    const page = readFileSync(resolve("app/(portal)/p/[token]/page.tsx"), "utf8");
    assert.match(page, /accessLevel === "financial"/);
    assert.match(page, /PaymentAccessShell/);
    assert.match(page, /invoiceParam/);
    assert.match(page, /"payments"/);
  });

  it("PaymentAccessShell has no full portal navigation", () => {
    const shell = readFileSync(
      resolve("components/portal/payment-access-shell.tsx"),
      "utf8",
    );
    assert.doesNotMatch(shell, /Tasks/);
    assert.doesNotMatch(shell, /Timeline/);
    assert.doesNotMatch(shell, /Floor Plan/);
    assert.doesNotMatch(shell, /Vendors/);
    assert.match(shell, /Pay \$\{formatCurrency\(payableAmount\)\} Now/);
    assert.match(shell, /What&apos;s next/);
    assert.match(shell, /Invoice &amp; Payment Plan/);
    assert.match(shell, /!invoiceVoided/);
    assert.match(shell, /Nothing is due right now/);
    assert.match(shell, /invoiceVoided && !showPaid \? " — Nothing due"/);
    assert.match(shell, /Receipt · /);
    assert.match(shell, /void-receipt-/);
    assert.match(shell, / early/);
  });

  it("does not label a future installment as due now from the invoice list", () => {
    const shell = readFileSync(
      resolve("components/portal/payment-access-shell.tsx"),
      "utf8",
    );
    assert.match(shell, /openIsDue && open \? `&item=/);
    assert.match(shell, /boundCurrentlyDue/);
    assert.match(shell, /A future installment stays scheduled/);
  });

  it("card-fee early pay on the financial page uses the in-app card form", () => {
    const shell = readFileSync(
      resolve("components/portal/payment-access-shell.tsx"),
      "utf8",
    );
    const nothingDue = shell.slice(shell.indexOf(") : nothingDueNow ? ("));
    const earlyBlock = nothingDue.slice(0, nothingDue.indexOf(") : payableLine ? ("));
    assert.match(earlyBlock, /\{error && <p className="text-sm text-destructive">\{error\}<\/p>\}/);
    assert.match(earlyBlock, /earlyFeeOn && payingByCard \? \(/);
    assert.match(earlyBlock, /<CardPaymentForm/);
    assert.match(earlyBlock, /itemId=\{earlyPayLine\.id\}/);
    assert.match(earlyBlock, /data-testid="invoice-pay-early"/);
    const payEarly = shell.slice(shell.indexOf("async function payEarly"));
    const payEarlyFn = payEarly.slice(0, payEarly.indexOf("async function payNow"));
    assert.match(payEarlyFn, /if \(earlyFeeOn && choice !== "bank_transfer"\)/);
    assert.match(payEarlyFn, /setPayingByCard\(true\)/);
    assert.ok(
      payEarlyFn.indexOf("setPayingByCard(true)") < payEarlyFn.indexOf('fetch("/api/portal/checkout"'),
    );
  });
});
