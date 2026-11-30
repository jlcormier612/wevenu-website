import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const migration = readFileSync(
  join(process.cwd(), "supabase/migrations/20270408120000_complementary_inventory_reuse.sql"),
  "utf8",
);

describe("complementary inventory reuse migration", () => {
  it("defines peak + remaining helpers and rewrites catalog/add", () => {
    assert.match(migration, /_peak_complementary_item_demand/);
    assert.match(migration, /_remaining_complementary_for_plan/);
    assert.match(migration, /_event_working_layout_rows/);
    assert.match(migration, /inventory_sharing_mode/);
    assert.match(migration, /inventory_turnaround_minutes/);
    assert.match(migration, /get_portal_floor_plan_furniture_catalog/);
    assert.match(migration, /add_portal_floor_plan_table/);
    assert.match(migration, /for update of fp/);
  });

  it("keeps untracked matching per-layout and EO via shared snapshot helper", () => {
    assert.match(migration, /limit_source = 'untracked'/);
    assert.match(migration, /_shared_event_order_item_quantity/);
    assert.match(migration, /_inventory_reserved_elsewhere/);
  });

  it("uses activity assignment times with conservative full-day fallback", () => {
    assert.match(migration, /scheduled_date/);
    assert.match(migration, /start_time/);
    assert.match(migration, /end_time/);
    assert.match(migration, /Incomplete times/i);
  });
});
