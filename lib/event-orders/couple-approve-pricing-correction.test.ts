/**
 * Pre-launch EO approval pricing correction — guest-scaled pre-approval totals.
 * Run: npx tsx --test lib/event-orders/couple-approve-pricing-correction.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  resolveSelectedOptions,
  financialDeltaFromLines,
} from "@/lib/client-choices/apply-to-event-order";
import {
  buildCoupleApproveSummary,
  formatCoupleApproveSummaryLine,
} from "@/lib/event-orders/couple-approve-summary";
import type { ChoicesDefinition } from "@/lib/client-choices/types";
import { formatCurrency } from "@/lib/invoices/constants";
import { addToExistingPlan } from "@/lib/client-choices/selections-billing";
import { describeEventOrderJourney } from "@/lib/event-orders/event-order-journey";

function def(partial: Partial<ChoicesDefinition> & Pick<ChoicesDefinition, "groups" | "options">): ChoicesDefinition {
  return {
    sections: partial.sections ?? [{ id: "sec", name: "Food", guidance: null, sortOrder: 0 }],
    groups: partial.groups,
    options: partial.options,
  };
}

describe("EO approval pricing correction — displayed commitment", () => {
  it("Avery scenario: chairs included + $160 setup + buffet 25×$72 → $1,960", () => {
    const definition = def({
      groups: [{
        id: "g-dinner",
        sectionId: "sec",
        name: "Dinner",
        instructions: null,
        selectionMode: "single",
        minSelect: 1,
        maxSelect: 1,
        allowQuantity: false,
        sortOrder: 0,
        dependsOnOptionIds: [],
      }],
      options: [{
        id: "o-buffet",
        groupId: "g-dinner",
        label: "Buffet Dinner",
        description: "Per person",
        sortOrder: 0,
        unitPrice: 72,
        isIncluded: false,
        offeringId: null,
        pricingModel: "per_person",
      }],
    });

    const summary = buildCoupleApproveSummary({
      lines: [
        {
          id: "chairs",
          description: "Chair Rental",
          sectionId: null,
          quantity: 12,
          unit: "chairs",
          unitPrice: 0,
          amount: 0,
          isIncluded: true,
        },
        {
          id: "setup",
          description: "Extra Setup Hour",
          sectionId: null,
          quantity: 2,
          unit: "hours",
          unitPrice: 80,
          amount: 160,
          isIncluded: false,
        },
      ],
      definition,
      answers: { "g-dinner": { optionIds: ["o-buffet"] } },
      guestCount: 25,
    });

    assert.equal(summary.choiceExtrasTotal, 1800);
    assert.equal(summary.additionalTotal, 1960);
    assert.ok(summary.included.some((l) => l.description === "Chair Rental" && l.amount === 0));
    assert.match(
      formatCoupleApproveSummaryLine(
        summary.additional.find((l) => l.description === "Extra Setup Hour")!,
        formatCurrency,
      ),
      /2 hours × \$80 — \$160$/,
    );
    assert.match(
      formatCoupleApproveSummaryLine(
        summary.additional.find((l) => l.description === "Buffet Dinner")!,
        formatCurrency,
      ),
      /25 guests × \$72 per person — \$1,800$/,
    );
  });

  it("covers per-person, per-unit, hourly, flat, and included selections", () => {
    const definition = def({
      groups: [
        {
          id: "g-pp",
          sectionId: "sec",
          name: "Dinner",
          instructions: null,
          selectionMode: "single",
          minSelect: 0,
          maxSelect: 1,
          allowQuantity: false,
          sortOrder: 0,
          dependsOnOptionIds: [],
        },
        {
          id: "g-qty",
          sectionId: "sec",
          name: "Rentals",
          instructions: null,
          selectionMode: "multi",
          minSelect: 0,
          maxSelect: null,
          allowQuantity: true,
          sortOrder: 1,
          dependsOnOptionIds: [],
        },
        {
          id: "g-flat",
          sectionId: "sec",
          name: "Extras",
          instructions: null,
          selectionMode: "multi",
          minSelect: 0,
          maxSelect: null,
          allowQuantity: false,
          sortOrder: 2,
          dependsOnOptionIds: [],
        },
      ],
      options: [
        {
          id: "o-pp",
          groupId: "g-pp",
          label: "Plated Dinner",
          description: "Per person",
          sortOrder: 0,
          unitPrice: 95,
          isIncluded: false,
          offeringId: null,
          pricingModel: "per_person",
        },
        {
          id: "o-included",
          groupId: "g-pp",
          label: "Chicken Entrée",
          description: null,
          sortOrder: 1,
          unitPrice: 0,
          isIncluded: true,
          offeringId: null,
        },
        {
          id: "o-chairs",
          groupId: "g-qty",
          label: "Chiavari Chairs",
          description: null,
          sortOrder: 0,
          unitPrice: 5,
          isIncluded: false,
          offeringId: null,
        },
        {
          id: "o-hours",
          groupId: "g-qty",
          label: "Extra Coordinator Hour",
          description: null,
          sortOrder: 1,
          unitPrice: 80,
          isIncluded: false,
          offeringId: null,
        },
        {
          id: "o-flat",
          groupId: "g-flat",
          label: "Day-of Coordinator",
          description: "Flat fee",
          sortOrder: 0,
          unitPrice: 1200,
          isIncluded: false,
          offeringId: null,
          pricingModel: "flat",
        },
      ],
    });

    const answers = {
      "g-pp": { optionIds: ["o-pp"] },
      "g-qty": {
        optionIds: ["o-chairs", "o-hours"],
        quantities: { "o-chairs": 40, "o-hours": 3 },
      },
      "g-flat": { optionIds: ["o-flat"] },
    };

    const projected = resolveSelectedOptions(definition, answers, { guestCount: 50 });
    assert.equal(financialDeltaFromLines(projected), 50 * 95 + 40 * 5 + 3 * 80 + 1200);

    const summary = buildCoupleApproveSummary({
      lines: [],
      definition,
      answers,
      guestCount: 50,
    });
    assert.equal(summary.choiceExtrasTotal, 50 * 95 + 200 + 240 + 1200);
    assert.equal(summary.additionalTotal, summary.choiceExtrasTotal);

    // Switch to included entrée → choice extras drop plated amount.
    const includedOnly = buildCoupleApproveSummary({
      lines: [],
      definition,
      answers: {
        "g-pp": { optionIds: ["o-included"] },
        "g-qty": { optionIds: [] },
        "g-flat": { optionIds: [] },
      },
      guestCount: 50,
    });
    assert.equal(includedOnly.choiceExtrasTotal, 0);
    assert.equal(includedOnly.additionalTotal, 0);
    assert.ok(includedOnly.included.some((l) => l.description === "Chicken Entrée"));
  });

  it("selection changes and removals update the commitment", () => {
    const definition = def({
      groups: [{
        id: "g1",
        sectionId: "sec",
        name: "Dinner",
        instructions: null,
        selectionMode: "single",
        minSelect: 0,
        maxSelect: 1,
        allowQuantity: false,
        sortOrder: 0,
        dependsOnOptionIds: [],
      }],
      options: [
        {
          id: "o-buffet",
          groupId: "g1",
          label: "Buffet Dinner",
          description: "Per person",
          sortOrder: 0,
          unitPrice: 72,
          isIncluded: false,
          offeringId: null,
          pricingModel: "per_person",
        },
        {
          id: "o-plated",
          groupId: "g1",
          label: "Plated Dinner",
          description: "Per person",
          sortOrder: 1,
          unitPrice: 95,
          isIncluded: false,
          offeringId: null,
          pricingModel: "per_person",
        },
      ],
    });

    const withBuffet = buildCoupleApproveSummary({
      lines: [{
        id: "setup",
        description: "Extra Setup Hour",
        sectionId: null,
        quantity: 2,
        unit: "hours",
        unitPrice: 80,
        amount: 160,
        isIncluded: false,
      }],
      definition,
      answers: { g1: { optionIds: ["o-buffet"] } },
      guestCount: 25,
    });
    assert.equal(withBuffet.additionalTotal, 1960);

    const switched = buildCoupleApproveSummary({
      lines: withBuffet.additional.filter((l) => !l.fromChoice).map((l) => ({
        id: l.id,
        description: l.description,
        sectionId: null,
        quantity: l.quantity,
        unit: l.unit,
        unitPrice: l.unitPrice,
        amount: l.amount,
        isIncluded: l.isIncluded,
      })),
      definition,
      answers: { g1: { optionIds: ["o-plated"] } },
      guestCount: 25,
    });
    assert.equal(switched.choiceExtrasTotal, 25 * 95);
    assert.equal(switched.additionalTotal, 160 + 25 * 95);

    const cleared = buildCoupleApproveSummary({
      lines: switched.additional.filter((l) => !l.fromChoice).map((l) => ({
        id: l.id,
        description: l.description,
        sectionId: null,
        quantity: l.quantity,
        unit: l.unit,
        unitPrice: l.unitPrice,
        amount: l.amount,
        isIncluded: l.isIncluded,
      })),
      definition,
      answers: { g1: { optionIds: [] } },
      guestCount: 25,
    });
    assert.equal(cleared.choiceExtrasTotal, 0);
    assert.equal(cleared.additionalTotal, 160);
  });

  it("zero additional charges when only included lines and included choices", () => {
    const definition = def({
      groups: [{
        id: "g1",
        sectionId: "sec",
        name: "Entrée",
        instructions: null,
        selectionMode: "single",
        minSelect: 1,
        maxSelect: 1,
        allowQuantity: false,
        sortOrder: 0,
        dependsOnOptionIds: [],
      }],
      options: [{
        id: "o1",
        groupId: "g1",
        label: "Chicken",
        description: null,
        sortOrder: 0,
        unitPrice: 0,
        isIncluded: true,
        offeringId: null,
      }],
    });
    const summary = buildCoupleApproveSummary({
      lines: [{
        id: "l1",
        description: "Venue fee",
        sectionId: null,
        quantity: 1,
        unit: null,
        unitPrice: 0,
        amount: 0,
        isIncluded: true,
      }],
      definition,
      answers: { g1: { optionIds: ["o1"] } },
      guestCount: 100,
    });
    assert.equal(summary.additionalTotal, 0);
    assert.equal(summary.choiceExtrasTotal, 0);
  });

  it("stale expected total rejects silent approval of a different commitment", () => {
    const definition = def({
      groups: [{
        id: "g1",
        sectionId: "sec",
        name: "Dinner",
        instructions: null,
        selectionMode: "single",
        minSelect: 1,
        maxSelect: 1,
        allowQuantity: false,
        sortOrder: 0,
        dependsOnOptionIds: [],
      }],
      options: [{
        id: "o-buffet",
        groupId: "g1",
        label: "Buffet Dinner",
        description: "Per person",
        sortOrder: 0,
        unitPrice: 72,
        isIncluded: false,
        offeringId: null,
        pricingModel: "per_person",
      }],
    });

    const atReview = buildCoupleApproveSummary({
      lines: [],
      definition,
      answers: { g1: { optionIds: ["o-buffet"] } },
      guestCount: 25,
    });
    assert.equal(atReview.additionalTotal, 1800);

    const afterHeadcountChange = buildCoupleApproveSummary({
      lines: [],
      definition,
      answers: { g1: { optionIds: ["o-buffet"] } },
      guestCount: 30,
    });
    assert.equal(afterHeadcountChange.additionalTotal, 2160);
    assert.ok(Math.abs(afterHeadcountChange.additionalTotal - atReview.additionalTotal) > 0.02);

    // Server gate mirrors this comparison (couple-document approve path).
    const coupleDoc = readFileSync("lib/event-orders/couple-document.ts", "utf8");
    assert.match(coupleDoc, /expectedAdditionalTotal/);
    assert.match(coupleDoc, /Your Event Order totals changed\. Review the updated amounts before approving\./);
  });

  it("pre-approval, apply path, and invoice transfer amounts agree for Avery numbers", () => {
    const definition = def({
      groups: [{
        id: "g1",
        sectionId: "sec",
        name: "Dinner",
        instructions: null,
        selectionMode: "single",
        minSelect: 1,
        maxSelect: 1,
        allowQuantity: false,
        sortOrder: 0,
        dependsOnOptionIds: [],
      }],
      options: [{
        id: "o-buffet",
        groupId: "g1",
        label: "Buffet Dinner",
        description: "Per person",
        sortOrder: 0,
        unitPrice: 72,
        isIncluded: false,
        offeringId: null,
        pricingModel: "per_person",
      }],
    });
    const answers = { g1: { optionIds: ["o-buffet"] } };
    const guestCount = 25;
    const applyDelta = financialDeltaFromLines(
      resolveSelectedOptions(definition, answers, { guestCount }),
    );
    const summary = buildCoupleApproveSummary({
      lines: [{
        id: "setup",
        description: "Extra Setup Hour",
        sectionId: null,
        quantity: 2,
        unit: "hours",
        unitPrice: 80,
        amount: 160,
        isIncluded: false,
      }],
      definition,
      answers,
      guestCount,
    });
    assert.equal(applyDelta, 1800);
    assert.equal(summary.choiceExtrasTotal, applyDelta);
    assert.equal(summary.additionalTotal, 1960);
    // Invoice new charges bill EO additional lines after apply: setup + buffet.
    const invoiceable = 160 + applyDelta;
    assert.equal(invoiceable, summary.additionalTotal);
  });
});

describe("Invoice new charges — draft protection (presentation + transfer)", () => {
  it("addToExistingPlan opens the draft instead of creating a second amendment", () => {
    const plan = addToExistingPlan(
      [{
        id: "inv-draft",
        status: "draft",
        invoiceNumber: "INV-1960",
        eventOrderId: "eo-1",
        amendedByInvoiceId: null,
      }],
      "eo-1",
    );
    assert.deepEqual(plan, { kind: "open", invoiceId: "inv-draft" });
  });

  it("journey shows Open draft invoice when unbilled lines sit on a draft", () => {
    const { current } = describeEventOrderJourney({
      choices: [{ status: "finalized" }],
      eventOrder: {
        status: "finalized",
        sharedAt: "2026-10-01T00:00:00Z",
        clientAgreedAt: "2026-10-01T00:00:00Z",
        clientAgreedRevision: 3,
        revision: 3,
      },
      hasEoInvoice: true,
      eoInvoiceStatus: "draft",
      unbilledAmount: 1960,
    });
    assert.equal(current.primaryLabel, "Open draft invoice");
    assert.equal(current.action, "open_invoice");
  });
});
