import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const prior = readFileSync(
  resolve("supabase/migrations/20270407120000_portal_furniture_independent_of_eo.sql"),
  "utf8",
);
const tip = readFileSync(
  resolve("supabase/migrations/20270408120000_complementary_inventory_reuse.sql"),
  "utf8",
);
const portalTypes = readFileSync(resolve("lib/portal/types.ts"), "utf8");

/** Top-level keys of the portal furniture catalog JSON response (stable contract). */
const CATALOG_TOP_LEVEL_KEYS = [
  "planId",
  "coupleMayAddTables",
  "isReady",
  "clientLayoutStatus",
  "roomWidthFt",
  "roomDepthFt",
  "measurementUnit",
  "hasSharedEventOrder",
  "inventoryItems",
  "planTableTypes",
  "coordinateModel",
] as const;

function catalogFunctionBody(sql: string): string {
  const start = sql.indexOf("create or replace function public.get_portal_floor_plan_furniture_catalog");
  assert.ok(start >= 0, "catalog function missing");
  const rest = sql.slice(start);
  const end = rest.search(/\ncreate or replace function public\.add_portal_floor_plan_table/);
  return end >= 0 ? rest.slice(0, end) : rest;
}

function assertCatalogReturnContract(sql: string, label: string) {
  const body = catalogFunctionBody(sql);
  const retIdx = body.lastIndexOf("return jsonb_build_object");
  assert.ok(retIdx >= 0, `${label}: missing return jsonb_build_object`);
  const ret = body.slice(retIdx, retIdx + 1200);
  for (const key of CATALOG_TOP_LEVEL_KEYS) {
    assert.match(ret, new RegExp(`'${key}'\\s*,`), `${label}: missing top-level key ${key}`);
  }
  assert.doesNotMatch(ret, /'planTypes'\s*,/, `${label}: must not use planTypes`);
  // Order: measurementUnit before hasSharedEventOrder; planTableTypes before coordinateModel
  const mUnit = ret.indexOf("'measurementUnit'");
  const shared = ret.indexOf("'hasSharedEventOrder'");
  const tableTypes = ret.indexOf("'planTableTypes'");
  const coord = ret.indexOf("'coordinateModel'");
  assert.ok(mUnit >= 0 && mUnit < shared, `${label}: measurementUnit before hasSharedEventOrder`);
  assert.ok(tableTypes >= 0 && tableTypes < coord, `${label}: planTableTypes before coordinateModel`);
}

describe("portal furniture catalog response contract", () => {
  it("prior tip and INV-COMPLEMENT tip share the same top-level catalog keys", () => {
    assertCatalogReturnContract(prior, "20270407120000");
    assertCatalogReturnContract(tip, "20270408120000");
  });

  it("TypeScript PortalFloorPlanFurnitureCatalog matches the SQL contract", () => {
    for (const key of [
      "planTableTypes",
      "measurementUnit",
      "coordinateModel",
      "hasSharedEventOrder",
      "inventoryItems",
    ]) {
      assert.match(portalTypes, new RegExp(`${key}[?:]`));
    }
    assert.doesNotMatch(portalTypes, /^\s*planTypes\?:/m);
  });

  it("coordinateModel payload shape is unchanged", () => {
    assert.match(tip, /'coordinateModel',\s*jsonb_build_object\s*\(\s*'unit',\s*'inch'/);
    assert.match(tip, /Canvas coordinates are inches/);
  });
});
