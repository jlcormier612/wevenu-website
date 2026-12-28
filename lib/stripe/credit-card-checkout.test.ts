/**
 * The credit card page already includes the card fee, so nothing but a card may
 * pay it. Stripe's Link adds Bank and Klarna even when only "card" is requested.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const source = readFileSync("lib/stripe/checkout.ts", "utf8");
const create = source.slice(source.indexOf("checkout.sessions.create("));

describe("credit card checkout", () => {
  it("turns Link off when the client chose credit card", () => {
    assert.match(
      create,
      /cardChoice === "credit_card"\s*\?\s*\{ wallet_options: \{ link: \{ display: "never" as const \} \} \}/,
    );
  });

  it("still asks Stripe for cards only, and keeps bank transfer as its own choice", () => {
    assert.match(source, /cardChoice === "bank_transfer"\) \{\s*paymentMethodTypes = \["us_bank_account"\]/);
    assert.match(source, /cardChoice === "credit_card" \|\| cardChoice === "debit_or_prepaid"\) \{\s*paymentMethodTypes = \["card"\]/);
  });
});
