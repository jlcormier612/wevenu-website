/**
 * Permanent regression: complementary Ceremony + Reception must be created by
 * the genuine inherit / prepare-release / ensure-working lifecycle — never by
 * acceptance harnesses inserting event_floor_plan_setups directly.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  groupOfferedTemplatesByPurpose,
  shouldUseSetupPackageForOffers,
} from "@/lib/floor-plans/ensure-setup-package-from-offers";

const read = (p: string) => readFileSync(resolve(p), "utf8");

describe("inherit → setup package regression (no harness setups)", () => {
  it("wires inherit, prepare-release, and ensureWorkingFloorPlanAction to the package bridge", () => {
    const inherit = read("lib/event-setup/inherit.ts");
    const prepare = read("lib/event-setup/prepare-release.ts");
    const actions = read("app/(app)/events/[id]/floor-plan-actions.ts");
    const recovery = read("lib/floor-plans/ensure-setup-package-from-existing-offers.ts");
    const bridge = read("lib/floor-plans/ensure-setup-package-from-offers.ts");

    assert.match(inherit, /ensureSetupPackageFromOfferedTemplates/);
    assert.match(prepare, /ensureSetupPackageFromOfferedTemplates/);
    assert.match(actions, /ensureSetupPackageFromExistingOffers/);
    assert.match(recovery, /ensureSetupPackageFromOfferedTemplates/);
    // Package seed is idempotent: existing setups short-circuit without rewrite.
    assert.match(bridge, /already_has_setups/);
    assert.match(bridge, /reason: "package_seeded"/);
    // Venue ensure-working must not fall through to sole-offer seeding once setups exist.
    assert.match(actions, /already_has_setups/);
    assert.match(actions, /setup_package_present/);
  });

  it("does not treat Ceremony + Reception as a single exclusive chooser group", () => {
    const ceremonyReception = [
      { templateId: "c", name: "Wedding Ceremony", sourceMasterKey: "FP-03", sortOrder: 0 },
      { templateId: "r", name: "Wedding Reception", sourceMasterKey: "FP-02", sortOrder: 1 },
    ];
    assert.equal(shouldUseSetupPackageForOffers(ceremonyReception), true);
    const groups = groupOfferedTemplatesByPurpose(ceremonyReception);
    assert.equal(groups.length, 2);
    assert.deepEqual(
      groups.map((g) => g.setupName),
      ["Ceremony", "Reception"],
    );
  });

  it("keeps Reception alternatives independent of Ceremony", () => {
    const groups = groupOfferedTemplatesByPurpose([
      { templateId: "c", name: "Ceremony", sourceMasterKey: "FP-03", sortOrder: 0 },
      { templateId: "r1", name: "Rounds", sourceMasterKey: "FP-02", sortOrder: 1 },
      { templateId: "r2", name: "Long tables", sourceMasterKey: "FP-02", sortOrder: 2 },
    ]);
    assert.equal(groups.length, 2);
    const reception = groups.find((g) => g.setupName === "Reception");
    assert.equal(reception?.templates.length, 2);
    assert.equal(groups.find((g) => g.setupName === "Ceremony")?.templates.length, 1);
  });

  it("venue Floor Plans workspace triggers ensureWorking once when offers exist without operational plan", () => {
    const workspace = read("components/events/floor-plan-workspace.tsx");
    assert.match(workspace, /ensureWorkingFloorPlanAction/);
    assert.match(workspace, /ensureAttempted\.current/);
    assert.match(workspace, /activeOffers\.length === 0/);
  });
});
