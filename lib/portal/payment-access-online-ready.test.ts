import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

describe("payment-access online payments readiness", () => {
  it("payments API exposes onlinePaymentsReady from venue Stripe Connect", () => {
    const route = readFileSync(resolve("app/api/portal/payments/route.ts"), "utf8");
    assert.match(route, /onlinePaymentsReady/);
    assert.match(route, /stripe_onboarding_status === "connected"/);
    assert.match(route, /stripe_charges_enabled/);
  });

  it("payment access shell does not show actionable Pay when online payments are not ready", () => {
    const shell = readFileSync(resolve("components/portal/payment-access-shell.tsx"), "utf8");
    assert.match(shell, /onlinePaymentsReady/);
    assert.match(shell, /How to pay/);
    assert.match(shell, /offlinePaymentInstructions/);
    assert.match(shell, /canPayOnline/);
    assert.doesNotMatch(shell, /Online payments unavailable/);
    assert.doesNotMatch(
      shell,
      /disabled=\{paying \|\| !nextOpen\}/,
    );
  });

  it("payments API surfaces offline methods and instructions from venue prefs", () => {
    const route = readFileSync(resolve("app/api/portal/payments/route.ts"), "utf8");
    assert.match(route, /offlinePaymentMethods/);
    assert.match(route, /offlinePaymentInstructions/);
    assert.match(route, /normalizeCommercialBookingPrefs/);
    assert.match(route, /clientPaymentInstructions/);
  });

  it("portal payment section only renders Pay now when online payments are ready", () => {
    const section = readFileSync(resolve("components/portal/payment-section.tsx"), "utf8");
    assert.match(section, /onlinePaymentsReady/);
    assert.match(section, /onlinePaymentsReady && \(next\.status === "pending"/);
    assert.match(section, /onlinePaymentsReady && \(item\.status === "pending"/);
  });

  it("payment success race does not rewrite paid totals before the ledger settles", () => {
    const shell = readFileSync(resolve("components/portal/payment-access-shell.tsx"), "utf8");
    assert.match(shell, /formatCurrency\(paidTotal\)/);
    assert.doesNotMatch(shell, /webhookPending/);
    assert.doesNotMatch(shell, /paidTotal \+ payableAmount/);
    assert.doesNotMatch(shell, /l\.status === "paid" \|\| paymentState === "success"/);
  });
});
