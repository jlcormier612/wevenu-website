import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  resolveInheritedFloorPlanSpaceId,
  shouldFollowActivitySpaceChange,
  spaceIdFromAssignments,
  useKeyForLayoutPurpose,
  useKeyForSetupName,
} from "@/lib/floor-plans/inherit-space";

describe("hybrid floor plan space inherit", () => {
  it("prefers template space over activity assignment", () => {
    assert.equal(
      resolveInheritedFloorPlanSpaceId({
        templateSpaceId: "tmpl-lawn",
        assignmentSpaceId: "assign-hall",
      }),
      "tmpl-lawn",
    );
  });

  it("falls back to activity assignment when template has no space", () => {
    assert.equal(
      resolveInheritedFloorPlanSpaceId({
        templateSpaceId: null,
        assignmentSpaceId: "assign-lawn",
      }),
      "assign-lawn",
    );
  });

  it("maps ceremony/reception setup names and purposes to use keys", () => {
    assert.equal(useKeyForSetupName("Ceremony"), "ceremony");
    assert.equal(useKeyForSetupName("Reception"), "reception");
    assert.equal(useKeyForSetupName("Cocktail Hour"), "cocktail_hour");
    assert.equal(useKeyForLayoutPurpose("ceremony"), "ceremony");
    assert.equal(useKeyForLayoutPurpose("reception"), "reception");
    assert.equal(useKeyForLayoutPurpose("same_room_flip"), null);
  });

  it("resolves assignment space by use key without name matching", () => {
    const assignments = [
      { useKey: "ceremony", spaceId: "lawn" },
      { useKey: "reception", spaceId: "hall" },
    ];
    assert.equal(spaceIdFromAssignments(assignments, "ceremony"), "lawn");
    assert.equal(spaceIdFromAssignments(assignments, "reception"), "hall");
    assert.equal(spaceIdFromAssignments(assignments, null), null);
  });

  it("adopts activity space change only for still-null plans", () => {
    assert.equal(
      shouldFollowActivitySpaceChange({
        planSpaceId: null,
        previousAssignmentSpaceId: "lawn",
      }),
      true,
    );
  });

  it("preserves explicit plan rooms even when they equal the previous assignment", () => {
    // Grace-shaped: venue chose Lawn on the Ceremony layout while ceremony
    // assignment was also Lawn — changing assignment must not rewrite the plan.
    assert.equal(
      shouldFollowActivitySpaceChange({
        planSpaceId: "lawn",
        previousAssignmentSpaceId: "lawn",
      }),
      false,
    );
    assert.equal(
      shouldFollowActivitySpaceChange({
        planSpaceId: "hall",
        previousAssignmentSpaceId: "lawn",
      }),
      false,
    );
  });
});
