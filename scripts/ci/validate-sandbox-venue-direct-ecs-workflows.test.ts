/**
 * Static guards for Sandbox Venue direct-ECS build/deploy workflows.
 * Ensures the Production-shaped path: digest build + ECS register/update,
 * Venue-only scope, no CloudFormation, no Production targets, no auto-deploy.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const buildPath = join(root, ".github/workflows/build-sandbox-venue-image.yml");
const deployPath = join(root, ".github/workflows/deploy-sandbox-venue-only.yml");

const build = readFileSync(buildPath, "utf8");
const deploy = readFileSync(deployPath, "utf8");

/** Strip YAML `#` comments so narrative "No CloudFormation" text is not a false positive. */
function withoutComments(src: string): string {
  return src
    .split("\n")
    .map((line) => {
      const trimmed = line.trimStart();
      if (trimmed.startsWith("#")) return "";
      const idx = line.indexOf(" #");
      return idx >= 0 ? line.slice(0, idx) : line;
    })
    .join("\n");
}

const buildOps = withoutComments(build);
const deployOps = withoutComments(deploy);

test("build is workflow_dispatch only with explicit confirm", () => {
  assert.match(build, /name: Build Sandbox Venue Image/);
  assert.match(build, /workflow_dispatch:/);
  assert.doesNotMatch(build, /\n\s+push:/);
  assert.doesNotMatch(build, /\n\s+pull_request:/);
  assert.match(build, /BUILD_SANDBOX_VENUE_IMAGE/);
  assert.match(build, /environment: sandbox/);
});

test("build targets only Sandbox Venue ECR and does not deploy", () => {
  assert.match(buildOps, /htc-sandbox-venue-app/);
  assert.doesNotMatch(buildOps, /htc-sandbox-marketing/);
  assert.doesNotMatch(buildOps, /htc-sandbox-workspace/);
  assert.doesNotMatch(buildOps, /htc-sandbox-scheduler/);
  assert.doesNotMatch(buildOps, /htc-production-/);
  assert.doesNotMatch(buildOps, /register-task-definition/);
  assert.doesNotMatch(buildOps, /update-service/);
  assert.doesNotMatch(buildOps, /aws\s+cloudformation/i);
  assert.doesNotMatch(buildOps, /update-stack/i);
  assert.doesNotMatch(buildOps, /create-change-set/i);
});

test("deploy is workflow_dispatch only with digest+SHA gates", () => {
  assert.match(deploy, /name: Deploy Sandbox Venue Only/);
  assert.match(deploy, /workflow_dispatch:/);
  assert.doesNotMatch(deploy, /\n\s+push:/);
  assert.doesNotMatch(deploy, /\n\s+pull_request:/);
  assert.match(deploy, /DEPLOY_SANDBOX_VENUE_ONLY/);
  assert.match(deploy, /expected_digest/);
  assert.match(deploy, /expected_sha/);
  assert.match(deploy, /rollback_digest/);
  assert.match(deploy, /migrations must be 'none'/);
  assert.match(deploy, /environment: sandbox/);
});

test("deploy uses direct ECS only against htc-sandbox-venue-app", () => {
  assert.match(deployOps, /aws ecs register-task-definition/);
  assert.match(deployOps, /--service htc-sandbox-venue-app/);
  assert.match(deployOps, /--cluster htc-sandbox/);
  assert.match(deployOps, /family != "htc-sandbox-venue-app"/);
  assert.doesNotMatch(deployOps, /aws\s+cloudformation/i);
  assert.doesNotMatch(deployOps, /update-stack/i);
  assert.doesNotMatch(deployOps, /create-change-set/i);
  assert.doesNotMatch(deployOps, /execute-change-set/i);
  assert.doesNotMatch(deployOps, /htc-production-/);
  assert.doesNotMatch(deployOps, /environment: production/);
  // Sibling services may appear in snapshot/verify lists, but must never be
  // passed to update-service.
  const updateBlocks = [...deployOps.matchAll(/aws ecs update-service[\s\S]*?(?=\n\n|\n      - name:|$)/g)];
  assert.equal(updateBlocks.length, 1, "exactly one update-service invocation");
  assert.match(updateBlocks[0][0], /htc-sandbox-venue-app/);
  assert.doesNotMatch(updateBlocks[0][0], /htc-sandbox-marketing/);
  assert.doesNotMatch(updateBlocks[0][0], /htc-sandbox-workspace/);
  assert.doesNotMatch(updateBlocks[0][0], /htc-sandbox-scheduler/);
});

test("deploy captures rollback target and verifies siblings unchanged", () => {
  assert.match(deploy, /Capture Venue rollback target/);
  assert.match(deploy, /pre-non-venue-tds\.json/);
  assert.match(deploy, /untouched_check/);
  assert.match(deploy, /allow_rollback/);
  assert.match(deploy, /data-dpl-id/);
  assert.match(deploy, /\/api\/health/);
});

test("build does not auto-trigger deploy", () => {
  assert.doesNotMatch(build, /workflow_call/);
  assert.doesNotMatch(build, /deploy-sandbox-venue-only/);
  assert.doesNotMatch(build, /gh workflow run/);
});
