/**
 * Static guards for Sandbox Workspace direct-ECS build/deploy workflows.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const buildPath = join(root, ".github/workflows/build-sandbox-workspace-image.yml");
const deployPath = join(root, ".github/workflows/deploy-sandbox-workspace-only.yml");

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
  assert.match(build, /name: Build Sandbox Workspace Image/);
  assert.match(build, /workflow_dispatch:/);
  assert.doesNotMatch(build, /\n\s+push:/);
  assert.doesNotMatch(build, /\n\s+pull_request:/);
  assert.match(build, /BUILD_SANDBOX_WORKSPACE_IMAGE/);
  assert.match(build, /environment: sandbox/);
  assert.match(buildOps, /EXPECTED_SHA/);
  assert.match(buildOps, /\^\[0-9a-f\]\{40\}\$/);
});

test("build targets only Sandbox Workspace ECR and does not deploy", () => {
  assert.match(buildOps, /htc-sandbox-workspace/);
  assert.match(buildOps, /workspace\/Dockerfile/);
  assert.doesNotMatch(buildOps, /htc-sandbox-marketing/);
  assert.doesNotMatch(buildOps, /htc-sandbox-venue-app/);
  assert.doesNotMatch(buildOps, /htc-sandbox-scheduler/);
  assert.doesNotMatch(buildOps, /htc-production-/);
  assert.doesNotMatch(buildOps, /register-task-definition/);
  assert.doesNotMatch(buildOps, /update-service/);
  assert.doesNotMatch(buildOps, /aws\s+cloudformation/i);
  assert.doesNotMatch(buildOps, /update-stack/i);
  assert.doesNotMatch(buildOps, /create-change-set/i);
});

test("deploy validates inputs and requires serving rollback digest match", () => {
  assert.match(deploy, /name: Deploy Sandbox Workspace Only/);
  assert.match(deploy, /workflow_dispatch:/);
  assert.doesNotMatch(deploy, /\n\s+push:/);
  assert.match(deployOps, /CONFIRM: \$\{\{ inputs\.confirm \}\}/);
  assert.match(deployOps, /EXPECTED_DIGEST: \$\{\{ inputs\.expected_digest \}\}/);
  assert.match(deployOps, /ROLLBACK_DIGEST: \$\{\{ inputs\.rollback_digest \}\}/);
  assert.match(deployOps, /does not match actual serving digest/);
  assert.match(deployOps, /No RUNNING Workspace tasks/);
  assert.match(deployOps, /\^sha256:\[0-9a-f\]\{64\}\$/);
  assert.match(deployOps, /migrations must be exactly 'none'/);
  assert.match(deployOps, /DEPLOY_SANDBOX_WORKSPACE_ONLY/);
});

test("deploy uses direct ECS only against htc-sandbox-workspace", () => {
  assert.match(deployOps, /aws ecs register-task-definition/);
  assert.match(deployOps, /--service htc-sandbox-workspace/);
  assert.match(deployOps, /--cluster htc-sandbox/);
  assert.match(deployOps, /family != "htc-sandbox-workspace"/);
  assert.doesNotMatch(deployOps, /aws\s+cloudformation/i);
  assert.doesNotMatch(deployOps, /update-stack/i);
  assert.doesNotMatch(deployOps, /create-change-set/i);
  assert.doesNotMatch(deployOps, /htc-production-/);
  assert.doesNotMatch(deployOps, /environment: production/);
  assert.match(deployOps, /htc-sandbox-venue-app/);
  assert.match(deployOps, /htc-sandbox-marketing/);
  assert.match(deployOps, /htc-sandbox-scheduler/);
});
