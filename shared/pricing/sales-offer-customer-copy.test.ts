import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildCustomerOfferPresentation,
  illustrateMonthlyPricingByPlan,
} from "./sales-offer-customer-copy";
import { validateSalesOfferTerms } from "./sales-offer-compute";
import type { SalesOfferTermsInput } from "./sales-offer-types";

function base(overrides: Partial<SalesOfferTermsInput> = {}): SalesOfferTermsInput {
  return {
    planKey: "starter",
    pricingKind: "percent_off",
    percentOff: 20,
    amountOffCents: null,
    fixedRateCents: null,
    durationMode: "ongoing",
    durationBillingCycles: null,
    afterIntroPricing: "standard_list",
    percentUpgradePolicy: "follow",
    amountUpgradePolicy: "follow",
    fixedUpgradePolicy: "keep",
    fixedReplacementPrices: {},
    fixedUpgradeFallback: null,
    whiteGloveMode: "none",
    whiteGloveAmountCents: null,
    expiresAt: null,
    replacesStandardPromos: true,
    standardDiscountEligibility: "not_established",
    standardDiscountEvidence: "not_established",
    ...overrides,
  };
}

describe("customer offer presentation", () => {
  it("builds continuing percent discount copy and illustration", () => {
    const v = validateSalesOfferTerms(base());
    assert.equal(v.ok, true);
    if (!v.ok) return;
    const p = buildCustomerOfferPresentation(v.normalized);
    assert.equal(p.savingsStatement, "Save 20% every month");
    assert.match(p.specialPricingExplanations[0] ?? "", /20% discount goes with you/i);
    const rows = illustrateMonthlyPricingByPlan(v.normalized);
    const gather = rows.find((r) => r.planKey === "starter");
    const celebrate = rows.find((r) => r.planKey === "growing");
    assert.equal(gather?.amountCents, 15920);
    assert.equal(celebrate?.amountCents, 19920);
  });

  it("does not show promotional savings for standard pricing", () => {
    const v = validateSalesOfferTerms(
      base({ pricingKind: "standard", percentOff: null }),
    );
    assert.equal(v.ok, true);
    if (!v.ok) return;
    const p = buildCustomerOfferPresentation(v.normalized);
    assert.equal(p.isPromotional, false);
    assert.equal(p.savingsStatement, null);
    assert.equal(p.specialPricingHeading, null);
    assert.equal(p.whiteGlove, null);
  });

  it("requires explicit fixed upgrade policy for new fixed-rate offers", () => {
    const missing = validateSalesOfferTerms(
      base({
        pricingKind: "fixed_rate",
        percentOff: null,
        fixedRateCents: 14900,
        fixedUpgradePolicy: undefined,
      }),
    );
    assert.equal(missing.ok, false);
  });

  it("illustrates continuing fixed rate across tiers", () => {
    const v = validateSalesOfferTerms(
      base({
        pricingKind: "fixed_rate",
        percentOff: null,
        fixedRateCents: 14900,
        fixedUpgradePolicy: "keep",
      }),
    );
    assert.equal(v.ok, true);
    if (!v.ok) return;
    const rows = illustrateMonthlyPricingByPlan(v.normalized);
    assert.deepEqual(
      rows.map((r) => r.amountCents),
      [14900, 14900, 14900],
    );
  });
});
