import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  decideSeatingTaskCompletion,
  workingLayoutIdForSetup,
} from "@/lib/seating/multi-layout-completion";

describe("decideSeatingTaskCompletion", () => {
  it("completes when the only required seating-enabled layout is submitted", () => {
    const d = decideSeatingTaskCompletion([
      { floorPlanId: "ceremony", seatingEnabled: false, requiredForCompletion: false, hasSubmission: false },
      { floorPlanId: "reception", seatingEnabled: true, requiredForCompletion: true, hasSubmission: true },
    ]);
    assert.equal(d.completeEventTask, true);
    assert.deepEqual(d.pendingRequiredIds, []);
  });

  it("does not complete when one of two required layouts is still pending", () => {
    const d = decideSeatingTaskCompletion([
      { floorPlanId: "a", seatingEnabled: true, requiredForCompletion: true, hasSubmission: true },
      { floorPlanId: "b", seatingEnabled: true, requiredForCompletion: true, hasSubmission: false },
    ]);
    assert.equal(d.completeEventTask, false);
    assert.deepEqual(d.pendingRequiredIds, ["b"]);
  });

  it("ignores unfinished unselected alternatives when working layouts are submitted", () => {
    const d = decideSeatingTaskCompletion([
      { floorPlanId: "ceremony", seatingEnabled: true, requiredForCompletion: true, hasSubmission: true },
      { floorPlanId: "garden", seatingEnabled: true, requiredForCompletion: true, hasSubmission: true },
      { floorPlanId: "ballroom", seatingEnabled: true, requiredForCompletion: false, hasSubmission: false },
      { floorPlanId: "rehearsal", seatingEnabled: true, requiredForCompletion: true, hasSubmission: true },
    ]);
    assert.equal(d.completeEventTask, true);
    assert.deepEqual(d.requiredLayoutIds, ["ceremony", "garden", "rehearsal"]);
    assert.deepEqual(d.pendingRequiredIds, []);
  });

  it("does not let alternative submission alone satisfy the working layout", () => {
    const d = decideSeatingTaskCompletion([
      { floorPlanId: "garden", seatingEnabled: true, requiredForCompletion: true, hasSubmission: false },
      { floorPlanId: "ballroom", seatingEnabled: true, requiredForCompletion: false, hasSubmission: true },
    ]);
    assert.equal(d.completeEventTask, false);
    assert.deepEqual(d.pendingRequiredIds, ["garden"]);
  });

  it("completes when every required layout has a submission", () => {
    const d = decideSeatingTaskCompletion([
      { floorPlanId: "a", seatingEnabled: true, requiredForCompletion: true, hasSubmission: true },
      { floorPlanId: "b", seatingEnabled: true, requiredForCompletion: true, hasSubmission: true },
      { floorPlanId: "c", seatingEnabled: false, requiredForCompletion: false, hasSubmission: false },
    ]);
    assert.equal(d.completeEventTask, true);
  });

  it("does not complete when no required seating-enabled layouts exist", () => {
    const d = decideSeatingTaskCompletion([
      { floorPlanId: "ceremony", seatingEnabled: false, requiredForCompletion: false, hasSubmission: false },
    ]);
    assert.equal(d.completeEventTask, false);
    assert.deepEqual(d.requiredLayoutIds, []);
  });

  it("after switching working layout, pending follows the new required plan", () => {
    const before = decideSeatingTaskCompletion([
      { floorPlanId: "garden", seatingEnabled: true, requiredForCompletion: true, hasSubmission: true },
      { floorPlanId: "ballroom", seatingEnabled: true, requiredForCompletion: false, hasSubmission: false },
    ]);
    assert.equal(before.completeEventTask, true);

    const after = decideSeatingTaskCompletion([
      { floorPlanId: "garden", seatingEnabled: true, requiredForCompletion: false, hasSubmission: true },
      { floorPlanId: "ballroom", seatingEnabled: true, requiredForCompletion: true, hasSubmission: false },
    ]);
    assert.equal(after.completeEventTask, false);
    assert.deepEqual(after.pendingRequiredIds, ["ballroom"]);
  });
});

describe("workingLayoutIdForSetup", () => {
  it("prefers operational, then couple selected, then first member", () => {
    assert.equal(
      workingLayoutIdForSetup({
        operationalPlanId: "op",
        coupleSelectedPlanId: "sel",
        memberPlanIds: ["m1", "m2"],
      }),
      "op",
    );
    assert.equal(
      workingLayoutIdForSetup({
        operationalPlanId: null,
        coupleSelectedPlanId: "sel",
        memberPlanIds: ["m1"],
      }),
      "sel",
    );
    assert.equal(
      workingLayoutIdForSetup({
        operationalPlanId: null,
        coupleSelectedPlanId: null,
        memberPlanIds: ["m1", "m2"],
      }),
      "m1",
    );
  });
});
