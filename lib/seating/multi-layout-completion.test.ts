import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { decideSeatingTaskCompletion } from "@/lib/seating/multi-layout-completion";

describe("decideSeatingTaskCompletion", () => {
  it("completes when the only seating-enabled layout is submitted", () => {
    const d = decideSeatingTaskCompletion([
      { floorPlanId: "ceremony", seatingEnabled: false, hasSubmission: false },
      { floorPlanId: "reception", seatingEnabled: true, hasSubmission: true },
    ]);
    assert.equal(d.completeEventTask, true);
    assert.deepEqual(d.pendingRequiredIds, []);
  });

  it("does not complete when one of two seating-enabled layouts is still pending", () => {
    const d = decideSeatingTaskCompletion([
      { floorPlanId: "a", seatingEnabled: true, hasSubmission: true },
      { floorPlanId: "b", seatingEnabled: true, hasSubmission: false },
    ]);
    assert.equal(d.completeEventTask, false);
    assert.deepEqual(d.pendingRequiredIds, ["b"]);
  });

  it("completes when every seating-enabled layout has a submission", () => {
    const d = decideSeatingTaskCompletion([
      { floorPlanId: "a", seatingEnabled: true, hasSubmission: true },
      { floorPlanId: "b", seatingEnabled: true, hasSubmission: true },
      { floorPlanId: "c", seatingEnabled: false, hasSubmission: false },
    ]);
    assert.equal(d.completeEventTask, true);
  });

  it("does not complete when no seating-enabled layouts exist", () => {
    const d = decideSeatingTaskCompletion([
      { floorPlanId: "ceremony", seatingEnabled: false, hasSubmission: false },
    ]);
    assert.equal(d.completeEventTask, false);
    assert.deepEqual(d.requiredLayoutIds, []);
  });
});
