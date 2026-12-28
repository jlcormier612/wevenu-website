import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  DEFAULT_AUTOPAY_PREFS,
  autopayChargePlan,
  autopayOffered,
  dueOnOrBefore,
  installmentRemaining,
  invoiceVisibleToCouple,
  lineAmountAccepted,
  normalizeAutopayPrefs,
  snapshotLineAmounts,
} from "@/lib/payments/autopay";

describe("payment autopay", () => {
  it("starts off", () => {
    assert.deepEqual(normalizeAutopayPrefs(null), DEFAULT_AUTOPAY_PREFS);
    assert.equal(autopayOffered(normalizeAutopayPrefs({})), false);
    assert.equal(autopayOffered(normalizeAutopayPrefs({ enabled: true })), true);
  });

  it("charges a credit card fee only from the enrolled percent", () => {
    const credit = autopayChargePlan({
      installmentRemaining: 100,
      invoiceBalanceDue: 400,
      paymentMethodType: "card",
      cardFunding: "credit",
      venueCardFeeOn: true,
      acceptedCardFeePercent: 3,
    });
    assert.equal(credit.installmentAmount, 100);
    assert.equal(credit.feeAmount, 3);
    assert.equal(credit.chargeTotal, 103);

    const debit = autopayChargePlan({
      installmentRemaining: 100,
      invoiceBalanceDue: 400,
      paymentMethodType: "card",
      cardFunding: "debit",
      venueCardFeeOn: true,
      acceptedCardFeePercent: 3,
    });
    assert.equal(debit.feeAmount, 0);
    assert.equal(debit.chargeTotal, 100);

    const bank = autopayChargePlan({
      installmentRemaining: 100,
      invoiceBalanceDue: 400,
      paymentMethodType: "us_bank_account",
      cardFunding: null,
      venueCardFeeOn: true,
      acceptedCardFeePercent: 3,
    });
    assert.equal(bank.chargeTotal, 100);
  });

  it("never charges more than the remaining invoice balance", () => {
    const plan = autopayChargePlan({
      installmentRemaining: 100,
      invoiceBalanceDue: 40,
      paymentMethodType: "card",
      cardFunding: "debit",
      venueCardFeeOn: false,
      acceptedCardFeePercent: null,
    });
    assert.equal(plan.installmentAmount, 40);
    assert.equal(plan.chargeTotal, 40);
  });

  it("holds a revised installment until the client accepts the new amount", () => {
    const accepted = snapshotLineAmounts([
      { id: "a", amount: 100, status: "pending" },
      { id: "b", amount: 50, status: "paid" },
    ]);
    assert.equal(lineAmountAccepted(accepted, "a", 100), true);
    assert.equal(lineAmountAccepted(accepted, "a", 120), false);
    assert.equal(installmentRemaining(100, 0), 100);
  });

  it("charges on or after the venue due date and skips hidden invoices", () => {
    assert.equal(dueOnOrBefore("2026-12-22", "2026-12-22"), true);
    assert.equal(dueOnOrBefore("2026-12-23", "2026-12-22"), false);
    assert.equal(invoiceVisibleToCouple("sent"), true);
    assert.equal(invoiceVisibleToCouple("draft"), false);
    assert.equal(invoiceVisibleToCouple("void"), false);
    assert.equal(invoiceVisibleToCouple("sent", false), false);
  });

  it("never reads a tour-protection card for rental autopay", () => {
    const service = readFileSync(resolve("lib/payments/autopay-service.ts"), "utf8");
    assert.doesNotMatch(service, /tour_protection/);
    assert.match(service, /payment_autopay_enrollments/);
    const migration = readFileSync(resolve("supabase/migrations/20270426010000_payment_autopay.sql"), "utf8");
    assert.match(migration, /unique \(line_item_id\)/);
  });

  it("keeps the venue offer off and wires the due-date tick", () => {
    const prefs = readFileSync(resolve("lib/booking-journey/venue-prefs.ts"), "utf8");
    assert.match(prefs, /autopay: \{ \.\.\.DEFAULT_AUTOPAY_PREFS \}/);
    const checkout = readFileSync(resolve("lib/stripe/checkout.ts"), "utf8");
    assert.match(checkout, /setup_future_usage: saveForAutopay \? "off_session"/);
    assert.match(checkout, /autopayOffered\(prefs\.autopay\)/);
    const crontab = readFileSync(resolve("scheduler/crontab"), "utf8");
    assert.match(crontab, /\/api\/internal\/payments\/autopay\/process/);
    const revision = readFileSync(resolve("lib/invoices/service.ts"), "utf8");
    assert.match(revision, /holdAutopayAfterInvoiceRevision/);
  });

  it("a bank replacement never turns autopay back on or accepts changed amounts", () => {
    const service = readFileSync(resolve("lib/payments/autopay-service.ts"), "utf8");
    const replace = service.slice(
      service.indexOf("export async function replaceAutopayMethodFromSetup"),
      service.indexOf("export async function completePendingAutopayReplace"),
    );
    const guard = replace.indexOf('prior.status === "disabled"');
    assert.ok(guard > 0 && guard < replace.indexOf("await upsertEnrollment("));
    assert.match(replace, /prior\.status === "needs_acceptance" \? "needs_acceptance" : "active"/);
    assert.match(replace, /asAmounts\(prior\.accepted_line_amounts\)/);
    const off = service.slice(service.indexOf("export async function disableAutopay"), service.indexOf("export async function acceptRevisedAutopayAmounts"));
    assert.match(off, /pending_replace_setup_intent_id: null/);
  });

  it("the autopay run uses a newly verified bank account before charging the old card", () => {
    const service = readFileSync(resolve("lib/payments/autopay-service.ts"), "utf8");
    const run = service.slice(service.indexOf("export async function processDueAutopay"));
    const finish = run.indexOf("completePendingAutopayReplace(");
    assert.ok(finish > 0 && finish < run.indexOf("await chargeOneLine("));
  });
});
