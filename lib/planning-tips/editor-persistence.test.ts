import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { join } from "node:path";

const ROOT = join(process.cwd());
const TIPS_ACTIONS = readFileSync(join(ROOT, "app/(app)/guide/tips-actions.ts"), "utf8");
const EDITOR = readFileSync(join(ROOT, "components/guide/planning-tips-editor.tsx"), "utf8");
const MIGRATION = readFileSync(
  join(ROOT, "supabase/migrations/20270414010000_venue_planning_tips.sql"),
  "utf8",
);
const PORTAL_SHELL = readFileSync(join(ROOT, "components/portal/portal-shell.tsx"), "utf8");
const PORTAL_API = readFileSync(join(ROOT, "app/api/portal/planning-tips/route.ts"), "utf8");

describe("planning tips Wave 1 wiring", () => {
  it("migration creates table, RLS, and portal RPC", () => {
    assert.match(MIGRATION, /create table public\.venue_planning_tips/);
    assert.match(MIGRATION, /enable row level security/);
    assert.match(MIGRATION, /get_planning_tips_for_portal/);
    assert.match(MIGRATION, /audience in \('clients', 'both'\)/);
    assert.match(MIGRATION, /published = true/);
  });

  it("server actions upsert/delete against venue_planning_tips", () => {
    assert.match(TIPS_ACTIONS, /from\("venue_planning_tips"\)/);
    assert.match(TIPS_ACTIONS, /export async function upsertPlanningTipAction/);
    assert.match(TIPS_ACTIONS, /export async function deletePlanningTipAction/);
    assert.match(TIPS_ACTIONS, /eq\("venue_id", venue\.id\)/);
  });

  it("editor defaults new tips to unpublished clients-only", () => {
    assert.match(EDITOR, /published: false/);
    assert.match(EDITOR, /audience: "clients"/);
    assert.match(EDITOR, /No published client tips yet/);
  });

  it("portal hides Tips nav until hasTips and mounts accordion section", () => {
    assert.match(PORTAL_SHELL, /id: "tips"/);
    assert.match(PORTAL_SHELL, /item\.id !== "tips" \|\| showTipsNav/);
    assert.match(PORTAL_SHELL, /PlanningTipsPortalSection/);
    assert.match(PORTAL_API, /get_planning_tips_for_portal/);
    assert.match(PORTAL_API, /hasTips: tips\.length > 0/);
  });
});
