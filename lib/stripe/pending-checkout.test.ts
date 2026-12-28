import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, mock } from "node:test";

import { getStripeClient } from "@/lib/stripe/config";
import {
  bankVerificationFromIntent,
  cancelBankVerification,
  closePreviousCheckout,
  readPreviousCheckout,
} from "@/lib/stripe/pending-checkout";

process.env.STRIPE_SECRET_KEY ??= "sk_test_unit";
const stripe = getStripeClient();

const waitingIntent = {
  id: "pi_wait",
  status: "requires_action",
  next_action: {
    type: "verify_with_microdeposits",
    verify_with_microdeposits: {
      arrival_date: Date.UTC(2026, 11, 29, 8) / 1000,
      hosted_verification_url: "https://payments.stripe.com/microdeposit/x",
      microdeposit_type: "amounts",
    },
  },
};

function stub(sessions: unknown[], expireError?: Error) {
  const calls = { expired: 0, canceled: [] as string[] };
  let i = 0;
  mock.method(stripe.checkout.sessions, "retrieve", async () => {
    const next = sessions[Math.min(i++, sessions.length - 1)];
    if (next instanceof Error) throw next;
    return next;
  });
  mock.method(stripe.checkout.sessions, "expire", async () => {
    calls.expired += 1;
    if (expireError) throw expireError;
    return {};
  });
  mock.method(stripe.paymentIntents, "cancel", async (id: string) => {
    calls.canceled.push(id);
    return {};
  });
  return calls;
}

describe("a bank payment waiting for account verification", () => {
  it("is recognized, with the verify link and expected date", async () => {
    stub([{ status: "complete", payment_intent: waitingIntent }]);
    assert.deepEqual(await readPreviousCheckout("acct_1", "cs_1"), {
      state: "verifying",
      verification: {
        paymentIntentId: "pi_wait",
        verifyUrl: "https://payments.stripe.com/microdeposit/x",
        arrivalDate: "2026-12-29",
      },
    });
  });

  it("does not hold up a card that needs 3-D Secure, or a failed or canceled payment", () => {
    for (const intent of [
      { id: "pi", status: "requires_action", next_action: { type: "use_stripe_sdk" } },
      { id: "pi", status: "requires_payment_method", next_action: null },
      { id: "pi", status: "canceled", next_action: null },
    ]) assert.equal(bankVerificationFromIntent(intent as never), null);
  });

  it("never asks Stripe about installments with no checkout or an autopay marker", async () => {
    stub([new Error("should not be called")]);
    assert.equal((await readPreviousCheckout("acct_1", null)).state, "clear");
    assert.equal((await readPreviousCheckout("acct_1", "autopay:line")).state, "clear");
  });

  it("closes an open checkout before another payment starts", async () => {
    const calls = stub([{ status: "open", payment_intent: null }]);
    assert.equal((await closePreviousCheckout("acct_1", "cs_1")).state, "clear");
    assert.equal(calls.expired, 1);
  });

  it("catches a checkout finished while it was being closed", async () => {
    stub([{ status: "open", payment_intent: null }, { status: "complete", payment_intent: waitingIntent }], new Error("complete"));
    assert.equal((await closePreviousCheckout("acct_1", "cs_1")).state, "verifying");
  });

  it("reports an error rather than clear when Stripe is unreachable", async () => {
    stub([new Error("network")]);
    await assert.rejects(closePreviousCheckout("acct_1", "cs_1"));
    stub([Object.assign(new Error("gone"), { code: "resource_missing" })]);
    assert.equal((await closePreviousCheckout("acct_1", "cs_1")).state, "clear");
  });

  it("cancels only while still waiting", async () => {
    let calls = stub([{ status: "complete", payment_intent: waitingIntent }]);
    assert.equal(await cancelBankVerification("acct_1", "cs_1"), true);
    assert.deepEqual(calls.canceled, ["pi_wait"]);
    calls = stub([{ status: "complete", payment_intent: { id: "pi_wait", status: "processing" } }]);
    assert.equal(await cancelBankVerification("acct_1", "cs_1"), false);
    assert.deepEqual(calls.canceled, []);
  });

  it("is checked by checkout, autopay, void, and both client payment pages", () => {
    const checkout = readFileSync("lib/stripe/checkout.ts", "utf8");
    assert.ok(checkout.indexOf("closePreviousCheckout(\n") < checkout.indexOf("checkout.sessions.create("));
    assert.match(checkout, /previous\.state === "verifying"\) await cancelBankVerification/);
    const autopay = readFileSync("lib/payments/autopay-service.ts", "utf8");
    assert.ok(autopay.indexOf("closePreviousCheckout(input") < autopay.indexOf("paymentIntents.create("));
    for (const page of ["payment-access-shell", "payment-section"]) {
      assert.match(readFileSync(`components/portal/${page}.tsx`, "utf8"), /<BankVerificationNotice/);
    }
  });
});

describe("a card payment started on our own payment page", () => {
  it("blocks a second payment once it went through, and cancels one left unfinished", async () => {
    const calls = stub([]);
    let status = "succeeded";
    mock.method(stripe.paymentIntents, "retrieve", async (id: string) => ({ id, status }));
    assert.deepEqual(await closePreviousCheckout("acct_1", "card:pi_card"), { state: "processing" });
    assert.deepEqual(calls.canceled, []);
    status = "requires_action";
    assert.deepEqual(await readPreviousCheckout("acct_1", "card:pi_card"), { state: "clear" });
    assert.deepEqual(await closePreviousCheckout("acct_1", "card:pi_card"), { state: "clear" });
    assert.deepEqual(calls.canceled, ["pi_card"]);
  });
});
