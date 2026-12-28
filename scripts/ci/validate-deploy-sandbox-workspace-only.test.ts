/**
 * Static validation for Deploy Sandbox Workspace Only workflow.
 * Ensures fail-closed gates without executing AWS.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const wfPath = join(
  process.cwd(),
  ".github/workflows/deploy-sandbox-workspace-only.yml",
);
const src = readFileSync(wfPath, "utf8");

describe("deploy-sandbox-workspace-only workflow", () => {
  it("is manual workflow_dispatch only (no push/PR triggers)", () => {
    assert.match(src, /workflow_dispatch:/);
    assert.equal(/\non:\s*\n\s*push:/.test(src), false);
    assert.equal(/\non:\s*\n\s*pull_request:/.test(src), false);
    assert.equal(src.includes("schedule:"), false);
  });

  it("requires the exact approved commit, image digest and rollback digest", () => {
    assert.match(src, /expected_sha:/);
    assert.match(src, /\^\[0-9a-f\]\{40\}\$/);
    assert.match(src, /expected_digest must match sha256/);
    assert.match(src, /rollback_digest must match sha256/);
    assert.match(src, /does not equal approved expected_sha/);
    assert.match(src, /Refusing deploy \(no rebuild\)/);
  });

  it("runs in the sandbox environment and touches only the Workspace service", () => {
    assert.match(src, /environment:\s*sandbox/);
    assert.match(src, /us-east-1/);
    assert.match(src, /htc-sandbox-workspace/);
    assert.equal(src.includes("htc-sandbox-venue-app:"), false);
    assert.equal(src.includes("Dockerfile.scheduler"), false);
    // Building is a separate workflow, and the application stack is left alone.
    assert.equal(/docker build|docker\/build-push-action/.test(src), false);
    assert.equal(/aws\s+cloudformation/i.test(src), false);
  });

  it("verifies sibling services unchanged and does not print secrets", () => {
    assert.match(src, /pre-non-workspace-tds\.json/);
    assert.match(src, /untouched_check/);
    assert.equal(/put-secret|SecretString|AWS_SECRET_ACCESS_KEY\s*:/.test(src), false);
    assert.equal(src.includes("echo \"$ROLE\""), false);
  });

  it("has no Production deploy path", () => {
    assert.equal(/environment:\s*production/.test(src), false);
    assert.equal(src.includes("htc-production"), false);
  });
});
