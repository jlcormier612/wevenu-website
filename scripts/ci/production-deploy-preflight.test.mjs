import assert from "node:assert/strict";
import { evaluatePreflight, normalizeDigest } from "./production-deploy-preflight.mjs";

const base = {
  sha: "989ae8e2770b62bccb1ccce542ccb5c3bb3e3328",
  digest: "sha256:d709a30bcd649e5f6782eae443213b8b3954fa4a7d158bd1264b52a82f1ac666",
  service: "venue",
  migrationsAuthorization: "none",
  rollbackDigest: "sha256:531463de0fdd0b60d57b7e0dea3ac04a5232b8e7fc263f367b842283b40f4394",
  rollbackDigestPresent: true,
  confirm: "DEPLOY_PRODUCTION_VENUE_ONLY",
  liveDigest: "sha256:531463de0fdd0b60d57b7e0dea3ac04a5232b8e7fc263f367b842283b40f4394",
  livePushedAt: "2026-11-30T15:00:00Z",
  candidatePushedAt: "2026-12-01T23:00:00Z",
  flags: {
    PRICING_LAUNCH_V1: "true",
    PRICING_FOUNDER_V1: "true",
    PRICING_WEVEN_V1: "true",
    PRICING_GROUP_V1: "true",
    REFERRAL_PROGRAM_V1: "true",
    REFERRAL_REWARD_ISSUE: "true",
    TIER_UPGRADE_APPLY_STRIPE: "true",
    TIER_UPGRADE_SEND_NOTICE: "true",
    COMMUNICATION_MODE: "real",
  },
  untouchedServicesChanged: false,
};

{
  const r = evaluatePreflight(base);
  assert.equal(r.ok, true, r.errors.join("; "));
}

{
  const r = evaluatePreflight({ ...base, sha: "abc" });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /40-char/);
}

{
  const r = evaluatePreflight({
    ...base,
    candidatePushedAt: "2026-11-01T00:00:00Z",
    livePushedAt: "2026-12-01T00:00:00Z",
    allowRollback: false,
  });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /regression/);
}

{
  const r = evaluatePreflight({
    ...base,
    candidatePushedAt: "2026-11-01T00:00:00Z",
    livePushedAt: "2026-12-01T00:00:00Z",
    allowRollback: true,
  });
  assert.equal(r.ok, true, r.errors.join("; "));
}

{
  const r = evaluatePreflight({ ...base, rollbackDigestPresent: false });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /rollback image/);
}

{
  const r = evaluatePreflight({
    ...base,
    flags: { ...base.flags, PRICING_LAUNCH_V1: "false" },
  });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /PRICING_LAUNCH_V1/);
}

{
  const r = evaluatePreflight({ ...base, confirm: "DEPLOY_PRODUCTION" });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /DEPLOY_PRODUCTION_VENUE_ONLY/);
}

{
  const r = evaluatePreflight({
    ...base,
    service: "marketing",
    confirm: "DEPLOY_PRODUCTION_MARKETING_ONLY",
  });
  assert.equal(r.ok, true, r.errors.join("; "));
}

{
  const r = evaluatePreflight({
    ...base,
    confirm: "DEPLOY_SANDBOX_VENUE_ONLY",
    expectedConfirm: "DEPLOY_SANDBOX_VENUE_ONLY",
  });
  assert.equal(r.ok, true, r.errors.join("; "));
}

{
  const r = evaluatePreflight({
    ...base,
    confirm: "DEPLOY_SANDBOX_VENUE_ONLY",
  });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /DEPLOY_PRODUCTION_VENUE_ONLY/);
}

{
  const r = evaluatePreflight({
    ...base,
    service: "workspace",
    confirm: "DEPLOY_PRODUCTION_WORKSPACE_ONLY",
  });
  assert.equal(r.ok, true, r.errors.join("; "));
}

{
  const r = evaluatePreflight({
    ...base,
    service: "workspace",
    confirm: "DEPLOY_SANDBOX_WORKSPACE_ONLY",
    expectedConfirm: "DEPLOY_SANDBOX_WORKSPACE_ONLY",
    flags: {},
  });
  assert.equal(r.ok, true, r.errors.join("; "));
}

{
  const r = evaluatePreflight({
    ...base,
    flags: {},
  });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /PRICING_LAUNCH_V1/);
}

{
  const r = evaluatePreflight({
    ...base,
    service: "marketing",
    confirm: "DEPLOY_PRODUCTION_VENUE_ONLY",
  });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /DEPLOY_PRODUCTION_MARKETING_ONLY/);
}

{
  const r = evaluatePreflight({ ...base, untouchedServicesChanged: true });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /untouched services/);
}

{
  const r = evaluatePreflight({ ...base, migrationsAuthorization: "" });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /migrationsAuthorization/);
}

assert.equal(
  normalizeDigest("D709A30BCD649E5F6782EAE443213B8B3954FA4A7D158BD1264B52A82F1AC666"),
  "sha256:d709a30bcd649e5f6782eae443213b8b3954fa4a7d158bd1264b52a82f1ac666",
);

console.log("production-deploy-preflight.test.mjs: all assertions passed");
