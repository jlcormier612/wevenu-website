import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { operationalPlanIdsForInventoryUsage } from "@/lib/inventory/operational-usage-plans";

describe("operationalPlanIdsForInventoryUsage", () => {
  it("counts only working layouts when setups exist (excludes alternatives)", () => {
    const ids = operationalPlanIdsForInventoryUsage({
      setups: [
        { operationalPlanId: "ceremony", memberPlanIds: ["ceremony"] },
        {
          operationalPlanId: "garden",
          coupleSelectedPlanId: null,
          memberPlanIds: ["garden", "ballroom"],
        },
        { operationalPlanId: "rehearsal", memberPlanIds: ["rehearsal"] },
      ],
      allPlanIds: ["ceremony", "garden", "ballroom", "rehearsal"],
    });
    assert.deepEqual(ids.sort(), ["ceremony", "garden", "rehearsal"].sort());
    assert.ok(!ids.includes("ballroom"));
  });

  it("recalculates when working layout switches to the former alternative", () => {
    const before = operationalPlanIdsForInventoryUsage({
      setups: [{
        operationalPlanId: "garden",
        memberPlanIds: ["garden", "ballroom"],
      }],
      allPlanIds: ["garden", "ballroom"],
    });
    const after = operationalPlanIdsForInventoryUsage({
      setups: [{
        operationalPlanId: "ballroom",
        memberPlanIds: ["garden", "ballroom"],
      }],
      allPlanIds: ["garden", "ballroom"],
    });
    assert.deepEqual(before, ["garden"]);
    assert.deepEqual(after, ["ballroom"]);
  });

  it("falls back to couple-selected then first member", () => {
    assert.deepEqual(
      operationalPlanIdsForInventoryUsage({
        setups: [{
          operationalPlanId: null,
          coupleSelectedPlanId: "preferred",
          memberPlanIds: ["a", "preferred", "b"],
        }],
        allPlanIds: ["a", "preferred", "b"],
      }),
      ["preferred"],
    );
    assert.deepEqual(
      operationalPlanIdsForInventoryUsage({
        setups: [{
          operationalPlanId: null,
          coupleSelectedPlanId: null,
          memberPlanIds: ["first", "second"],
        }],
        allPlanIds: ["first", "second"],
      }),
      ["first"],
    );
  });

  it("legacy events without setups count every plan", () => {
    assert.deepEqual(
      operationalPlanIdsForInventoryUsage({
        setups: [],
        allPlanIds: ["only-plan", "another"],
      }).sort(),
      ["another", "only-plan"],
    );
  });

  it("repository uses operational helper and complementary peak usage", () => {
    const repo = readFileSync(join(process.cwd(), "lib/inventory/repository.ts"), "utf8");
    assert.match(repo, /operationalPlanIdsForInventoryUsage/);
    assert.match(repo, /getOperationalUsagePlanIds/);
    assert.match(repo, /event_floor_plan_setups/);
    assert.match(repo, /loadComplementaryUsageContext/);
    assert.match(repo, /peakForItem/);
  });


  it("workspace and editor copy describe working layouts and peak reuse", () => {
    const workspace = readFileSync(join(process.cwd(), "components/events/floor-plan-workspace.tsx"), "utf8");
    const editor = readFileSync(join(process.cwd(), "components/floor-plan/floor-plan-editor.tsx"), "utf8");
    assert.match(workspace, /working layouts/);
    assert.match(workspace, /Unselected alternatives are not counted/);
    assert.match(workspace, /peak concurrent demand/);
    assert.match(editor, /working layouts/);
    assert.match(editor, /peak concurrent demand/);
    assert.match(editor, /eventUsageIncludesPlan/);
    assert.match(editor, /This layout is an alternative/);
    assert.match(editor, /reuseUncertain/);
  });
});

