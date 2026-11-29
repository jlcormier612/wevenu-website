import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  shouldOfferSetAsWorkingLayout,
  venueSetupPackageNextStep,
} from "@/lib/floor-plans/setup-presentation";
import type { SetupWithMembers } from "@/lib/floor-plans/setups";
import type { FloorPlan } from "@/lib/floor-plans/types";

function setup(
  partial: Partial<SetupWithMembers> & { id: string; name: string },
): SetupWithMembers {
  return {
    venueId: "v",
    eventId: "e",
    sortOrder: 0,
    coupleSelectedFloorPlanId: null,
    couplePreferenceStatus: null,
    coupleApprovedFloorPlanId: null,
    operationalFloorPlanId: null,
    seatingInUseFloorPlanId: null,
    createdAt: "",
    updatedAt: "",
    members: [],
    ...partial,
  };
}

function plan(partial: Partial<FloorPlan> & { id: string; name: string }): FloorPlan {
  return {
    venueId: "v",
    eventId: "e",
    clientId: null,
    spaceId: null,
    sourceTemplateId: null,
    roomWidthFt: null,
    roomDepthFt: null,
    backgroundImageUrl: null,
    sharedWithCouple: false,
    sharedWithVendors: false,
    seatingEnabled: false,
    coupleMayAddTables: false,
    clientLayoutStatus: "working",
    clientLayoutSubmittedAt: null,
    clientLayoutReviewedAt: null,
    clientLayoutReviewNote: null,
    finalizedAt: null,
    createdAt: "",
    updatedAt: "",
    ...partial,
  } as FloorPlan;
}

describe("venueSetupPackageNextStep", () => {
  it("summarizes complementary setups without waiting-on-selection copy", () => {
    const ceremony = plan({ id: "c", name: "Ceremony", clientLayoutStatus: "approved" });
    const reception = plan({ id: "r", name: "Reception", clientLayoutStatus: "approved" });
    const next = venueSetupPackageNextStep({
      setups: [
        setup({
          id: "s1",
          name: "Ceremony",
          operationalFloorPlanId: "c",
          members: [{
            id: "m1",
            venueId: "v",
            setupId: "s1",
            floorPlanId: "c",
            sortOrder: 0,
            floorPlanName: "Ceremony",
            sharedWithCouple: true,
          }],
        }),
        setup({
          id: "s2",
          name: "Reception",
          operationalFloorPlanId: "r",
          members: [{
            id: "m2",
            venueId: "v",
            setupId: "s2",
            floorPlanId: "r",
            sortOrder: 0,
            floorPlanName: "Reception",
            sharedWithCouple: true,
          }],
        }),
      ],
      floorPlans: [ceremony, reception],
    });
    assert.equal(next.badge, "Approved");
    assert.match(next.nextStep, /Ceremony/);
    assert.match(next.nextStep, /Reception/);
    assert.doesNotMatch(next.nextStep, /selection among/i);
  });
});

describe("shouldOfferSetAsWorkingLayout", () => {
  it("hides set-working for complementary setup working layouts", () => {
    const setups = [
      setup({
        id: "s1",
        name: "Ceremony",
        operationalFloorPlanId: "c",
        members: [{
          id: "m1",
          venueId: "v",
          setupId: "s1",
          floorPlanId: "c",
          sortOrder: 0,
          floorPlanName: "Ceremony",
          sharedWithCouple: true,
        }],
      }),
      setup({
        id: "s2",
        name: "Reception",
        operationalFloorPlanId: "r",
        members: [{
          id: "m2",
          venueId: "v",
          setupId: "s2",
          floorPlanId: "r",
          sortOrder: 0,
          floorPlanName: "Reception",
          sharedWithCouple: true,
        }],
      }),
    ];
    assert.equal(
      shouldOfferSetAsWorkingLayout({ setups, planId: "r", isOperationalForEvent: false }),
      false,
    );
  });

  it("allows set-working for an alternative within a setup", () => {
    const setups = [
      setup({
        id: "s1",
        name: "Ceremony",
        operationalFloorPlanId: "c",
        members: [
          {
            id: "m1",
            venueId: "v",
            setupId: "s1",
            floorPlanId: "c",
            sortOrder: 0,
            floorPlanName: "Ceremony",
            sharedWithCouple: true,
          },
          {
            id: "m2",
            venueId: "v",
            setupId: "s1",
            floorPlanId: "alt",
            sortOrder: 1,
            floorPlanName: "Alt",
            sharedWithCouple: true,
          },
        ],
      }),
    ];
    assert.equal(
      shouldOfferSetAsWorkingLayout({ setups, planId: "alt", isOperationalForEvent: false }),
      true,
    );
  });
});
