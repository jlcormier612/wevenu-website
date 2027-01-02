import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(resolve(path), "utf8");

describe("couple portal export uses current seating", () => {
  it("Export my data still calls get_portal_export", () => {
    assert.match(read("app/api/portal/export/route.ts"), /get_portal_export/);
  });

  it("the live export function reads floor-plan seating, not the retired tables", () => {
    const sql = read("supabase/migrations/20270508010000_portal_export_floor_plan_seating.sql");
    assert.match(sql, /create or replace function public\.get_portal_export/);
    assert.match(sql, /public\.floor_plans/);
    assert.match(sql, /public\.floor_plan_objects/);
    assert.match(sql, /public\.guest_seat_assignments/);
    assert.doesNotMatch(sql, /couple_seating_arrangements/);
    assert.doesNotMatch(sql, /public\.seating_tables/);
    assert.match(sql, /couple_guests/);
    assert.match(sql, /couple_budgets/);
  });
});
