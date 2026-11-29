/**
 * Explicit-save assignment button uses Save Assignment (or Save).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { assignmentActionLabel } from "@/lib/team/assignment-action-label";

const field = readFileSync(resolve("components/team/staff-assignment-field.tsx"), "utf8");
const leadDetail = readFileSync(resolve("components/leads/lead-detail.tsx"), "utf8");
const eventDetail = readFileSync(resolve("components/events/event-detail.tsx"), "utf8");
const conversation = readFileSync(resolve("components/conversations/conversation-thread.tsx"), "utf8");
const pipeline = readFileSync(resolve("components/leads/pipeline-booked-confirm-dialog.tsx"), "utf8");

describe("staff assignment action label", () => {
  it("uses Save Assignment with compact Save fallback", () => {
    assert.equal(assignmentActionLabel("staff-1"), "Save Assignment");
    assert.equal(assignmentActionLabel(""), "Save Assignment");
    assert.equal(assignmentActionLabel(null, { compact: true }), "Save");
  });

  it("tracks persistedId separately from dirty selected value", () => {
    assert.match(field, /const \[persistedId, setPersistedId\]/);
    assert.match(field, /assignmentActionLabel\(persistedId/);
    assert.match(field, /dirtyRef\.current = true/);
    assert.match(field, /if \(result\.ok\) \{[\s\S]*setPersistedId\(next\)/);
    const onChange = field.slice(
      field.indexOf("onValueChange={(next)"),
      field.indexOf("<SelectTrigger"),
    );
    assert.doesNotMatch(onChange, /setPersistedId/);
  });

  it("ignores stale prop refresh after save until the server value catches up", () => {
    // Regression: first Edit/Save looked successful, then snapped back to the
    // previous owner until a second save (stale router.refresh / RSC props).
    assert.match(field, /pendingSavedRef/);
    assert.match(field, /pendingSavedRef\.current = next/);
    assert.match(field, /Stale RSC\/props after save/);
    assert.match(field, /incoming === pendingSavedRef\.current/);
  });

  it("lead Sales owner and event Event owner both use StaffAssignmentField", () => {
    assert.match(leadDetail, /label="Sales owner"/);
    assert.match(leadDetail, /testId="lead-staff-assignment"/);
    assert.match(eventDetail, /label="Event owner"/);
    assert.match(eventDetail, /testId="event-owner-assignment"/);
  });

  it("resolves historical assignees via persistedName instead of raw ids", () => {
    assert.match(field, /persistedName/);
    assert.match(field, /resolveStaffAssignmentSelection/);
    assert.match(eventDetail, /eventOwnerPersistedName/);
    assert.match(leadDetail, /salesOwnerPersistedName/);
  });

  it("documents exceptions that are not Save assignment controls", () => {
    assert.doesNotMatch(conversation, /Save Assignment|"Save"/);
    assert.match(conversation, /Assigned coordinator/);
    assert.doesNotMatch(pipeline, /StaffAssignmentField/);
    assert.doesNotMatch(pipeline, /Save Assignment/);
  });
});
