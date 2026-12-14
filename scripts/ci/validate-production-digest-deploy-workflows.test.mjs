#!/usr/bin/env node
/**
 * Static validation for Production Marketing/Workspace digest-deploy separation.
 * Does not mutate AWS. Exit 0 on pass.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluatePreflight } from "./production-deploy-preflight.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

const buildMarketing = read(".github/workflows/build-production-marketing-image.yml");
const buildWorkspace = read(".github/workflows/build-production-workspace-image.yml");
const deployMarketing = read(".github/workflows/deploy-production-marketing-only.yml");
const deployWorkspace = read(".github/workflows/deploy-production-workspace-only.yml");
const buildVenue = read(".github/workflows/build-production-venue-image.yml");
const deployVenue = read(".github/workflows/deploy-production-venue-only.yml");

function assertNo(haystack, needle, label) {
  assert.equal(
    haystack.toLowerCase().includes(needle.toLowerCase()),
    false,
    `${label} must not contain ${needle}`,
  );
}

function assertYes(haystack, needle, label) {
  assert.equal(
    haystack.includes(needle),
    true,
    `${label} must contain ${needle}`,
  );
}

// --- Build does not deploy ---
for (const [name, body] of [
  ["build-marketing", buildMarketing],
  ["build-workspace", buildWorkspace],
  ["build-venue", buildVenue],
]) {
  assertNo(body, "aws ecs update-service", name);
  assertNo(body, "aws ecs register-task-definition", name);
  assertNo(body, "aws cloudformation", name);
  assertNo(body, "UpdateStack", name);
  assertNo(body, "create-change-set", name);
  assertYes(body, "NO ECS UPDATE", name);
  assertYes(body, "expected_sha", name);
}

// --- Deploy does not build; no CFN; no migrations path ---
for (const [name, body] of [
  ["deploy-marketing", deployMarketing],
  ["deploy-workspace", deployWorkspace],
  ["deploy-venue", deployVenue],
]) {
  assertNo(body, "docker build", name);
  assertNo(body, "docker push", name);
  assertNo(body, "aws cloudformation", name);
  assertNo(body, "UpdateStack", name);
  assertNo(body, "create-change-set", name);
  assertNo(body, "apply-production-migration", name);
  assertNo(body, "db push", name);
  assertYes(body, "expected_digest", name);
  assertYes(body, "rollback_digest", name);
  assertYes(body, "migrations must be 'none'", name);
  assertYes(body, "repository@digest", name);
  // Scheduler cannot be the update target
  assert.equal(
    /--service\s+htc-production-scheduler/.test(body),
    false,
    `${name} must not update scheduler service`,
  );
}

assertYes(deployMarketing, "htc-production-marketing", "deploy-marketing");
assertYes(deployWorkspace, "htc-production-workspace", "deploy-workspace");
assertYes(deployMarketing, "--service marketing", "deploy-marketing preflight");
assertYes(deployWorkspace, "--service workspace", "deploy-workspace preflight");
assertYes(deployVenue, "GOOGLE_CALENDAR_CLIENT_ID", "deploy-venue Google Calendar wiring");
assertYes(deployVenue, "GOOGLE_CALENDAR_CLIENT_SECRET", "deploy-venue Google Calendar wiring");
assertYes(
  deployVenue,
  "upserted GOOGLE_CALENDAR_CLIENT_ID/SECRET",
  "deploy-venue Google Calendar upsert",
);

// Only the intended ECS service is updated
assert.match(deployMarketing, /--service htc-production-marketing/);
assert.match(deployWorkspace, /--service htc-production-workspace/);
assert.equal(
  (deployMarketing.match(/aws ecs update-service/g) || []).length,
  1,
  "marketing deploy must have exactly one update-service",
);
assert.equal(
  (deployWorkspace.match(/aws ecs update-service/g) || []).length,
  1,
  "workspace deploy must have exactly one update-service",
);

// Untouched services include scheduler
assertYes(deployMarketing, "htc-production-scheduler", "marketing untouched snapshot");
assertYes(deployWorkspace, "htc-production-scheduler", "workspace untouched snapshot");

// --- Preflight rejection matrix (marketing + workspace) ---
const flags = {
  PRICING_LAUNCH_V1: "true",
  PRICING_FOUNDER_V1: "true",
  PRICING_WEVEN_V1: "true",
  PRICING_GROUP_V1: "true",
  REFERRAL_PROGRAM_V1: "true",
  REFERRAL_REWARD_ISSUE: "true",
  TIER_UPGRADE_APPLY_STRIPE: "true",
  TIER_UPGRADE_SEND_NOTICE: "true",
  COMMUNICATION_MODE: "real",
};

const digestA =
  "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const digestB =
  "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

for (const service of ["marketing", "workspace"]) {
  const confirm =
    service === "marketing"
      ? "DEPLOY_PRODUCTION_MARKETING_ONLY"
      : "DEPLOY_PRODUCTION_WORKSPACE_ONLY";
  const base = {
    sha: "d35df0d4fa12b20665f9339c874956b1ba00848a",
    digest: digestA,
    service,
    migrationsAuthorization: "none",
    rollbackDigest: digestB,
    rollbackDigestPresent: true,
    confirm,
    liveDigest: digestB,
    livePushedAt: "2026-11-30T15:00:00Z",
    candidatePushedAt: "2026-12-02T01:00:00Z",
    flags,
    untouchedServicesChanged: false,
  };

  assert.equal(evaluatePreflight(base).ok, true, `${service} happy path`);

  assert.equal(
    evaluatePreflight({ ...base, digest: "not-a-digest" }).ok,
    false,
    `${service} rejects bad digest`,
  );
  assert.equal(
    evaluatePreflight({ ...base, sha: "short" }).ok,
    false,
    `${service} rejects bad sha`,
  );
  assert.equal(
    evaluatePreflight({ ...base, rollbackDigestPresent: false }).ok,
    false,
    `${service} rejects missing rollback`,
  );
  assert.equal(
    evaluatePreflight({
      ...base,
      flags: { ...flags, PRICING_LAUNCH_V1: "false" },
    }).ok,
    false,
    `${service} rejects flag drift`,
  );
  assert.equal(
    evaluatePreflight({ ...base, confirm: "DEPLOY_PRODUCTION" }).ok,
    false,
    `${service} rejects wrong confirm`,
  );
  assert.equal(
    evaluatePreflight({ ...base, migrationsAuthorization: "something" }).ok,
    true,
    `${service} allows named migrationsAuthorization string at preflight layer`,
  );
  // Workflow itself still requires migrations=none; preflight only requires non-empty.
  assert.match(
    service === "marketing" ? deployMarketing : deployWorkspace,
    /migrations must be 'none'/,
  );
}

console.log("validate-production-digest-deploy-workflows.test.mjs: all assertions passed");
