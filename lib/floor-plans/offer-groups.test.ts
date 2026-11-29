import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  complementaryGroupsWithoutSpaces,
  groupFloorPlanOffers,
  resolveOfferGroupKey,
} from "@/lib/floor-plans/offer-groups";

describe("floor plan offer groups", () => {
  it("treats Ceremony + Reception (null space) as complementary groups", () => {
    const groups = complementaryGroupsWithoutSpaces({
      ceremonyName: "Wedding Ceremony",
      receptionName: "Wedding Reception",
    });
    assert.equal(groups.length, 2);
    assert.ok(groups.every((g) => !g.requiresSelection && g.soleOffer));
  });

  it("same space with two alternatives requires selection within one group", () => {
    const space = "space-barn";
    const groups = groupFloorPlanOffers([
      { offerId: "a", templateId: "t1", name: "Long tables", spaceId: space, sortOrder: 0 },
      { offerId: "b", templateId: "t2", name: "Rounds", spaceId: space, sortOrder: 1 },
    ]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]!.requiresSelection, true);
    assert.equal(groups[0]!.soleOffer, null);
  });

  it("explicit offerGroupKey wins over space", () => {
    assert.equal(
      resolveOfferGroupKey({
        offerId: "x",
        templateId: "t",
        name: "Ceremony",
        spaceId: "space-1",
        offerGroupKey: "ceremony",
      }),
      "ceremony",
    );
  });

  it("zero offers yields no groups; one offer is sole", () => {
    assert.deepEqual(groupFloorPlanOffers([]), []);
    const one = groupFloorPlanOffers([
      { offerId: "a", templateId: "t", name: "Only", spaceId: null },
    ]);
    assert.equal(one.length, 1);
    assert.equal(one[0]!.requiresSelection, false);
  });
});
