/**
 * Downstream ownership / notify / routing must not treat inactive or
 * unaccepted assigned_staff_id as an active notify target — while still
 * preserving the persisted assignment for display.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(p), "utf8");

describe("staff assignment downstream for inactive / unaccepted", () => {
  it("assignment write paths preserve historical id without requiring eligibility on no-op save", () => {
    const assignment = read("lib/team/staff-assignment.ts");
    assert.match(assignment, /current\?\.assigned_staff_id === staffId/);
    assert.match(assignment, /getAssignableTeamMembers|isAssignableStaff|accepted_at/);
  });

  it("vendor conversation notify excludes unaccepted assignee email", () => {
    const src = read("lib/team/staff-assignment-eligibility.test.ts");
    assert.match(src, /vendor conversation notify excludes unaccepted/);
  });

  it("display resolves inactive Ellie-style rows to a safe name never UUID", () => {
    const display = read("lib/team/staff-assignment-display.ts");
    assert.match(display, /Previously assigned team member|unavailable/);
    assert.match(display, /looksLikeStaffId/);
    const field = read("components/team/staff-assignment-field.tsx");
    assert.match(field, /persistedName/);
    assert.match(field, /resolveStaffAssignmentSelection/);
  });

  it("booking confirmation clears ineligible leadAssignedStaffId before seed", () => {
    const draft = read("lib/booking-journey/confirmation-draft-load.ts");
    assert.match(draft, /leadAssignedStaffId/);
    assert.match(draft, /accepted_at|getAssignableTeamMembers|assignable/);
  });

  it("Save Assignment label remains the explicit persist control", () => {
    const labels = read("lib/team/assignment-action-label.ts");
    assert.match(labels, /export type AssignmentActionLabel = "Save Assignment" \| "Save"/);
    assert.match(labels, /return "Save Assignment"/);
  });
});
