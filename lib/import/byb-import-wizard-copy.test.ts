/**
 * Regression: Bring Your Business import wizard category copy stays contextual.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

const wizard = readFileSync(resolve("components/settings/import-wizard.tsx"), "utf8");
const migrationCenter = readFileSync(resolve("components/settings/migration-center.tsx"), "utf8");
const page = readFileSync(resolve("app/(app)/setup-hub/bring-your-business/page.tsx"), "utf8");
const journey = readFileSync(resolve("lib/setup-hub/bring-your-business-journey.ts"), "utf8");

describe("BYB import wizard category-specific copy", () => {
  it("drives Importing / template labels from ENTITY_META per category", () => {
    assert.match(wizard, /importingLabel:\s*"leads"/);
    assert.match(wizard, /importingLabel:\s*"clients and their events"/);
    assert.match(wizard, /importingLabel:\s*"vendors"/);
    assert.match(wizard, /templateLabel:\s*"leads"/);
    assert.match(wizard, /templateLabel:\s*"clients and their events"/);
    assert.match(wizard, /templateLabel:\s*"vendors"/);
    assert.match(wizard, /ENTITY_META\[entity\]\.importingLabel/);
    assert.match(wizard, /ENTITY_META\[entity\]\.templateLabel/);
    const uploadStart = wizard.indexOf("function StepUpload");
    const mapStart = wizard.indexOf("function StepMapFields");
    assert.ok(uploadStart >= 0, "StepUpload source section must exist");
    assert.ok(mapStart > uploadStart, "StepMapFields must follow StepUpload");
    const uploadStepSource = wizard.slice(uploadStart, mapStart);
    assert.match(uploadStepSource, /ENTITY_META\[entity\]\.importingLabel/);
    assert.match(uploadStepSource, /ENTITY_META\[entity\]\.templateLabel/);
    assert.doesNotMatch(uploadStepSource, /Importing Leads/);
  });

  it("resyncs or remounts when the guided stage entity changes", () => {
    assert.match(wizard, /Keep category copy in sync when the guided BYB stage changes/);
    assert.match(page, /key=\{`byb-import-\$\{relationshipEntity\(stage\)\}`\}/);
  });

  it("keeps standalone events distinct from clients and their events", () => {
    assert.match(migrationCenter, /event:\s*"Standalone events"/);
    assert.match(migrationCenter, /client:\s*"Clients and their events"/);
    assert.doesNotMatch(migrationCenter, /Events \(standalone\)/);
    assert.match(migrationCenter, /without importing a client relationship/);
    assert.match(journey, /Standalone events \(without importing a client relationship here\)/);
    assert.match(journey, /after the client and event exist/);
  });

  it("does not hardcode Leads wording into shared prepare/clients/vendors stage titles", () => {
    assert.match(journey, /title:\s*"Bring over your leads"/);
    assert.match(journey, /title:\s*"Bring over your clients and their events"/);
    assert.match(journey, /title:\s*"Bring over your vendors"/);
    assert.match(journey, /Continue to \$\{BYB_STAGE_NAV_LABELS\[next\]\}/);
  });
});
