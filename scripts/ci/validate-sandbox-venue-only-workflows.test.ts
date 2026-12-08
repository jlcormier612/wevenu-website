/**
 * Static validation for Sandbox Venue-only build/deploy separation.
 * Ensures fail-closed gates without executing AWS.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const root = process.cwd();
const build = readFileSync(
  join(root, ".github/workflows/build-sandbox-venue-image.yml"),
  "utf8",
);
const deploy = readFileSync(
  join(root, ".github/workflows/deploy-sandbox-venue-only.yml"),
  "utf8",
);

describe("build-sandbox-venue-image workflow", () => {
  it("is manual workflow_dispatch only", () => {
    assert.match(build, /workflow_dispatch:/);
    assert.equal(/\non:\s*\n\s*push:/.test(build), false);
    assert.equal(/\non:\s*\n\s*pull_request:/.test(build), false);
    assert.equal(build.includes("schedule:"), false);
  });

  it("requires confirmation, ref, and exact expected_sha", () => {
    assert.match(build, /BUILD_SANDBOX_VENUE_IMAGE/);
    assert.match(build, /expected_sha/);
    assert.match(build, /\[0-9a-f\]\{40\}/);
    assert.match(build, /ref: \$\{\{ inputs\.ref \}\}/);
  });

  it("builds only Sandbox venue-app and does not deploy", () => {
    assert.match(build, /htc-sandbox-venue-app/);
    assert.match(build, /NO ECS \/ CFN UPDATE/);
    assert.match(build, /environment:\s*sandbox/);
    assert.equal(build.includes("aws ecs update-service"), false);
    assert.equal(build.includes("aws ecs register-task-definition"), false);
    assert.equal(build.includes("aws cloudformation create-change-set"), false);
    assert.equal(build.includes("aws cloudformation execute-change-set"), false);
    assert.equal(build.includes("htc-production-venue-app"), false);
    assert.match(build, /grep -qi 'htc-production'/); // refuse Production ECR names
    assert.equal(/environment:\s*production/.test(build), false);
  });

  it("pins application source SHA separately from workflow tip", () => {
    assert.match(build, /Checked-out SHA/);
    assert.match(build, /merge-base --is-ancestor/);
    assert.match(build, /NEXT_DEPLOYMENT_ID/);
    assert.match(build, /app\.sandbox\.hellotocheers\.com/);
  });
});

describe("deploy-sandbox-venue-only workflow", () => {
  it("is manual workflow_dispatch only", () => {
    assert.match(deploy, /workflow_dispatch:/);
    assert.equal(/\non:\s*\n\s*push:/.test(deploy), false);
    assert.equal(/\non:\s*\n\s*pull_request:/.test(deploy), false);
  });

  it("requires digest deploy confirmation and migrations none", () => {
    assert.match(deploy, /DEPLOY_SANDBOX_VENUE_ONLY/);
    assert.match(deploy, /expected_digest/);
    assert.match(deploy, /rollback_digest/);
    assert.match(deploy, /migrations must be 'none'/);
    assert.match(deploy, /repository@digest/);
  });

  it("never builds or pushes images", () => {
    assert.equal(deploy.includes("docker build"), false);
    assert.equal(deploy.includes("docker push"), false);
  });

  it("targets only Sandbox venue via VenueAppImage CFN update", () => {
    assert.match(deploy, /environment:\s*sandbox/);
    assert.match(deploy, /ParameterKey=VenueAppImage,ParameterValue=/);
    assert.match(deploy, /ParameterKey=MarketingImage,UsePreviousValue=true/);
    assert.match(deploy, /ParameterKey=WorkspaceImage,UsePreviousValue=true/);
    assert.match(deploy, /ParameterKey=SchedulerImage,UsePreviousValue=true/);
    assert.match(deploy, /get-template --stack-name/);
    assert.match(deploy, /template-stage Processed/);
    assert.match(deploy, /non-venue resources/);
    assert.match(deploy, /htc-sandbox-venue-app/);
    assert.equal(deploy.includes("htc-production"), false);
    assert.equal(/environment:\s*production/.test(deploy), false);
  });

  it("does not invoke full Deploy Sandbox or sibling rebuilds", () => {
    assert.equal(deploy.includes("Dockerfile.scheduler"), false);
    assert.equal(deploy.includes("marketing/Dockerfile"), false);
    assert.equal(deploy.includes("workspace/Dockerfile"), false);
    assert.equal(deploy.includes("deploy-sandbox.yml"), false);
  });

  it("guards siblings and verifies health markers", () => {
    assert.match(deploy, /pre-sibling-services\.json/);
    assert.match(deploy, /untouched_check/);
    assert.match(deploy, /\/api\/health/);
    assert.match(deploy, /dpl=\$\{SHA\}|dpl=\$\{/);
    assert.match(deploy, /app\.sandbox\.hellotocheers\.com/);
  });

  it("records live rollback baseline rather than hardcoding historic digests", () => {
    assert.match(deploy, /pre_venue_td/);
    assert.match(deploy, /pre_venue_digest/);
    assert.match(deploy, /LIVE_VENUE/);
    assert.equal(deploy.includes("sha256:08fd792943b8419593f458c5a382becd3a54ec9e1187a2fcec8070b48809812b"), false);
    assert.equal(deploy.includes("htc-sandbox-venue-app:1330"), false);
  });
});
