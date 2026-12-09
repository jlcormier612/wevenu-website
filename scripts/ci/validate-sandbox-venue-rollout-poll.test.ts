/**
 * Proves the Sandbox Venue rollout poll embedded in
 * deploy-sandbox-venue-only.yml. The Python under test is extracted from
 * that workflow so the cases exercise the gate that actually runs.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const deployPath = join(root, ".github/workflows/deploy-sandbox-venue-only.yml");
const productionPath = join(root, ".github/workflows/deploy-production-venue-only.yml");
const deploy = readFileSync(deployPath, "utf8");
const production = readFileSync(productionPath, "utf8");

const TD = "arn:aws:ecs:us-east-1:405254329873:task-definition/htc-sandbox-venue-app:1333";
const DIGEST = "sha256:9f8d3f789bee90442514ea6d4c8840c17980dfbf31cf5a66eb06a8919276cace";
const IMAGE = `405254329873.dkr.ecr.us-east-1.amazonaws.com/htc-sandbox-venue-app@${DIGEST}`;
const DEPLOYMENT = "ecs-svc/6335737351945231501";

function extractPollSource(workflow: string): string {
  const marker = workflow.indexOf("# BEGIN venue_rollout_poll");
  const end = workflow.indexOf("# END venue_rollout_poll");
  assert.ok(marker >= 0 && end > marker, "workflow is missing the venue rollout poll block");
  const start = workflow.lastIndexOf("\n", marker) + 1;
  const lines = workflow.slice(start, end).split("\n");
  const indent = Math.min(...lines.filter((line) => line.trim()).map((line) => line.match(/^ */)?.[0].length ?? 0));
  return lines.map((line) => line.slice(indent)).join("\n");
}

const pollSource = extractPollSource(deploy);

type Sample = {
  service: Record<string, unknown>;
  task_images: string[];
  running_digests: string[];
};

function deployment(overrides: Record<string, unknown> = {}) {
  return {
    id: DEPLOYMENT,
    status: "PRIMARY",
    taskDefinition: TD,
    desiredCount: 1,
    pendingCount: 0,
    runningCount: 1,
    failedTasks: 0,
    rolloutState: "IN_PROGRESS",
    rolloutStateReason: "ECS deployment ecs-svc/6335737351945231501 in progress.",
    ...overrides,
  };
}

function steadySample(overrides: {
  service?: Record<string, unknown>;
  deployment?: Record<string, unknown>;
  task_images?: string[];
  running_digests?: string[];
} = {}): Sample {
  const primary = deployment(overrides.deployment);
  return {
    service: {
      status: "ACTIVE",
      desiredCount: 1,
      runningCount: 1,
      pendingCount: 0,
      taskDefinition: TD,
      deployments: [primary],
      ...overrides.service,
    },
    task_images: overrides.task_images ?? [IMAGE],
    running_digests: overrides.running_digests ?? [DIGEST],
  };
}

type PollResult = {
  action: "ok" | "fail";
  message?: string;
  samples: number;
  elapsed: number;
  logs: string[];
};

function runPoll(samples: Sample[], deadlineSeconds = 360): PollResult {
  const script = `${pollSource}
import json, sys
payload = json.loads(sys.stdin.read())
samples = payload["samples"]
state = {"i": 0}
clock = {"t": 0.0}
logs = []
def fetch():
    i = state["i"]
    state["i"] += 1
    if i >= len(samples):
        raise SystemExit("fetch exhausted before the gate decided")
    return samples[i]
def monotonic():
    return clock["t"]
def sleep(seconds):
    clock["t"] += seconds
try:
    poll_venue_rollout(
        fetch,
        sleep=sleep,
        monotonic=monotonic,
        expected_td=${JSON.stringify(TD)},
        expected_digest=${JSON.stringify(DIGEST)},
        deadline_seconds=payload["deadline_seconds"],
        interval_seconds=15,
        log=logs.append,
    )
    result = {"action": "ok", "samples": state["i"], "elapsed": clock["t"], "logs": logs}
except SystemExit as exc:
    message = exc.code if isinstance(exc.code, str) else str(exc.code)
    result = {"action": "fail", "message": message, "samples": state["i"], "elapsed": clock["t"], "logs": logs}
json.dump(result, sys.stdout)
`;
  const child = spawnSync("python3", ["-c", script], {
    input: JSON.stringify({ samples, deadline_seconds: deadlineSeconds }),
    encoding: "utf8",
  });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  return JSON.parse(child.stdout) as PollResult;
}

function assertPollLog(line: string, rollout: string) {
  assert.match(line, /^rollout_poll ts=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z /);
  assert.match(line, new RegExp(`deployment=${DEPLOYMENT}`));
  assert.match(line, new RegExp(`task_definition=${TD.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(line, new RegExp(`rollout=${rollout} `));
  assert.match(line, /reason=".*"/);
  assert.match(line, /desired=1 /);
  assert.match(line, /running=1 /);
  assert.match(line, /pending=0 /);
  assert.match(line, /failed_tasks=0$/);
}

test("workflow keeps the rollout poll inside the stable step and leaves later gates in place", () => {
  const stable = deploy.indexOf("id: stable");
  const poll = deploy.indexOf("poll_venue_rollout(");
  const health = deploy.indexOf("/api/health");
  const marker = deploy.indexOf("data-dpl-id");
  const targets = deploy.indexOf("TargetHealthDescriptions");
  const restore = deploy.indexOf("Restore previous Venue task definition on verification failure");
  assert.ok(stable >= 0 && poll > stable, "poll must stay in the stable step");
  assert.ok(poll < health && health < marker && marker < targets && targets < restore);
  assert.match(deploy, /POLL_DEADLINE_SECONDS = 360/);
  assert.match(deploy, /if: failure\(\) && steps\.roll\.outcome == 'success'/);
  assert.match(deploy, /aws ecs wait services-stable/);
  assert.doesNotMatch(deploy, /continue-on-error/);
  assert.doesNotMatch(
    deploy,
    /ok = desired == running and pending == 0 and primary and primary\.get\("rolloutState"\) == "COMPLETED"/,
  );
  assert.doesNotMatch(production, /poll_venue_rollout|POLL_DEADLINE_SECONDS/);
  assert.match(production, /aws ecs wait services-stable/);
});

test("IN_PROGRESS followed by COMPLETED succeeds and logs every poll", () => {
  const completed = steadySample({
    deployment: {
      rolloutState: "COMPLETED",
      rolloutStateReason: "ECS deployment ecs-svc/6335737351945231501 completed.",
    },
  });
  const result = runPoll([steadySample(), completed]);
  assert.equal(result.action, "ok");
  assert.equal(result.samples, 2);
  assert.equal(result.elapsed, 15);
  assertPollLog(result.logs[0], "IN_PROGRESS");
  assertPollLog(result.logs[1], "COMPLETED");
  assert.match(result.logs[2], /rollout_poll_ok/);
});

test("immediate FAILED fails without waiting", () => {
  const result = runPoll([
    steadySample({
      deployment: { rolloutState: "FAILED", rolloutStateReason: "circuit breaker" },
    }),
  ]);
  assert.equal(result.action, "fail");
  assert.equal(result.samples, 1);
  assert.equal(result.elapsed, 0);
  assert.match(result.message ?? "", /rollout FAILED/);
});

test("nonzero failed tasks fail even when the rollout later says COMPLETED", () => {
  const result = runPoll([
    steadySample({
      deployment: {
        failedTasks: 2,
        rolloutState: "COMPLETED",
        rolloutStateReason: "ECS deployment completed.",
      },
    }),
  ]);
  assert.equal(result.action, "fail");
  assert.equal(result.elapsed, 0);
  assert.match(result.message ?? "", /failedTasks=2/);
});

test("unhealthy service counts fail immediately", () => {
  const result = runPoll([
    steadySample({
      service: { desiredCount: 1, runningCount: 0, pendingCount: 1 },
      deployment: { desiredCount: 1, runningCount: 0, pendingCount: 1 },
    }),
  ]);
  assert.equal(result.action, "fail");
  assert.equal(result.elapsed, 0);
  assert.match(result.message ?? "", /counts left steady state/);
});

test("unexpected task definition or image digest fails immediately", () => {
  const otherTd = TD.replace(":1333", ":1332");
  const wrongTd = runPoll([
    steadySample({
      service: { taskDefinition: otherTd },
      deployment: { taskDefinition: otherTd },
    }),
  ]);
  assert.equal(wrongTd.action, "fail");
  assert.match(wrongTd.message ?? "", /does not match candidate/);

  const otherDigest = DIGEST.replace(/cace$/, "dead");
  const wrongImage = runPoll([
    steadySample({
      task_images: [IMAGE.replace(DIGEST, otherDigest)],
      running_digests: [otherDigest],
    }),
  ]);
  assert.equal(wrongImage.action, "fail");
  assert.match(wrongImage.message ?? "", /not digest-pinned/);

  const wrongRunning = runPoll([
    steadySample({ running_digests: [otherDigest] }),
  ]);
  assert.equal(wrongRunning.action, "fail");
  assert.equal(wrongRunning.elapsed, 0);
  assert.match(wrongRunning.message ?? "", /image digest/);
});

test("a replaced primary deployment or other unexpected deployment state fails immediately", () => {
  const first = steadySample();
  const replaced = steadySample({ deployment: { id: "ecs-svc/999" } });
  const changed = runPoll([first, replaced]);
  assert.equal(changed.action, "fail");
  assert.equal(changed.samples, 2);
  assert.match(changed.message ?? "", /Primary deployment changed/);

  const extra = steadySample();
  (extra.service.deployments as unknown[]).push(deployment({ id: "ecs-svc/drain", status: "DRAINING" }));
  const two = runPoll([extra]);
  assert.equal(two.action, "fail");
  assert.match(two.message ?? "", /unexpected deployment state/);
});

test("IN_PROGRESS through the deadline fails and names the restore path", () => {
  const samples = Array.from({ length: 30 }, () => steadySample());
  const result = runPoll(samples, 360);
  assert.equal(result.action, "fail");
  assert.equal(result.elapsed, 360);
  assert.equal(result.samples, 25);
  assert.match(result.message ?? "", /still IN_PROGRESS after 360s/);
  assert.match(result.message ?? "", /existing restore step/);
  assert.equal(result.logs.filter((line) => line.startsWith("rollout_poll ts=")).length, 25);
});
