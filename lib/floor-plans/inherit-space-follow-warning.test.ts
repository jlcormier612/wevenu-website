import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";
import { LAYOUT_SPACE_FOLLOW_WARNING } from "@/lib/floor-plans/inherit-space";

describe("layout space follow failure is visible", () => {
  it("exports a customer-facing warning string", () => {
    assert.match(LAYOUT_SPACE_FOLLOW_WARNING, /floor plan room/i);
    assert.doesNotMatch(LAYOUT_SPACE_FOLLOW_WARNING, /RPC|supabase|null space_id/i);
  });

  it("replaceEventSpaceAssignments surfaces layoutSpaceWarning on follow failure", () => {
    const src = readFileSync(resolve("lib/events/space-assignments.ts"), "utf8");
    assert.match(src, /layoutSpaceWarning/);
    assert.match(src, /LAYOUT_SPACE_FOLLOW_WARNING/);
    assert.match(src, /layout space follow failed/);
  });

  it("schedule + edit event UI toast layoutSpaceWarning", () => {
    const edit = readFileSync(resolve("components/events/event-edit-form.tsx"), "utf8");
    const schedule = readFileSync(resolve("components/events/edit-booking-schedule-dialog.tsx"), "utf8");
    assert.match(edit, /layoutSpaceWarning/);
    assert.match(schedule, /layoutSpaceWarning/);
  });
});
