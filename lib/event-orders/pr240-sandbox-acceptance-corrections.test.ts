/**
 * Regression locks for PR #240 independent Sandbox acceptance corrections F01–F06.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { buildCoupleApproveSummary } from "@/lib/event-orders/couple-approve-summary";

function read(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
}

describe("PR #240 sandbox acceptance corrections", () => {
  it("F01: Additional priced lines stay out of What's included", () => {
    const summary = buildCoupleApproveSummary({
      lines: [
        {
          id: "inc",
          description: "Folding chairs",
          sectionId: null,
          quantity: 54,
          unit: "chairs",
          unitPrice: null,
          amount: 0,
          isIncluded: true,
        },
        {
          id: "add",
          description: "Acceptance 240 Extra Setup Hour",
          sectionId: null,
          quantity: 2,
          unit: "hours",
          unitPrice: 80,
          amount: 160,
          isIncluded: false,
        },
      ],
      definition: null,
      answers: {},
    });
    assert.equal(summary.included.length, 1);
    assert.equal(summary.additional.length, 1);
    assert.equal(summary.additionalTotal, 160);
    assert.equal(summary.included[0]!.description, "Folding chairs");
    assert.equal(summary.additional[0]!.description, "Acceptance 240 Extra Setup Hour");
  });

  it("F02: Add item stays pending with Adding… and never retries after persist", () => {
    const sheet = read("components/event-orders/add-line-sheet.tsx");
    assert.match(sheet, /Adding…/);
    assert.match(sheet, /guidanceAfterAddLineAttempt/);
    assert.match(sheet, /persistedRef/);
    assert.match(sheet, /finishUncertain/);
    assert.match(sheet, /submitLockRef/);
    assert.match(sheet, /if \(pending && !v\) return/);
    const panel = read("components/event-orders/event-order-panel.tsx");
    assert.match(panel, /onAdded=\{async \(\) => \{ await refresh\(\); \}\}/);
    const outcome = read("lib/event-orders/add-line-mutation-outcome.ts");
    assert.match(outcome, /do not add it again/i);
    assert.match(outcome, /Check the Event Order before trying again/);
  });

  it("F04: Completing or deferring promotes the next pending active activity", async () => {
    const {
      buildGuidedSetupPlan,
      pickRecommendedGuidedActivityId,
      guidedActivePlanActivities,
      guidedLaterPlanActivities,
    } = await import("@/lib/setup-hub/guided-resource-setup");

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

    const initial = buildGuidedSetupPlan({ ...base, activityProgress: {} });
    assert.equal(pickRecommendedGuidedActivityId(initial), "furniture");

    const afterFurnitureDone = buildGuidedSetupPlan({
      ...base,
      activityProgress: { furniture: "done" },
    });
    assert.equal(pickRecommendedGuidedActivityId(afterFurnitureDone), "linens");
    assert.equal(guidedLaterPlanActivities(afterFurnitureDone).length, 0);

    const afterLinensDeferred = buildGuidedSetupPlan({
      ...base,
      activityProgress: { furniture: "done", linens: "later" },
    });
    assert.equal(pickRecommendedGuidedActivityId(afterLinensDeferred), "catering");
    assert.deepEqual(
      guidedLaterPlanActivities(afterLinensDeferred).map((a) => a.id),
      ["linens"],
    );
    assert.ok(!guidedActivePlanActivities(afterLinensDeferred).some((a) => a.id === "linens"));

    const afterResumeLinens = buildGuidedSetupPlan({
      ...base,
      activityProgress: { furniture: "done", linens: "pending" },
    });
    assert.equal(pickRecommendedGuidedActivityId(afterResumeLinens), "linens");
    assert.equal(
      guidedActivePlanActivities(afterResumeLinens).filter((a) => a.id === "linens").length,
      1,
    );
    assert.equal(guidedLaterPlanActivities(afterResumeLinens).length, 0);
  });

  it("F03: Quick inventory counts only actual changes", () => {
    const ui = read("components/inventory/quick-inventory-setup.tsx");
    assert.match(ui, /quick-inv-review-count/);
    assert.match(ui, /`\$\{changed\} item\$\{changed === 1 \? "" : "s"\} updated`/);
    assert.match(ui, /Your inventory quantities have been saved/);
    assert.match(ui, /changedOnly/);
    const action = read("app/(app)/library/inventory/quick-setup/actions.ts");
    assert.match(action, /previousQty === qty/);
  });

  it("F04: Deferred activities are excluded from the active plan list", () => {
    const wizard = read("components/setup-hub/guided-resource-setup-wizard.tsx");
    assert.match(wizard, /guidedActivePlanActivities/);
    assert.match(wizard, /guidedLaterPlanActivities/);
    assert.match(wizard, /pickRecommendedGuidedActivityId/);
    assert.match(wizard, /Saved for later/);
    assert.match(wizard, /guided-resume-/);
    assert.match(wizard, /onMark\(activity\.id, "pending"\)/);
  });

  it("F05: No-package bookings use Included in your booking wording", () => {
    const panel = read("components/event-orders/event-order-panel.tsx");
    assert.match(
      panel,
      /selectedPackageName \? "Covered by package" : "Included in your booking"/,
    );
  });

  it("F06: Offering copy uses selected groups, not selected majors", () => {
    const offerings = read("components/offerings/offerings-library-section.tsx");
    assert.doesNotMatch(offerings, /selected majors/);
    assert.match(offerings, /selected groups/);
    assert.match(
      offerings,
      /You can group options under an existing offering, even if it doesn&apos;t have any options yet\./,
    );
  });
});
