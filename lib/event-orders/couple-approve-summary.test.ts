import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildCoupleApproveSummary,
  formatCoupleApproveSummaryLine,
} from "@/lib/event-orders/couple-approve-summary";
import type { ChoicesDefinition } from "@/lib/client-choices/types";
import { formatCurrency } from "@/lib/invoices/constants";

describe("couple approve summary", () => {
  it("lists included lines and selected choices separately", () => {
    const definition: ChoicesDefinition = {
      sections: [{ id: "sec", name: "Catering", guidance: null, sortOrder: 0 }],
      groups: [
        {
          id: "g1",
          sectionId: "sec",
          name: "Dinner style",
          instructions: null,
          selectionMode: "single",
          minSelect: 1,
          maxSelect: 1,
          allowQuantity: false,
          sortOrder: 0,
          dependsOnOptionIds: [],
        },
      ],
      options: [
        {
          id: "o1",
          groupId: "g1",
          label: "Plated",
          description: null,
          sortOrder: 0,
          unitPrice: null,
          isIncluded: true,
          offeringId: null,
        },
        {
          id: "o2",
          groupId: "g1",
          label: "Buffet",
          description: null,
          sortOrder: 1,
          unitPrice: null,
          isIncluded: true,
          offeringId: null,
        },
      ],
    };

    const summary = buildCoupleApproveSummary({
      lines: [
        {
          id: "l1",
          description: "Venue coordinator",
          sectionId: "sec",
          quantity: 1,
          unit: null,
          unitPrice: null,
          amount: 0,
          isIncluded: true,
        },
        {
          id: "l2",
          description: "Tables & chairs",
          sectionId: "sec",
          quantity: 1,
          unit: null,
          unitPrice: null,
          amount: 0,
          isIncluded: true,
        },
      ],
      definition,
      answers: { g1: { optionIds: ["o1"] } },
    });

    assert.equal(summary.included.length, 3); // 2 EO + included Plated choice
    assert.equal(summary.included[0]!.description, "Venue coordinator");
    assert.equal(summary.additional.length, 0);
    assert.equal(summary.additionalTotal, 0);
    assert.equal(summary.choiceExtrasTotal, 0);
    assert.equal(summary.choices.length, 1);
    assert.equal(summary.choices[0]!.groupName, "Dinner style");
    assert.deepEqual(summary.choices[0]!.optionLabels, ["Plated"]);
  });

  it("omits groups with no selected options", () => {
    const summary = buildCoupleApproveSummary({
      lines: [
        {
          id: "l1",
          description: "Included item",
          sectionId: null,
          quantity: 1,
          unit: null,
          unitPrice: null,
          amount: 0,
          isIncluded: true,
        },
      ],
      definition: null,
      answers: {},
    });
    assert.equal(summary.included.length, 1);
    assert.equal(summary.additional.length, 0);
    assert.equal(summary.choices.length, 0);
  });

  it("keeps Additional lines out of What's included and totals priced extras", () => {
    const summary = buildCoupleApproveSummary({
      lines: [
        {
          id: "l1",
          description: "Folding chairs",
          sectionId: null,
          quantity: 54,
          unit: "chairs",
          unitPrice: null,
          amount: 0,
          isIncluded: true,
        },
        {
          id: "l2",
          description: "Extra setup staffing",
          sectionId: null,
          quantity: 2,
          unit: "hours",
          unitPrice: 80,
          amount: 160,
          isIncluded: false,
        },
        {
          id: "l3",
          description: "Unset-price add-on",
          sectionId: null,
          quantity: 1,
          unit: null,
          unitPrice: null,
          amount: 0,
          isIncluded: false,
        },
      ],
      definition: null,
      answers: {},
    });

    assert.equal(summary.included.length, 1);
    assert.equal(summary.included[0]!.description, "Folding chairs");
    assert.equal(summary.additional.length, 2);
    assert.equal(summary.additional[0]!.description, "Extra setup staffing");
    assert.equal(summary.additional[0]!.amount, 160);
    assert.equal(summary.additionalTotal, 160);
  });

  it("scales per-person selections by guest count and combines with existing extras", () => {
    const definition: ChoicesDefinition = {
      sections: [{ id: "sec", name: "Food", guidance: null, sortOrder: 0 }],
      groups: [
        {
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
        },
      ],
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
      ],
    };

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
      answers: { g1: { optionIds: ["o-buffet"] } },
      guestCount: 25,
    });

    assert.equal(summary.choiceExtrasTotal, 1800);
    assert.equal(summary.additionalTotal, 1960);
    const buffet = summary.additional.find((l) => l.description === "Buffet Dinner");
    assert.ok(buffet);
    assert.equal(buffet!.quantity, 25);
    assert.equal(buffet!.amount, 1800);
    assert.equal(buffet!.fromChoice, true);
    assert.match(
      formatCoupleApproveSummaryLine(buffet!, formatCurrency),
      /25 guests × \$72 per person — \$1,800$/,
    );
    const setup = summary.additional.find((l) => l.description === "Extra Setup Hour");
    assert.ok(setup);
    assert.match(
      formatCoupleApproveSummaryLine(setup!, formatCurrency),
      /2 hours × \$80 — \$160$/,
    );
  });

  it("does not treat a per-person unit price as the full choice impact without guests", () => {
    const definition: ChoicesDefinition = {
      sections: [],
      groups: [
        {
          id: "g1",
          sectionId: null,
          name: "Dinner",
          instructions: null,
          selectionMode: "single",
          minSelect: 0,
          maxSelect: 1,
          allowQuantity: false,
          sortOrder: 0,
          dependsOnOptionIds: [],
        },
      ],
      options: [
        {
          id: "o1",
          groupId: "g1",
          label: "Buffet Dinner",
          description: "Per person",
          sortOrder: 0,
          unitPrice: 72,
          isIncluded: false,
          offeringId: null,
          pricingModel: "per_person",
        },
      ],
    };
    const withoutGuests = buildCoupleApproveSummary({
      lines: [],
      definition,
      answers: { g1: { optionIds: ["o1"] } },
      guestCount: null,
    });
    // Unknown headcount → qty 1 (authoritative apply path); never silently 0.
    assert.equal(withoutGuests.choiceExtrasTotal, 72);

    const withGuests = buildCoupleApproveSummary({
      lines: [],
      definition,
      answers: { g1: { optionIds: ["o1"] } },
      guestCount: 25,
    });
    assert.equal(withGuests.choiceExtrasTotal, 1800);
  });
});
