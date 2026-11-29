/**
 * Floor Plans Phase 3 — required setups, scoped alternatives, package view seams.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { join } from "node:path";

import {
  alternativeMemberIds,
  eventUsesSetupPackage,
  layoutsBelongOnlyToSetup,
  portalShouldShowPackageView,
} from "@/lib/floor-plans/setups";

const root = process.cwd();
const migration = readFileSync(
  join(root, "supabase/migrations/20261425000000_floor_plans_phase3_required_setups.sql"),
  "utf8",
);
const portal = readFileSync(join(root, "components/portal/floor-plan-section.tsx"), "utf8");
const packagePanel = readFileSync(
  join(root, "components/events/floor-plan-setup-package.tsx"),
  "utf8",
);
const setupService = readFileSync(join(root, "lib/floor-plans/setup-service.ts"), "utf8");
const phase1 = readFileSync(join(root, "lib/floor-plans/phase1-contract-invariants.test.ts"), "utf8");
const phase2 = readFileSync(join(root, "lib/floor-plans/phase2-preference-decouple.test.ts"), "utf8");

describe("Phase 3 helpers — package vs simple path", () => {
  it("zero setups keeps simple path; any setup enables package mode", () => {
    assert.equal(eventUsesSetupPackage(0), false);
    assert.equal(eventUsesSetupPackage(1), true);
    assert.equal(portalShouldShowPackageView(false), false);
    assert.equal(portalShouldShowPackageView(true), true);
  });

  it("alternatives exclude the working layout for a setup", () => {
    const members = [
      { floorPlanId: "ceremony" },
      { floorPlanId: "reception-a" },
      { floorPlanId: "reception-b" },
    ];
    assert.deepEqual(alternativeMemberIds(members, "reception-a"), ["ceremony", "reception-b"]);
  });

  it("layouts for one setup never include another setup's members", () => {
    const memberships = [
      { setupId: "s-ceremony", floorPlanId: "fp-garden" },
      { setupId: "s-reception", floorPlanId: "fp-a" },
      { setupId: "s-reception", floorPlanId: "fp-b" },
    ];
    assert.equal(
      layoutsBelongOnlyToSetup("s-reception", memberships, ["fp-a", "fp-b"]),
      true,
    );
    assert.equal(
      layoutsBelongOnlyToSetup("s-reception", memberships, ["fp-a", "fp-garden"]),
      false,
    );
  });
});

describe("Phase 3 migration — explicit setups, no name inference, detach-safe", () => {
  it("creates setup and member tables with unique floor_plan membership", () => {
    assert.match(migration, /create table if not exists public\.event_floor_plan_setups/);
    assert.match(migration, /create table if not exists public\.event_floor_plan_setup_members/);
    assert.match(migration, /unique \(floor_plan_id\)/);
    assert.match(migration, /never inferred/i);
  });

  it("portal preference RPC historically was setup-scoped and preference-only (250)", () => {
    assert.match(migration, /select_portal_setup_floor_plan_preference/);
    assert.match(migration, /Does not set operational, share, or seating/);
    assert.match(migration, /Does not mutate other setups/);
    assert.match(migration, /get_portal_floor_plan_setups/);
  });

  it("complete-workflow migration makes setup select establish working layout", () => {
    const workflow = readFileSync(
      join(root, "supabase/migrations/20270121120000_floor_plans_complete_workflow.sql"),
      "utf8",
    );
    const setupSelect = workflow
      .split("create or replace function public.select_portal_setup_floor_plan_preference")[1]!;
    assert.match(setupSelect, /operational_floor_plan_id = p_floor_plan_id/);
    assert.match(setupSelect, /couple_preference_status = 'applied'/);
    assert.match(setupSelect, /proposed_replacement/);
    assert.doesNotMatch(setupSelect, /update public\.guest_seat_assignments|delete from public\.guest_seat_assignments/);
  });

  it("does not destructively backfill or reinterpret legacy events", () => {
    assert.match(migration, /No destructive backfill/);
    assert.doesNotMatch(migration, /update public\.events[\s\S]{0,80}setup/i);
  });
});

describe("Phase 3 UI seams", () => {
  it("portal package view uses Your Floor Plans overview with independent open", () => {
    assert.match(portal, /Your Floor Plans/);
    assert.match(portal, /floor-plan-wedding-setups/);
    assert.match(portal, /showPackageView/);
    assert.match(portal, /ChooseLayoutSection/);
    assert.match(portal, /onOpenLayout/);
  });

  it("venue organizer is progressive and detach preserves layouts", () => {
    assert.match(packagePanel, /Organize setups/);
    assert.match(packagePanel, /Start with Ceremony \+ Reception/);
    assert.match(packagePanel, /Detach/);
    assert.match(packagePanel, /Layouts stay on the event/);
    assert.match(setupService, /deleteSetupMember/);
    assert.match(setupService, /preserves layout/i);
    assert.match(setupService, /ensureDefaultWeddingSetups/);
    assert.match(setupService, /DEFAULT_WEDDING_SETUP_NAMES/);
  });
});

describe("Phase 3 does not reopen Phase 1/2 invariants", () => {
  it("Phase 1 complementary-setup presentation and Phase 2 preference suites remain present", () => {
    assert.match(phase1, /multi-layout \+ complementary setup presentation/);
    assert.match(phase1, /setup-first venue overview is mounted/);
    assert.match(phase2, /select_portal_floor_plan_offer/);
    assert.match(phase2, /does not set operational\/share\/seating/i);
  });
});
