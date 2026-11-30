import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

describe("seating required working layouts migration", () => {
  const migration = readFileSync(
    resolve("supabase/migrations/20270406120000_seating_required_working_layouts.sql"),
    "utf8",
  );
  const setupService = readFileSync(resolve("lib/floor-plans/setup-service.ts"), "utf8");
  const multi = readFileSync(resolve("lib/seating/multi-layout-completion.ts"), "utf8");

  it("defines required ids from setup working layouts, not every view plan", () => {
    assert.match(migration, /_event_seating_required_layout_ids/);
    assert.match(migration, /operational_floor_plan_id/);
    assert.match(migration, /couple_selected_floor_plan_id/);
    assert.match(migration, /event_floor_plan_setup_members/);
    assert.match(migration, /not \(select present from has_setups\)/);
    assert.match(migration, /Unselected alternatives do not block/);
  });

  it("syncs seating_submitted when working layout changes", () => {
    assert.match(migration, /sync_event_seating_task_status/);
    assert.match(migration, /tasksReopened/);
    assert.match(setupService, /sync_event_seating_task_status/);
    assert.match(setupService, /setSetupWorkingLayout/);
  });

  it("enriches get_seating_floor_plans with isWorkingLayout", () => {
    assert.match(migration, /isWorkingLayout/);
    assert.match(migration, /setupName/);
  });

  it("application completion helper requires requiredForCompletion", () => {
    assert.match(multi, /requiredForCompletion/);
    assert.match(multi, /workingLayoutIdForSetup/);
  });
});
