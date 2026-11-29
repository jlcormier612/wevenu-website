import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  looksLikeStaffId,
  resolveStaffAssignmentSelection,
} from "@/lib/team/staff-assignment-display";

describe("staff assignment display", () => {
  const jennifer = { id: "db37c309-79e9-4963-842f-e6e7f9f9aa81", name: "Jennifer Cormier" };
  const ellieId = "0a9ae3bd-a41f-4bd8-a65e-74c672bd90af";

  it("shows Unassigned when empty", () => {
    const r = resolveStaffAssignmentSelection({ value: null, eligible: [jennifer] });
    assert.equal(r.selectedId, "");
    assert.equal(r.currentLabel, "Unassigned");
    assert.equal(r.historicalUnavailable, false);
    assert.deepEqual(r.options, [jennifer]);
  });

  it("uses eligible member names for assignable staff", () => {
    const r = resolveStaffAssignmentSelection({
      value: jennifer.id,
      eligible: [jennifer],
    });
    assert.equal(r.currentLabel, "Jennifer Cormier");
    assert.equal(r.historicalUnavailable, false);
  });

  it("never surfaces a raw UUID for inactive Ellie-style assignees", () => {
    const r = resolveStaffAssignmentSelection({
      value: ellieId,
      eligible: [jennifer],
      persistedName: "Ellie Morgan",
    });
    assert.equal(r.historicalUnavailable, true);
    assert.equal(r.currentLabel, "Ellie Morgan (unavailable)");
    assert.ok(r.options.some((o) => o.id === ellieId && o.name === "Ellie Morgan (unavailable)"));
    assert.ok(!r.currentLabel.includes(ellieId));
    assert.ok(looksLikeStaffId(ellieId));
    assert.ok(!looksLikeStaffId(r.currentLabel));
  });

  it("falls back to a generic safe label when the name cannot be resolved", () => {
    const r = resolveStaffAssignmentSelection({
      value: ellieId,
      eligible: [jennifer],
      persistedName: null,
    });
    assert.equal(r.currentLabel, "Previously assigned team member (unavailable)");
    assert.ok(!r.currentLabel.includes(ellieId));
  });
});
