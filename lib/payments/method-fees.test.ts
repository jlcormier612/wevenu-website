import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DEFAULT_PAYMENT_FEES_PREFS,
  cardFeeApplies,
  computeMethodFeeAmount,
  feeForOfflineMethod,
  feeForOnlineCardChoice,
  normalizeFeePercent,
  normalizePaymentFeesPrefs,
  venmoZelleFeeApplies,
} from "@/lib/payments/method-fees";

describe("payment method fees", () => {
  it("defaults both fees off with blank rates", () => {
    const prefs = normalizePaymentFeesPrefs(null);
    assert.deepEqual(prefs, DEFAULT_PAYMENT_FEES_PREFS);
    assert.equal(cardFeeApplies(prefs), false);
    assert.equal(venmoZelleFeeApplies(prefs), false);
  });

  it("refuses to enable a fee without rate and acknowledgment", () => {
    const prefs = normalizePaymentFeesPrefs({
      cardFeeEnabled: true,
      cardFeePercent: 3,
      // missing ack
    });
    assert.equal(prefs.cardFeeEnabled, false);
    assert.equal(cardFeeApplies(prefs), false);
  });

  it("computes fee dollars from the installment only", () => {
    assert.equal(computeMethodFeeAmount(1000, 3), 30);
    assert.equal(computeMethodFeeAmount(100, 2.5), 2.5);
    assert.equal(computeMethodFeeAmount(100, null), 0);
  });

  it("charges card fee only on the credit-card path", () => {
    const prefs = normalizePaymentFeesPrefs({
      cardFeeEnabled: true,
      cardFeePercent: 3,
      cardFeeAcknowledgedAt: "2026-12-21T00:00:00.000Z",
    });
    assert.deepEqual(feeForOnlineCardChoice(prefs, 1000, "credit_card"), {
      feeAmount: 30,
      feeKind: "card",
      chargeTotal: 1030,
    });
    assert.deepEqual(feeForOnlineCardChoice(prefs, 1000, "debit_or_prepaid"), {
      feeAmount: 0,
      feeKind: null,
      chargeTotal: 1000,
    });
    assert.deepEqual(feeForOnlineCardChoice(prefs, 1000, "bank_transfer"), {
      feeAmount: 0,
      feeKind: null,
      chargeTotal: 1000,
    });
  });

  it("applies Venmo/Zelle fee only for venmo method; cash and check stay clean", () => {
    const prefs = normalizePaymentFeesPrefs({
      venmoZelleFeeEnabled: true,
      venmoZelleFeePercent: 2,
      venmoZelleFeeAcknowledgedAt: "2026-12-21T00:00:00.000Z",
    });
    assert.deepEqual(feeForOfflineMethod(prefs, 500, "venmo"), {
      feeAmount: 10,
      feeKind: "venmo_zelle",
      totalReceived: 510,
    });
    assert.deepEqual(feeForOfflineMethod(prefs, 500, "cash"), {
      feeAmount: 0,
      feeKind: null,
      totalReceived: 500,
    });
    assert.deepEqual(feeForOfflineMethod(prefs, 500, "check"), {
      feeAmount: 0,
      feeKind: null,
      totalReceived: 500,
    });
  });

  it("normalizes fee percent like tax percent (blank until entered)", () => {
    assert.equal(normalizeFeePercent(""), null);
    assert.equal(normalizeFeePercent("3"), 3);
    assert.equal(normalizeFeePercent("2.55"), 2.55);
    assert.equal(normalizeFeePercent("2.555"), null);
    assert.equal(normalizeFeePercent(101), null);
  });
});
