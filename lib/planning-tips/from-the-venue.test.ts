import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildFromTheVenueItems,
  fromTheVenueHasContent,
} from "@/lib/planning-tips/from-the-venue";
import type { PublishedPlanningTip } from "@/lib/planning-tips/types";
import type { VenueGuideForAudience } from "@/lib/venue-guide/audience";

function emptyGuide(): VenueGuideForAudience {
  return {
    parkingInfo: null,
    transportation: null,
    nearbyAccommodations: null,
    hotelBlocks: [],
    rainPlan: null,
    policies: null,
    ceremonyInstructions: null,
    thingsToDo: null,
    faqs: [],
    importantContacts: [],
    parkingUsesVendorOverride: false,
  };
}

function tip(
  partial: Partial<PublishedPlanningTip> & Pick<PublishedPlanningTip, "id" | "title">,
): PublishedPlanningTip {
  return {
    category: "Day-of",
    body: "Arrive early.",
    sortOrder: 0,
    ...partial,
  };
}

describe("fromTheVenueHasContent", () => {
  it("is false when guide empty and no tips — UI must hide entirely", () => {
    assert.equal(fromTheVenueHasContent({ guide: null, tips: [] }), false);
    assert.equal(fromTheVenueHasContent({ guide: emptyGuide(), tips: [] }), false);
  });

  it("is true when guest tip or guest guide prose exists", () => {
    assert.equal(
      fromTheVenueHasContent({
        guide: null,
        tips: [tip({ id: "t1", title: "Coat check" })],
      }),
      true,
    );
    assert.equal(
      fromTheVenueHasContent({
        guide: { ...emptyGuide(), policies: "No sparklers" },
        tips: [],
      }),
      true,
    );
  });
});

describe("buildFromTheVenueItems", () => {
  it("returns no rows when empty", () => {
    assert.deepEqual(buildFromTheVenueItems({ guide: emptyGuide(), tips: [] }), []);
  });

  it("merges opt-in guide sections and guest tips into accordion rows", () => {
    const items = buildFromTheVenueItems({
      guide: {
        ...emptyGuide(),
        parkingInfo: "Lot A",
        policies: "No drones",
        faqs: [{ question: "Kids?", answer: "Welcome" }],
      },
      tips: [
        tip({ id: "t1", title: "Coat check", category: "Day-of", sortOrder: 1 }),
        tip({ id: "t2", title: "Uber zone", category: "Travel", sortOrder: 0 }),
      ],
    });

    assert.deepEqual(
      items.map((i) => i.id),
      ["guide-parking", "guide-policies", "guide-faq-0", "tip-t2", "tip-t1"],
    );
    assert.equal(items.find((i) => i.id === "guide-parking")?.body, "Lot A");
    assert.equal(items.find((i) => i.id === "tip-t2")?.category, "Travel");
  });
});
