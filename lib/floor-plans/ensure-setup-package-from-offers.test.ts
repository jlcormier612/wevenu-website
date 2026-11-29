import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  groupOfferedTemplatesByPurpose,
  setupNameForPurpose,
  shouldUseSetupPackageForOffers,
} from "@/lib/floor-plans/ensure-setup-package-from-offers";

const read = (p: string) => readFileSync(resolve(p), "utf8");

describe("ensure setup package from offers — grouping", () => {
  it("treats Ceremony + Reception masters as complementary setups", () => {
    const groups = groupOfferedTemplatesByPurpose([
      { templateId: "a", name: "Wedding Ceremony", sourceMasterKey: "FP-03", sortOrder: 0 },
      { templateId: "b", name: "Wedding Reception", sourceMasterKey: "FP-02", sortOrder: 1 },
    ]);
    assert.equal(groups.length, 2);
    assert.equal(groups[0]!.setupName, "Ceremony");
    assert.equal(groups[1]!.setupName, "Reception");
    assert.equal(shouldUseSetupPackageForOffers([
      { templateId: "a", name: "Wedding Ceremony", sourceMasterKey: "FP-03" },
      { templateId: "b", name: "Wedding Reception", sourceMasterKey: "FP-02" },
    ]), true);
  });

  it("keeps two Reception alternatives under one setup", () => {
    const groups = groupOfferedTemplatesByPurpose([
      { templateId: "r1", name: "Rounds", sourceMasterKey: "FP-02", sortOrder: 0 },
      { templateId: "r2", name: "Long tables", sourceMasterKey: "FP-02", sortOrder: 1 },
    ]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]!.templates.length, 2);
    assert.equal(groups[0]!.setupName, "Reception");
  });

  it("uses Ceremony/Reception names matching default wedding setups", () => {
    assert.equal(setupNameForPurpose("ceremony"), "Ceremony");
    assert.equal(setupNameForPurpose("reception"), "Reception");
  });

  it("inherit and prepare-release call the setup package bridge", () => {
    const inherit = read("lib/event-setup/inherit.ts");
    const prepare = read("lib/event-setup/prepare-release.ts");
    assert.match(inherit, /ensureSetupPackageFromOfferedTemplates/);
    assert.match(prepare, /ensureSetupPackageFromOfferedTemplates/);
  });
});
