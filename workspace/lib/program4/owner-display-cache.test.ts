/**
 * Saving the owner profile must show on the next CRM read in the same process.
 * The workspace snapshot is keyed by the team-profile epoch, not only the CRM epoch.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const prevStore = process.env.HTC_CRM_STORE;
const prevCrm = process.env.RELATIONSHIPS_DATA_PATH;
const prevWs = process.env.WORKSPACE_DATA_PATH;
const prevEnv = process.env.HTC_ENVIRONMENT;
const prevSeed = process.env.USE_SEED_DATA;
const dataDir = mkdtempSync(path.join(tmpdir(), "htc-owner-name-"));

before(() => {
  process.env.HTC_CRM_STORE = "file";
  delete process.env.HTC_ENVIRONMENT;
  process.env.USE_SEED_DATA = "false";
  process.env.RELATIONSHIPS_DATA_PATH = path.join(dataDir, "crm");
  process.env.WORKSPACE_DATA_PATH = path.join(dataDir, "ws");
});

after(() => {
  if (prevStore === undefined) delete process.env.HTC_CRM_STORE;
  else process.env.HTC_CRM_STORE = prevStore;
  if (prevCrm === undefined) delete process.env.RELATIONSHIPS_DATA_PATH;
  else process.env.RELATIONSHIPS_DATA_PATH = prevCrm;
  if (prevWs === undefined) delete process.env.WORKSPACE_DATA_PATH;
  else process.env.WORKSPACE_DATA_PATH = prevWs;
  if (prevEnv === undefined) delete process.env.HTC_ENVIRONMENT;
  else process.env.HTC_ENVIRONMENT = prevEnv;
  if (prevSeed === undefined) delete process.env.USE_SEED_DATA;
  else process.env.USE_SEED_DATA = prevSeed;
  rmSync(dataDir, { recursive: true, force: true });
});

describe("owner display name cache", () => {
  it("shows a saved team profile name on the next read without clearing the CRM snapshot by hand", async () => {
    const { clearLiveStoreMemoryCache } = await import("@shared/relationships/store");
    clearLiveStoreMemoryCache();
    const { ensureProgram4Data, getTeamProfileSync, upsertTeamProfile } = await import(
      "./store"
    );
    const { getTeamMember } = await import("../data/store");
    await ensureProgram4Data();
    const before = getTeamMember("tm_jen");
    assert.equal(before?.name, "Jennifer Cormier");
    assert.equal(before?.initials, "JC");
    assert.equal(before?.id, "tm_jen");
    assert.equal(before?.email, "jennifer@hellotocheers.com");

    const profile = getTeamProfileSync("tm_jen");
    assert.ok(profile);
    await upsertTeamProfile({
      ...profile,
      name: "Jennifer Cormier",
      initials: "JC",
    });
    const afterSame = getTeamMember("tm_jen");
    assert.equal(afterSame?.name, "Jennifer Cormier");

    await upsertTeamProfile({
      ...profile,
      name: "Ada Owner",
      initials: "AO",
      email: profile.email,
      role: profile.role,
    });
    const renamed = getTeamMember("tm_jen");
    assert.equal(renamed?.name, "Ada Owner");
    assert.equal(renamed?.initials, "AO");
    assert.equal(renamed?.email, "jennifer@hellotocheers.com");
    assert.equal(renamed?.id, "tm_jen");
  });
});
