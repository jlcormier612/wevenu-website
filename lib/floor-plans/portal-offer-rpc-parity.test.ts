/**
 * Guards Sandbox↔Production parity for portal floor-plan offer RPCs.
 * Production was missing get_portal_floor_plan_offers / preview while the
 * venue still persisted event_floor_plan_offers — couples saw "hasn't shared".
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(p), "utf8");

describe("portal floor plan offer RPC repair", () => {
  it("repair migration restores list + preview RPCs used by portal APIs", () => {
    const repair = read(
      "supabase/migrations/20270402120000_restore_portal_floor_plan_offer_list_rpcs.sql",
    );
    assert.match(repair, /create or replace function public\.get_portal_floor_plan_offers\(p_token text\)/);
    assert.match(
      repair,
      /create or replace function public\.get_portal_floor_plan_offer_preview\(/,
    );
    assert.match(repair, /from public\.event_floor_plan_offers o/);
    assert.match(repair, /grant execute on function public\.get_portal_floor_plan_offers\(text\)/);
    assert.match(
      repair,
      /grant execute on function public\.get_portal_floor_plan_offer_preview\(text, uuid\)/,
    );

    const listRoute = read("app/api/portal/floor-plan-offers/route.ts");
    assert.match(listRoute, /get_portal_floor_plan_offers/);
    const previewRoute = read("app/api/portal/floor-plan-offers/[offerId]/route.ts");
    assert.match(previewRoute, /get_portal_floor_plan_offer_preview/);
  });
});
