import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { hostedCheckoutMethods, onlinePaymentMethods, paidOnlineMethod } from "@/lib/stripe/online-payment-methods";

const read = (file: string) => readFileSync(file, "utf8");

describe("online payments follow the venue's Stripe settings", () => {
  it("offers every method the venue turned on", () => {
    assert.deepEqual(hostedCheckoutMethods(["card", "us_bank_account"], false, "debit_or_prepaid"), ["card", "us_bank_account"]);
    assert.deepEqual(hostedCheckoutMethods(["card"], false, "debit_or_prepaid"), ["card"]);
    assert.deepEqual(hostedCheckoutMethods(["us_bank_account"], false, "debit_or_prepaid"), ["us_bank_account"]);
    assert.deepEqual(onlinePaymentMethods([]), ["card"]);
  });

  it("refuses a bank transfer the venue turned off", () => {
    assert.equal(hostedCheckoutMethods(["card"], true, "bank_transfer"), null);
    assert.equal(hostedCheckoutMethods(["card"], false, "bank_transfer"), null);
  });

  it("a venue that only takes bank transfers skips the card check", () => {
    assert.deepEqual(hostedCheckoutMethods(["us_bank_account"], true, "debit_or_prepaid"), ["us_bank_account"]);
    assert.match(read("lib/stripe/card-payment.ts"), /onlinePaymentMethods\(ctx\.acceptedPaymentMethods\)\.includes\("card"\)/);
    assert.match(read("app/api/portal/payments/route.ts"), /cardFee = onlineMethods\.includes\("card"\)/);
  });

  it("client pages and autopay replacement use the Stripe settings", () => {
    assert.match(read("lib/stripe/checkout.ts"), /hostedCheckoutMethods\(\s*ctx\.acceptedPaymentMethods/);
    assert.match(read("app/api/portal/payments/route.ts"), /acceptsBankTransfer = onlineMethods\.includes\("us_bank_account"\)/);
    for (const page of ["payment-access-shell", "payment-section"]) {
      assert.doesNotMatch(read(`components/portal/${page}.tsx`), /value === "ach"/, page);
    }
    assert.match(read("lib/payments/autopay-service.ts"), /payment_method_types: onlinePaymentMethods\(venue\.stripe_accepted_payment_methods\)/);
  });

  it("records the method the client actually used", async () => {
    assert.equal(await paidOnlineMethod(["card", "us_bank_account"], async () => "us_bank_account"), "us_bank_account");
    assert.equal(await paidOnlineMethod(["card", "us_bank_account"], async () => "card"), "card");
    assert.equal(await paidOnlineMethod(["us_bank_account"], async () => null), "us_bank_account");
    assert.equal(await paidOnlineMethod(["card"], async () => null), "card");
  });
});
