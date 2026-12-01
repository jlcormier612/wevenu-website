import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  GUIDED_RESOURCE_SETUP_KEY,
  buildGuidedNextSteps,
  buildGuidedSetupPlan,
  guidedActivePlanActivities,
  guidedActivityHref,
  guidedLaterPlanActivities,
  mergeGuidedIntoOperationalChoices,
  parseGuidedResourceSetup,
  pickRecommendedGuidedActivityId,
  preserveGuidedWhenSavingOperational,
  providesFromDispositions,
} from "@/lib/setup-hub/guided-resource-setup";

describe("parseGuidedResourceSetup", () => {
  it("returns empty state for missing blob", () => {
    const parsed = parseGuidedResourceSetup({ inventory: "using" });
    assert.equal(parsed.status, "not_started");
    assert.deepEqual(parsed.provides, []);
    assert.deepEqual(parsed.activityProgress, {});
  });

  it("reads nested guided blob without treating it as operational choice", () => {
    const parsed = parseGuidedResourceSetup({
      inventory: "using",
      [GUIDED_RESOURCE_SETUP_KEY]: {
        status: "in_progress",
        provides: ["furniture_equipment", "bogus"],
        dispositions: { furniture_equipment: "configure", food_catering: "skip" },
        lastStep: "categories",
        updatedAt: "2026-03-01T00:00:00.000Z",
        activityProgress: { furniture: "done" },
      },
    });
    assert.equal(parsed.status, "in_progress");
    assert.deepEqual(parsed.provides, ["furniture_equipment"]);
    assert.equal(parsed.dispositions.furniture_equipment, "configure");
    assert.equal(parsed.dispositions.food_catering, "skip");
    assert.equal(parsed.lastStep, "categories");
    assert.equal(parsed.activityProgress.furniture, "done");
  });
});

describe("merge / preserve guided blob", () => {
  it("merges guided prefs while keeping operational using/not_using keys", () => {
    const merged = mergeGuidedIntoOperationalChoices(
      { inventory: "using", floor_plans: "not_using" },
      {
        status: "completed",
        provides: ["furniture_equipment"],
        dispositions: { furniture_equipment: "already_done" },
        lastStep: "done",
        updatedAt: "2026-03-02T00:00:00.000Z",
        activityProgress: { furniture: "done" },
      },
      { inventory: "using", [GUIDED_RESOURCE_SETUP_KEY]: { status: "in_progress" } },
    );
    assert.equal(merged.inventory, "using");
    assert.equal(merged.floor_plans, "not_using");
    const guided = merged[GUIDED_RESOURCE_SETUP_KEY] as {
      status: string;
      provides: string[];
      activityProgress: Record<string, string>;
    };
    assert.equal(guided.status, "completed");
    assert.deepEqual(guided.provides, ["furniture_equipment"]);
    assert.equal(guided.activityProgress.furniture, "done");
  });

  it("preserves guided blob when saving operational choices", () => {
    const out = preserveGuidedWhenSavingOperational(
      { inventory: "not_using" },
      {
        inventory: "using",
        [GUIDED_RESOURCE_SETUP_KEY]: {
          status: "exited_not_applicable",
          provides: [],
          dispositions: {},
          lastStep: null,
          updatedAt: "2026-03-01T00:00:00.000Z",
        },
      },
    );
    assert.equal(out.inventory, "not_using");
    const guided = out[GUIDED_RESOURCE_SETUP_KEY] as { status: string };
    assert.equal(guided.status, "exited_not_applicable");
  });
});

describe("buildGuidedSetupPlan", () => {
  it("builds furniture quick-setup activity with guided return context", () => {
    const plan = buildGuidedSetupPlan({
      dispositions: { furniture_equipment: "configure" },
      hasConfiguredInventoryQty: false,
      hasOfferings: false,
      hasFloorPlanTemplates: false,
    });
    const furniture = plan.find((a) => a.id === "furniture");
    assert.ok(furniture);
    assert.match(furniture!.href, /focus=furniture/);
    assert.match(furniture!.href, /from=setup-hub/);
    assert.match(furniture!.href, /setupReturn=/);
    assert.match(furniture!.href, /Back\+to\+my\+setup\+plan|Back%20to%20my%20setup%20plan/);
    assert.ok(plan.some((a) => a.id === "floor_plans"));
  });

  it("omits skipped categories and puts later answers under later section", () => {
    const plan = buildGuidedSetupPlan({
      dispositions: {
        furniture_equipment: "later",
        linens_decor: "skip",
        food_catering: "configure",
        bar_beverages: "skip",
        services_enhancements: "skip",
      },
      hasConfiguredInventoryQty: false,
      hasOfferings: false,
      hasFloorPlanTemplates: false,
    });
    assert.ok(plan.some((a) => a.id === "furniture" && a.section === "later"));
    assert.ok(plan.some((a) => a.id === "catering" && a.section === "active"));
    assert.ok(!plan.some((a) => a.id === "linens"));
  });

  it("derives provides from dispositions", () => {
    assert.deepEqual(
      providesFromDispositions({
        furniture_equipment: "configure",
        food_catering: "skip",
        bar_beverages: "later",
      }),
      ["furniture_equipment", "bar_beverages"],
    );
  });

  it("promotes Recommended next after complete, defer, and resume without duplicates", () => {
    const base = {
      dispositions: {
        furniture_equipment: "configure" as const,
        linens_decor: "configure" as const,
        food_catering: "configure" as const,
        bar_beverages: "not_applicable" as const,
        services_enhancements: "not_applicable" as const,
      },
      hasConfiguredInventoryQty: false,
      hasConfiguredLinensQty: false,
      hasOfferings: false,
      hasFloorPlanTemplates: false,
      hasEventOrderTemplates: false,
    };

    assert.equal(
      pickRecommendedGuidedActivityId(buildGuidedSetupPlan({ ...base, activityProgress: {} })),
      "furniture",
    );

    const afterDone = buildGuidedSetupPlan({
      ...base,
      activityProgress: { furniture: "done" },
    });
    assert.equal(pickRecommendedGuidedActivityId(afterDone), "linens");

    const afterDefer = buildGuidedSetupPlan({
      ...base,
      activityProgress: { furniture: "done", linens: "later" },
    });
    assert.equal(pickRecommendedGuidedActivityId(afterDefer), "catering");
    assert.deepEqual(guidedLaterPlanActivities(afterDefer).map((a) => a.id), ["linens"]);
    assert.ok(!guidedActivePlanActivities(afterDefer).some((a) => a.id === "linens"));

    const afterResume = buildGuidedSetupPlan({
      ...base,
      activityProgress: { furniture: "done", linens: "pending", catering: "pending" },
    });
    assert.equal(pickRecommendedGuidedActivityId(afterResume), "linens");
    assert.equal(guidedActivePlanActivities(afterResume).filter((a) => a.id === "linens").length, 1);
    assert.equal(guidedLaterPlanActivities(afterResume).length, 0);
  });
});

describe("guidedActivityHref", () => {
  it("includes setup return to the plan", () => {
    const href = guidedActivityHref("/library/offerings", "catering");
    assert.match(href, /from=setup-hub/);
    assert.match(href, /guided-resources/);
    assert.match(href, /activity%3Dcatering|activity=catering/);
  });
});

describe("buildGuidedNextSteps (legacy)", () => {
  it("recommends furniture activity when qty not configured", () => {
    const steps = buildGuidedNextSteps({
      provides: ["furniture_equipment"],
      hasInventoryItems: true,
      hasConfiguredInventoryQty: false,
      hasOfferings: false,
      hasPackages: true,
      hasFloorPlanTemplates: false,
    });
    assert.ok(steps.some((s) => s.id === "furniture"));
    assert.ok(steps.some((s) => s.id === "floor_plans"));
  });

  it("does not recommend irrelevant food steps for space-only venue", () => {
    const steps = buildGuidedNextSteps({
      provides: [],
      hasInventoryItems: false,
      hasConfiguredInventoryQty: false,
      hasOfferings: false,
      hasPackages: false,
      hasFloorPlanTemplates: false,
    });
    assert.equal(steps.length, 0);
  });
});
