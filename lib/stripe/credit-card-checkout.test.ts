/**
 * The card fee depends on the card the client actually enters. Only a card
 * Stripe identifies as credit is charged it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { DEFAULT_PAYMENT_FEES_PREFS, feeForCardFunding } from "@/lib/payments/method-fees";
import { hostedCheckoutMethods } from "@/lib/stripe/online-payment-methods";

const checkout = readFileSync("lib/stripe/checkout.ts", "utf8");
const card = readFileSync("lib/stripe/card-payment.ts", "utf8");
const form = readFileSync("components/portal/card-payment-form.tsx", "utf8");

const prefs = {
  ...DEFAULT_PAYMENT_FEES_PREFS,
  cardFeeEnabled: true,
  cardFeePercent: 3,
  cardFeeAcknowledgedAt: "2026-12-01T00:00:00Z",
};

describe("card fee on one-time payments", () => {
  it("charges the fee on a credit card", () => {
    assert.deepEqual(feeForCardFunding(prefs, 1000, "credit"), { feeAmount: 30, feeKind: "card", chargeTotal: 1030 });
  });

  it("charges no fee on debit, prepaid, or a card whose type is unknown", () => {
    for (const funding of ["debit", "prepaid", "unknown", "", null, undefined]) {
      assert.deepEqual(
        feeForCardFunding(prefs, 1000, funding),
        { feeAmount: 0, feeKind: null, chargeTotal: 1000 },
        String(funding),
      );
    }
  });

  it("reads the card from Stripe and only charges the total the client saw", () => {
    assert.match(card, /confirmationTokens\.retrieve\(/);
    assert.match(card, /cardFundingFrom\(preview\.card\.funding\)/);
    assert.match(card, /preview\?\.type !== "card"/);
    assert.match(card, /payment_method_types: \["card"\]/);
    const confirm = card.slice(card.indexOf("export async function confirmCardPayment"));
    const check = confirm.indexOf("cents(Number(input.expectedTotal)) !== cents(quote.total)");
    const claim = confirm.indexOf("CARD_PAYMENT_PREFIX}${intent.id}");
    const charge = confirm.indexOf("paymentIntents.confirm(");
    assert.ok(check > 0 && check < claim && claim < charge);
    assert.ok(confirm.indexOf("closePreviousCheckout(") < confirm.indexOf("paymentIntents.create("));
  });

  it("no longer adds the card fee on Stripe's own page", () => {
    const guard = checkout.indexOf("if (!paymentMethodTypes) {");
    assert.ok(guard > 0 && guard < checkout.indexOf("checkout.sessions.create("));
    assert.equal(hostedCheckoutMethods(["card", "us_bank_account"], true, "credit_card"), null);
    assert.equal(hostedCheckoutMethods(["card", "us_bank_account"], true, "debit_or_prepaid"), null);
    assert.equal(hostedCheckoutMethods(["card", "us_bank_account"], true, null), null);
    assert.deepEqual(hostedCheckoutMethods(["card", "us_bank_account"], true, "bank_transfer"), ["us_bank_account"]);
  });

  it("both client payment pages use the card check", () => {
    for (const page of ["payment-access-shell", "payment-section"]) {
      const source = readFileSync(`components/portal/${page}.tsx`, "utf8");
      assert.match(source, /<CardPaymentForm/, page);
      assert.doesNotMatch(source, /"credit_card"/, page);
    }
    const shell = readFileSync("components/portal/payment-access-shell.tsx", "utf8");
    const nothingDue = shell.slice(shell.indexOf(") : nothingDueNow ? ("));
    const earlyBlock = nothingDue.slice(0, nothingDue.indexOf(") : payableLine ? ("));
    assert.match(earlyBlock, /<CardPaymentForm/);
    assert.match(earlyBlock, /itemId=\{earlyPayLine\.id\}/);
    assert.match(form, /paymentMethodTypes: \["card"\]/);
    assert.match(form, /link: "never"/);
  });

  it("Sandbox builds include the Stripe publishable key the card form needs", () => {
    const docker = readFileSync("Dockerfile", "utf8");
    assert.match(docker, /ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY/);
    assert.match(docker, /"NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=\$\{NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY\}"/);
    for (const workflow of ["deploy-sandbox", "build-sandbox-venue-image"]) {
      assert.match(
        readFileSync(`.github/workflows/${workflow}.yml`, "utf8"),
        /--build-arg "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=/,
        workflow,
      );
    }
  });
});
