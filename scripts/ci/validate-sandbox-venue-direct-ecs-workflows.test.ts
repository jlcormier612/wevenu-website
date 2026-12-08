/**
 * Static guards for Sandbox Venue direct-ECS build/deploy workflows.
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

test("build is workflow_dispatch only with explicit confirm and SHA validation", () => {
  assert.match(build, /name: Build Sandbox Venue Image/);
  assert.match(build, /workflow_dispatch:/);
  assert.doesNotMatch(build, /\n\s+push:/);
  assert.doesNotMatch(build, /\n\s+pull_request:/);
  assert.match(build, /BUILD_SANDBOX_VENUE_IMAGE/);
  assert.match(build, /environment: sandbox/);
  assert.match(buildOps, /EXPECTED_SHA/);
  assert.match(buildOps, /\^\[0-9a-f\]\{40\}\$/);
});

test("build targets only Sandbox Venue ECR and does not deploy or write shared bases", () => {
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
  assert.doesNotMatch(buildOps, /docker push "\$\{REGISTRY\}\/htc-ci-bases/);
  assert.doesNotMatch(buildOps, /docker push "\$\{.*\}htc-ci-bases/);
  assert.match(buildOps, /Refusing to pull\/push public bases into the shared htc-ci-bases/);
});

test("deploy validates inputs via env and requires serving rollback digest match", () => {
  assert.match(deploy, /name: Deploy Sandbox Venue Only/);
  assert.match(deploy, /workflow_dispatch:/);
  assert.doesNotMatch(deploy, /\n\s+push:/);
  assert.match(deployOps, /CONFIRM: \$\{\{ inputs\.confirm \}\}/);
  assert.match(deployOps, /EXPECTED_DIGEST: \$\{\{ inputs\.expected_digest \}\}/);
  assert.match(deployOps, /ROLLBACK_DIGEST: \$\{\{ inputs\.rollback_digest \}\}/);
  assert.match(deployOps, /does not match actual serving digest/);
  assert.match(deployOps, /No RUNNING Venue tasks/);
  assert.match(deployOps, /\^sha256:\[0-9a-f\]\{64\}\$/);
  assert.match(deployOps, /migrations must be exactly 'none'/);
});

test("deploy uses direct ECS only against htc-sandbox-venue-app", () => {
  assert.match(deployOps, /aws ecs register-task-definition/);
  assert.match(deployOps, /--service htc-sandbox-venue-app/);
  assert.match(deployOps, /--cluster htc-sandbox/);
  assert.match(deployOps, /family != "htc-sandbox-venue-app"/);
  assert.doesNotMatch(deployOps, /aws\s+cloudformation/i);
  assert.doesNotMatch(deployOps, /update-stack/i);
  assert.doesNotMatch(deployOps, /htc-production-/);
  assert.doesNotMatch(deployOps, /environment: production/);
  const updateBlocks = [...deployOps.matchAll(/aws ecs update-service[\s\S]*?(?=\n\n|\n      - name:|$)/g)];
  assert.ok(updateBlocks.length >= 1);
  for (const block of updateBlocks) {
    assert.match(block[0], /htc-sandbox-venue-app/);
    assert.doesNotMatch(block[0], /htc-sandbox-marketing/);
    assert.doesNotMatch(block[0], /htc-sandbox-workspace/);
    assert.doesNotMatch(block[0], /htc-sandbox-scheduler/);
  }
});

test("deploy verifies TG structured health and recovers previous TD on failure", () => {
  assert.match(deployOps, /TargetHealthDescriptions/);
  assert.match(deployOps, /empty target list/);
  assert.match(deployOps, /tg_waiting/);
  assert.match(deployOps, /Timed out waiting for Venue TG/);
  assert.match(deployOps, /Restore previous Venue task definition/);
  assert.match(deployOps, /PREV_TD/);
  assert.match(deployOps, /Recovery failed/);
  assert.match(deployOps, /untouched_check/);
  assert.match(deployOps, /data-dpl-id/);
  assert.match(deployOps, /\/api\/health/);
});

test("build does not auto-trigger deploy", () => {
  assert.doesNotMatch(buildOps, /workflow_call/);
  assert.doesNotMatch(buildOps, /deploy-sandbox-venue-only/);
  assert.doesNotMatch(buildOps, /gh workflow run/);
});

test("shell steps do not interpolate inputs.* directly inside run scripts", () => {
  // Allow ${{ inputs.* }} only in YAML env:/with: keys, not raw in run bodies.
  const runBodies = [...deploy.matchAll(/\n\s+run:\s*\|\n([\s\S]*?)(?=\n\s{0,6}- name:|\n\s{0,4}[a-z]|$)/g)]
    .map((m) => m[1]);
  for (const body of runBodies) {
    assert.doesNotMatch(body, /\$\{\{\s*inputs\./);
  }
  const buildBodies = [...build.matchAll(/\n\s+run:\s*\|\n([\s\S]*?)(?=\n\s{0,6}- name:|\n\s{0,4}[a-z]|$)/g)]
    .map((m) => m[1]);
  for (const body of buildBodies) {
    assert.doesNotMatch(body, /\$\{\{\s*inputs\./);
  }
});
