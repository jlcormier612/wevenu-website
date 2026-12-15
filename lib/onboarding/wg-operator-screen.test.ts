import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

const page = readFileSync(resolve("app/admin/onboarding/[venueId]/page.tsx"), "utf8");
const panel = readFileSync(resolve("components/hq/white-glove-operator-panel.tsx"), "utf8");
const actions = readFileSync(resolve("app/admin/onboarding/actions.ts"), "utf8");

describe("White Glove operator screen — dossier, not duplicate import", () => {
  it("keeps intake, materials, support, messaging, and handoff entry points", () => {
    assert.match(page, /WhiteGloveOperatorPanel/);
    assert.match(page, /SupportSection/);
    assert.match(page, /OnboardingSendUpdate/);
    assert.match(panel, /Materials received/);
    assert.match(panel, /startOperatorConfigureAction/);
    assert.match(panel, /Finish White Glove Setup/);
    assert.match(panel, /Configure in Setup Hub|Open Venue Workspace/);
    assert.match(page, /OnboardingSendUpdate/);
  });

  it("does not embed Import Wizard or Migration Center on the CRM screen", () => {
    assert.doesNotMatch(page, /ImportWizard/);
    assert.doesNotMatch(page, /MigrationCenter/);
    assert.doesNotMatch(page, /wg-import-wizard/);
    assert.doesNotMatch(page, /hq-planning-import/);
    assert.doesNotMatch(page, /hq-money-import/);
    assert.doesNotMatch(page, /getSourceProfilesAction/);
    assert.doesNotMatch(panel, /#wg-import-wizard/);
  });

  it("routes material import into the venue Bring Your Business path", () => {
    assert.match(actions, /startOperatorImportAction/);
    assert.match(actions, /setup-hub\/bring-your-business/);
    assert.match(panel, /startOperatorImportAction/);
    assert.match(panel, /Import in venue workspace|Open planning import in workspace/);
  });
});
