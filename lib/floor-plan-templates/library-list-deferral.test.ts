import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { join } from "node:path";

const root = process.cwd();

describe("resource architecture: final package exclusions", () => {
  it("floor plan list deferral is excluded (usable regression on Fancy)", () => {
    const page = readFileSync(join(root, "app/(app)/library/floor-plan-templates/page.tsx"), "utf8");
    assert.doesNotMatch(page, /includePreviewObjects:\s*false/);
    assert.doesNotMatch(page, /deferPreviewObjects/);
    assert.doesNotMatch(page, /loadEventsOnUse/);
  });

  it("offerings catalog keeps inventory on critical path (deferral excluded)", () => {
    const page = readFileSync(join(root, "app/(app)/library/offerings/page.tsx"), "utf8");
    assert.match(page, /getItems\(\)/);
    assert.doesNotMatch(page, /loadInventoryItems/);
  });
});

describe("resource architecture: retained EO / quick inventory", () => {
  it("event order library defers client groups with post-paint prefetch", () => {
    const page = readFileSync(join(root, "app/(app)/library/event-order-templates/page.tsx"), "utf8");
    assert.match(page, /loadClientGroupsOnUse/);
    assert.doesNotMatch(page, /getTemplateApplyClientGroups\(\)/);
    const list = readFileSync(join(root, "components/event-order-templates/event-order-template-list.tsx"), "utf8");
    assert.match(list, /warmClientGroups/);
    assert.match(list, /listEventOrderApplyClientGroupsAction/);
  });

  it("quick inventory uses slim match query", () => {
    const page = readFileSync(join(root, "app/(app)/library/inventory/quick-setup/page.tsx"), "utf8");
    assert.match(page, /getItemsForQuickSetupMatch/);
    assert.doesNotMatch(page, /getItemsForLibrary/);
    const repo = readFileSync(join(root, "lib/inventory/repository.ts"), "utf8");
    assert.match(repo, /getItemsForQuickSetupMatch/);
  });
});

describe("resource architecture: ensure fast-paths", () => {
  it("inventory / floor plans / event orders skip complete seeded walks", () => {
    for (const file of [
      "lib/inventory/provision.ts",
      "lib/floor-plan-templates/provision.ts",
      "lib/event-order-templates/provision.ts",
    ]) {
      const src = readFileSync(join(root, file), "utf8");
      assert.match(src, /venue_starter_provisioning/);
      assert.match(src, /fastPath/);
    }
  });
});
