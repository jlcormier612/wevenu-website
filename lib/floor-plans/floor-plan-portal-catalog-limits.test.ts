import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const migration = readFileSync(
  resolve("supabase/migrations/20261422300000_floor_plan_portal_furniture_catalog_limits.sql"),
  "utf8",
);
const eoIndependentMigration = readFileSync(
  resolve("supabase/migrations/20270407120000_portal_furniture_independent_of_eo.sql"),
  "utf8",
);
const addRoute = readFileSync(resolve("app/api/portal/floor-plans/add-table/route.ts"), "utf8");
const catalogRoute = readFileSync(
  resolve("app/api/portal/floor-plans/furniture-catalog/route.ts"),
  "utf8",
);
const removeRoute = readFileSync(
  resolve("app/api/portal/floor-plans/remove-object/route.ts"),
  "utf8",
);
const portalSection = readFileSync(resolve("components/portal/floor-plan-section.tsx"), "utf8");
const portalView = readFileSync(resolve("components/portal/floor-plan-view.tsx"), "utf8");
const collabTest = readFileSync(resolve("lib/floor-plans/floor-plan-collab-complete.test.ts"), "utf8");

describe("Floor plan portal furniture catalog + quantity limits", () => {
  it("catalog RPC exposes inventory remaining and plan-type safety cap", () => {
    assert.match(migration, /get_portal_floor_plan_furniture_catalog/);
    assert.match(migration, /quantity_not_configured/);
    assert.match(migration, /quantity_exceeded/);
    assert.match(migration, /_portal_floor_plan_type_safety_cap/);
    assert.match(migration, /inventoryItems/);
    assert.match(migration, /planTableTypes/);
    assert.match(migration, /coordinateModel/);
    assert.match(catalogRoute, /get_portal_floor_plan_furniture_catalog/);
  });

  it("add_portal_floor_plan_table enforces inventory qty and drops unlimited 5-arg body", () => {
    assert.match(migration, /drop function if exists public\.add_portal_floor_plan_table\(text, uuid, text, numeric, numeric\)/);
    assert.match(migration, /p_inventory_item_id uuid/);
    assert.match(migration, /for update/);
    assert.match(migration, /quantity_not_configured/);
    assert.match(migration, /quantity_exceeded/);
    assert.match(migration, /outside_room/);
    assert.match(addRoute, /inventoryItemId/);
    assert.match(addRoute, /p_inventory_item_id/);
  });

  it("move rejects outside_room when room dims are configured", () => {
    assert.match(migration, /outside_room/);
    assert.match(migration, /room_width_ft/);
    assert.match(migration, /room_depth_ft/);
  });

  it("remove blocks assigned guests unless confirm_unassign", () => {
    assert.match(migration, /remove_portal_floor_plan_object/);
    assert.match(migration, /has_assignments/);
    assert.match(migration, /p_confirm_unassign/);
    assert.match(removeRoute, /remove_portal_floor_plan_object/);
    assert.match(removeRoute, /confirmUnassign/);
  });

  it("portal UI is catalog-driven with capacity, room scale, and remove flow", () => {
    assert.match(portalSection, /floor-plan-furniture-catalog/);
    assert.match(portalSection, /floor-plan-catalog-item/);
    assert.match(portalSection, /Add furniture/);
    assert.match(portalSection, /seats/);
    assert.match(portalSection, /floor-plan-room-boundary/);
    assert.match(portalSection, /floor-plan-room-scale/);
    assert.match(portalSection, /floor-plan-remove-table/);
    assert.match(portalSection, /catalogLimitLabel\(item\)/);
    assert.match(portalSection, /Ask your venue about adding more/);
    assert.match(portalSection, /Available to add/);
    assert.match(portalSection, /floor-plan-catalog-unavailable/);
    assert.match(portalSection, /floor-plan-catalog-matching|Matching furniture on this layout/);
    assert.match(portalSection, /planTypeAvailabilityLabel/);
    assert.doesNotMatch(portalSection, /system safety limit/i);
    assert.doesNotMatch(portalSection, /\$\{item\.remaining\} more can be added/);
    assert.doesNotMatch(portalSection, /\{item\.shape \?\? item\.objectType\}/);
    assert.match(portalSection, /catalogItemTitle\(item\)/);
    assert.match(portalSection, /catalogItemShowsSeatingCapacity/);
    assert.match(portalSection, /Rectangular table/);
    assert.match(portalSection, /Ceremony row/);
    assert.match(portalView, /seats/);
    assert.doesNotMatch(portalSection, /objectType: "table_round"/);
  });

  it("EO-independent catalog uses stock/untracked without EO and blocks matching bypass with shared EO", () => {
    assert.match(eoIndependentMigration, /_event_has_shared_event_order/);
    assert.match(eoIndependentMigration, /_shared_event_order_item_quantity/);
    assert.match(eoIndependentMigration, /event_order_share_snapshots/);
    assert.match(eoIndependentMigration, /limit_source/);
    assert.match(eoIndependentMigration, /'untracked'/);
    assert.match(eoIndependentMigration, /hasSharedEventOrder/);
    assert.match(eoIndependentMigration, /not v_shared_eo/);
    assert.match(eoIndependentMigration, /Ceremony row/);
    assert.match(eoIndependentMigration, /_inventory_reserved_elsewhere/);
    assert.match(portalSection, /hasPrimaryAdds/);
    assert.match(portalSection, /floor-plan-catalog-nothing-addable|Available from your venue/);
  });

  it("keeps prior catalog/add_portal signatures and grants for callers", () => {
    assert.match(eoIndependentMigration, /get_portal_floor_plan_furniture_catalog\(\s*p_token text,\s*p_floor_plan_id uuid/s);
    assert.match(
      eoIndependentMigration,
      /add_portal_floor_plan_table\(\s*p_token text,\s*p_floor_plan_id uuid,\s*p_object_type text default null,\s*p_x numeric default 200,\s*p_y numeric default 200,\s*p_inventory_item_id uuid default null/s,
    );
    assert.match(eoIndependentMigration, /grant execute on function public\.get_portal_floor_plan_furniture_catalog\(text, uuid\)/);
    assert.match(eoIndependentMigration, /grant execute on function public\.add_portal_floor_plan_table\(text, uuid, text, numeric, numeric, uuid\)/);
    assert.match(addRoute, /p_inventory_item_id/);
    assert.match(catalogRoute, /get_portal_floor_plan_furniture_catalog/);
  });

  it("prior collab regression suite still covers Ready/lock/add surface", () => {
    assert.match(collabTest, /add_portal_floor_plan_table/);
    assert.match(collabTest, /floor-plan-add-table/);
  });
});
