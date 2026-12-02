/**
 * Customer-facing custom-offer presentation copy.
 * Derived only from validated offer terms — does not change commercial behavior.
 */

import {
  SAAS_PRICE_CATALOG_V1,
  amountAfterPercentOff,
  formatUsdFromCents,
  getCatalogEntry,
  listAmountCents,
} from "./catalog";
import type {
  NormalizedSalesOfferTerms,
  SalesOfferEligibleProjection,
  SalesOfferPricingKind,
} from "./sales-offer-types";
import type { SaasPlanKey } from "./types";

export type MonthlyPlanIllustrationRow = {
  planKey: SaasPlanKey;
  name: string;
  /** Null when the rate cannot be determined yet. */
  amountCents: number | null;
  role: "starting" | "higher";
  state: "priced" | "standard_list" | "eligible_discount" | "missing_input";
  note: string | null;
};

export type CustomerOfferPresentation = {
  pricingKind: SalesOfferPricingKind;
  isPromotional: boolean;
  planDisplayName: string;
  monthlyRecurringCents: number;
  listAmountCents: number;
  monthlySavingsCents: number;
  savingsStatement: string | null;
  specialPricingHeading: string | null;
  specialPricingExplanations: string[];
  discountConditions: string[];
  whiteGlove: {
    included: boolean;
    complimentary: boolean;
    amountCents: number;
    label: string;
    description: string;
  } | null;
  dueTodayCents: number;
  dueTodayBreakdown: Array<{ label: string; amountCents: number }>;
  subsequentMonthlyNote: string | null;
  monthlyIllustration: MonthlyPlanIllustrationRow[];
};

const WHITE_GLOVE_DESCRIPTION =
  "A dedicated Hello to Cheers specialist helps your venue set up celebrations, invitations, and the details that make your first events feel polished.";

function monthsPhrase(cycles: number): string {
  return cycles === 1 ? "one monthly payment" : `${cycles} monthly payments`;
}

function durationExplanation(
  terms: NormalizedSalesOfferTerms,
  eligibleProjection: SalesOfferEligibleProjection | null,
): string | null {
  if (terms.pricingKind === "standard") return null;
  if (terms.durationMode === "ongoing") {
    return "Your special pricing continues until your pricing agreement changes or your subscription ends.";
  }
  const cycles = terms.durationBillingCycles ?? 0;
  const window = monthsPhrase(cycles);
  if (terms.afterIntroPricing === "standard_list") {
    return `Enjoy your special rate for ${window}, followed by the applicable standard plan price.`;
  }
  const resume =
    eligibleProjection?.customerCopy ??
    "After your introductory period, your subscription will continue at the applicable regular rate unless a qualifying discount is established.";
  return `Enjoy your special rate for ${window}. ${resume}`;
}

function upgradeExplanation(terms: NormalizedSalesOfferTerms): string | null {
  if (terms.pricingKind === "standard") return null;
  const planName = getCatalogEntry(terms.planKey).name;

  if (terms.pricingKind === "percent_off") {
    const pct = terms.percentOff ?? 0;
    if (terms.percentUpgradePolicy === "follow") {
      return `Your ${pct}% discount goes with you if your venue moves to a higher plan.`;
    }
    if (terms.fixedUpgradeFallback === "eligible_discount" || false) {
      /* unused for percent */
    }
    const endFallback =
      terms.afterIntroPricing === "eligible_discount"
        ? "an eligible standard discount may apply where you qualify."
        : "the applicable standard rate will apply.";
    return `Your special pricing applies while you're on ${planName}. If you move to a higher plan, ${endFallback}`;
  }

  if (terms.pricingKind === "amount_off") {
    const amt = formatUsdFromCents(terms.amountOffCents ?? 0);
    if (terms.amountUpgradePolicy === "follow") {
      return `You'll continue to save ${amt} each month if your venue moves to a higher plan.`;
    }
    return `Your special pricing applies while you're on ${planName}. If you move to a higher plan, the applicable standard rate will apply.`;
  }

  // fixed_rate
  const fixed = formatUsdFromCents(terms.fixedRateCents ?? 0);
  if (terms.fixedUpgradePolicy === "keep") {
    return `Your agreed monthly rate remains ${fixed} even if your venue moves to a higher plan, while your special pricing is active.`;
  }
  if (terms.fixedUpgradePolicy === "end") {
    if (terms.fixedUpgradeFallback === "eligible_discount") {
      return `Your special pricing applies while you're on ${planName}. If you move to a higher plan, an eligible standard discount may apply where you qualify; otherwise the applicable standard rate will apply.`;
    }
    return `Your special pricing applies while you're on ${planName}. If you move to a higher plan, the applicable standard rate will apply.`;
  }

  // replace
  const parts: string[] = [];
  const higher = SAAS_PRICE_CATALOG_V1.filter((e) => {
    if (terms.planKey === "starter") {
      return e.planKey === "growing" || e.planKey === "professional";
    }
    if (terms.planKey === "growing") return e.planKey === "professional";
    return false;
  });
  const agreed = higher.filter(
    (e) => terms.fixedReplacementPrices[e.planKey as "growing" | "professional"] != null,
  );
  if (agreed.length > 0) {
    parts.push(
      `If your venue moves to a higher plan, agreed rates apply: ${agreed
        .map((e) => {
          const cents =
            terms.fixedReplacementPrices[
              e.planKey as "growing" | "professional"
            ]!;
          return `${e.name} ${formatUsdFromCents(cents)}/month`;
        })
        .join("; ")}.`,
    );
  }
  const missing = higher.filter(
    (e) => terms.fixedReplacementPrices[e.planKey as "growing" | "professional"] == null,
  );
  if (missing.length > 0) {
    if (terms.fixedUpgradeFallback === "eligible_discount") {
      parts.push(
        `For ${missing.map((e) => e.name).join(" and ")}, an eligible standard discount may apply where you qualify; otherwise the applicable standard rate will apply.`,
      );
    } else {
      parts.push(
        `For ${missing.map((e) => e.name).join(" and ")}, the applicable standard rate will apply.`,
      );
    }
  }
  return parts.join(" ") || null;
}

function savingsStatement(terms: NormalizedSalesOfferTerms, monthly: number): string | null {
  const savings = Math.max(0, terms.listAmountCents - monthly);
  if (savings <= 0 || terms.pricingKind === "standard") return null;
  if (terms.pricingKind === "percent_off") {
    return `Save ${terms.percentOff}% every month`;
  }
  if (terms.pricingKind === "amount_off") {
    return `Save ${formatUsdFromCents(terms.amountOffCents ?? 0)} every month`;
  }
  const planName = getCatalogEntry(terms.planKey).name;
  return `Save ${formatUsdFromCents(savings)}/month on ${planName}`;
}

function fallbackNote(
  fallback: "standard_list" | "eligible_discount" | null,
): Pick<MonthlyPlanIllustrationRow, "state" | "note" | "amountCents"> {
  if (fallback === "eligible_discount") {
    return {
      amountCents: null,
      state: "eligible_discount",
      note: "Eligible standard discount (when qualified)",
    };
  }
  return {
    amountCents: null,
    state: "standard_list",
    note: "Applicable standard plan price",
  };
}

/**
 * Compact monthly pricing illustration for founder preview.
 * Uses the same catalog math as checkout — not a separate engine.
 */
export function illustrateMonthlyPricingByPlan(
  terms: NormalizedSalesOfferTerms,
): MonthlyPlanIllustrationRow[] {
  const rows: MonthlyPlanIllustrationRow[] = [];
  for (const entry of SAAS_PRICE_CATALOG_V1) {
    const role: "starting" | "higher" =
      entry.planKey === terms.planKey ? "starting" : "higher";
    const list = listAmountCents(entry.planKey);

    if (terms.pricingKind === "standard") {
      rows.push({
        planKey: entry.planKey,
        name: entry.name,
        amountCents: list,
        role,
        state: "priced",
        note: role === "starting" ? "Current plan" : "If upgraded",
      });
      continue;
    }

    if (role === "starting") {
      let amount = list;
      if (terms.pricingKind === "percent_off") {
        amount = amountAfterPercentOff(list, terms.percentOff ?? 0);
      } else if (terms.pricingKind === "amount_off") {
        amount = Math.max(0, list - (terms.amountOffCents ?? 0));
      } else {
        amount = terms.fixedRateCents ?? list;
      }
      rows.push({
        planKey: entry.planKey,
        name: entry.name,
        amountCents: amount,
        role,
        state: "priced",
        note: "Starting plan",
      });
      continue;
    }

    // Higher tiers — only meaningful from the starting plan upward
    const order: SaasPlanKey[] = ["starter", "growing", "professional"];
    if (order.indexOf(entry.planKey) <= order.indexOf(terms.planKey)) {
      continue;
    }

    if (terms.pricingKind === "percent_off") {
      if (terms.percentUpgradePolicy === "follow") {
        rows.push({
          planKey: entry.planKey,
          name: entry.name,
          amountCents: amountAfterPercentOff(list, terms.percentOff ?? 0),
          role,
          state: "priced",
          note: "If upgraded (same %)",
        });
      } else {
        rows.push({
          planKey: entry.planKey,
          name: entry.name,
          amountCents: list,
          role,
          state: "standard_list",
          note: "If upgraded — special pricing ends",
        });
      }
      continue;
    }

    if (terms.pricingKind === "amount_off") {
      if (terms.amountUpgradePolicy === "follow") {
        rows.push({
          planKey: entry.planKey,
          name: entry.name,
          amountCents: Math.max(0, list - (terms.amountOffCents ?? 0)),
          role,
          state: "priced",
          note: "If upgraded (same $ off)",
        });
      } else {
        rows.push({
          planKey: entry.planKey,
          name: entry.name,
          amountCents: list,
          role,
          state: "standard_list",
          note: "If upgraded — special pricing ends",
        });
      }
      continue;
    }

    // fixed_rate
    if (terms.fixedUpgradePolicy === "keep") {
      rows.push({
        planKey: entry.planKey,
        name: entry.name,
        amountCents: terms.fixedRateCents,
        role,
        state: "priced",
        note: "If upgraded (same agreed rate)",
      });
    } else if (terms.fixedUpgradePolicy === "end") {
      const fb = fallbackNote(terms.fixedUpgradeFallback ?? "standard_list");
      rows.push({
        planKey: entry.planKey,
        name: entry.name,
        amountCents:
          fb.state === "standard_list" ? list : fb.amountCents,
        role,
        state: fb.state === "standard_list" ? "standard_list" : fb.state,
        note: "If upgraded — special pricing ends",
      });
    } else if (terms.fixedUpgradePolicy === "replace") {
      const key = entry.planKey as "growing" | "professional";
      const replacement = terms.fixedReplacementPrices[key];
      if (replacement != null) {
        rows.push({
          planKey: entry.planKey,
          name: entry.name,
          amountCents: replacement,
          role,
          state: "priced",
          note: "If upgraded (agreed replacement)",
        });
      } else if (!terms.fixedUpgradeFallback) {
        rows.push({
          planKey: entry.planKey,
          name: entry.name,
          amountCents: null,
          role,
          state: "missing_input",
          note: "Replacement price not set",
        });
      } else {
        const fb = fallbackNote(terms.fixedUpgradeFallback);
        rows.push({
          planKey: entry.planKey,
          name: entry.name,
          amountCents:
            fb.state === "standard_list" ? list : fb.amountCents,
          role,
          state: fb.state === "standard_list" ? "standard_list" : fb.state,
          note:
            fb.state === "eligible_discount"
              ? "If upgraded — eligible discount fallback"
              : "If upgraded — standard price fallback",
        });
      }
    } else {
      rows.push({
        planKey: entry.planKey,
        name: entry.name,
        amountCents: null,
        role,
        state: "missing_input",
        note: "Choose upgrade behavior to preview",
      });
    }
  }
  return rows;
}

export function buildCustomerOfferPresentation(
  terms: NormalizedSalesOfferTerms,
  eligibleProjection: SalesOfferEligibleProjection | null = null,
): CustomerOfferPresentation {
  const catalog = getCatalogEntry(terms.planKey);
  const monthly = (() => {
    if (terms.pricingKind === "percent_off") {
      return amountAfterPercentOff(terms.listAmountCents, terms.percentOff ?? 0);
    }
    if (terms.pricingKind === "amount_off") {
      return Math.max(0, terms.listAmountCents - (terms.amountOffCents ?? 0));
    }
    if (terms.pricingKind === "fixed_rate") {
      return terms.fixedRateCents ?? terms.listAmountCents;
    }
    return terms.listAmountCents;
  })();
  const savings = Math.max(0, terms.listAmountCents - monthly);
  const isPromotional = terms.pricingKind !== "standard";

  const explanations: string[] = [];
  const upgrade = upgradeExplanation(terms);
  const duration = durationExplanation(terms, eligibleProjection);
  if (upgrade) explanations.push(upgrade);
  if (duration) explanations.push(duration);

  const discountConditions: string[] = [];
  if (isPromotional && terms.replacesStandardPromos) {
    discountConditions.push(
      "Special pricing replaces other discounts while it is active.",
    );
    if (
      terms.durationMode === "billing_cycles" &&
      terms.afterIntroPricing === "eligible_discount" &&
      eligibleProjection?.customerCopy
    ) {
      discountConditions.push(eligibleProjection.customerCopy);
    }
  }

  let whiteGlove: CustomerOfferPresentation["whiteGlove"] = null;
  if (terms.whiteGloveMode !== "none") {
    const complimentary =
      terms.whiteGloveMode === "waived" || terms.whiteGloveAmountCents === 0;
    whiteGlove = {
      included: true,
      complimentary,
      amountCents: terms.whiteGloveAmountCents,
      label: complimentary
        ? "Complimentary White Glove onboarding"
        : "White Glove onboarding",
      description: WHITE_GLOVE_DESCRIPTION,
    };
  }

  const dueTodayBreakdown: Array<{ label: string; amountCents: number }> = [
    {
      label: `${catalog.name} subscription (first month)`,
      amountCents: monthly,
    },
  ];
  if (whiteGlove && whiteGlove.amountCents > 0) {
    dueTodayBreakdown.push({
      label: "White Glove onboarding",
      amountCents: whiteGlove.amountCents,
    });
  }
  const dueTodayCents = dueTodayBreakdown.reduce((s, r) => s + r.amountCents, 0);

  let subsequentMonthlyNote: string | null = null;
  if (whiteGlove && whiteGlove.amountCents > 0) {
    subsequentMonthlyNote = `Then ${formatUsdFromCents(monthly)}/month for your subscription.`;
  }

  return {
    pricingKind: terms.pricingKind,
    isPromotional,
    planDisplayName: catalog.name,
    monthlyRecurringCents: monthly,
    listAmountCents: terms.listAmountCents,
    monthlySavingsCents: savings,
    savingsStatement: savingsStatement(terms, monthly),
    specialPricingHeading: isPromotional ? "Your special pricing" : null,
    specialPricingExplanations: explanations,
    discountConditions,
    whiteGlove,
    dueTodayCents,
    dueTodayBreakdown,
    subsequentMonthlyNote,
    monthlyIllustration: illustrateMonthlyPricingByPlan(terms),
  };
}
