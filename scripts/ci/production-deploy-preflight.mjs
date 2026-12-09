#!/usr/bin/env node
/**
 * Production deploy preflight — pure logic + optional live AWS checks.
 *
 * Usage (unit / dry):
 *   node scripts/ci/production-deploy-preflight.mjs --fixture path/to.json
 *
 * Usage (live, read-only):
 *   node scripts/ci/production-deploy-preflight.mjs --live \
 *     --sha <full> --digest sha256:... --service venue \
 *     --migrations none --rollback-digest sha256:...
 *
 * Exit 0 = allowed. Exit 2 = rejected.
 */
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const ALLOWED_SERVICES = new Set(["venue", "marketing", "workspace", "scheduler"]);
const SERVICE_META = {
  venue: {
    ecr: "htc-production-venue-app",
    ecs: "htc-production-venue-app",
    cluster: "htc-production",
  },
  marketing: {
    ecr: "htc-production-marketing",
    ecs: "htc-production-marketing",
    cluster: "htc-production",
  },
  workspace: {
    ecr: "htc-production-workspace",
    ecs: "htc-production-workspace",
    cluster: "htc-production",
  },
  scheduler: {
    ecr: "htc-production-scheduler",
    ecs: "htc-production-scheduler",
    cluster: "htc-production",
  },
};

const REQUIRED_FLAGS = [
  "PRICING_LAUNCH_V1",
  "PRICING_FOUNDER_V1",
  "PRICING_WEVEN_V1",
  "PRICING_GROUP_V1",
  "REFERRAL_PROGRAM_V1",
  "REFERRAL_REWARD_ISSUE",
  "TIER_UPGRADE_APPLY_STRIPE",
  "TIER_UPGRADE_SEND_NOTICE",
];

export function normalizeDigest(d) {
  if (!d) return "";
  const s = String(d).trim().toLowerCase();
  return s.startsWith("sha256:") ? s : `sha256:${s}`;
}

export function evaluatePreflight(input) {
  const errors = [];
  const warnings = [];

  const sha = String(input.sha || "").trim();
  if (!/^[0-9a-f]{40}$/i.test(sha)) {
    errors.push("candidate SHA must be a full 40-char commit SHA");
  }

  const digest = normalizeDigest(input.digest);
  if (!/^sha256:[0-9a-f]{64}$/.test(digest)) {
    errors.push("candidate image digest must be sha256:<64 hex>");
  }

  const service = String(input.service || "").trim();
  if (!ALLOWED_SERVICES.has(service)) {
    errors.push(`service must be one of ${[...ALLOWED_SERVICES].join(",")}`);
  }

  const migrations = String(input.migrationsAuthorization || "").trim();
  if (!migrations) {
    errors.push("migrationsAuthorization required (use 'none' or a named list)");
  }

  const rollbackDigest = normalizeDigest(input.rollbackDigest);
  if (!/^sha256:[0-9a-f]{64}$/.test(rollbackDigest)) {
    errors.push("rollbackDigest must be sha256:<64 hex> and present in ECR");
  }

  if (input.rollbackDigestPresent === false) {
    errors.push("rollback image digest not found in ECR");
  }

  const liveDigest = normalizeDigest(input.liveDigest || "");
  if (liveDigest && digest && liveDigest === digest && !input.allowRedeploySameDigest) {
    warnings.push("candidate digest equals live digest (no-op deploy)");
  }

  const allowRollback = Boolean(input.allowRollback);
  if (liveDigest && input.livePushedAt && input.candidatePushedAt) {
    const liveTs = Date.parse(input.livePushedAt);
    const candTs = Date.parse(input.candidatePushedAt);
    if (Number.isFinite(liveTs) && Number.isFinite(candTs) && candTs < liveTs && !allowRollback) {
      errors.push(
        "candidate image is older than live image — unexpected regression rejected (set allowRollback=true for authorized rollback)",
      );
    }
  }

  if (input.untouchedServicesChanged === true) {
    errors.push("untouched services changed vs pre-deploy baseline");
  }

  // Venue and marketing own the commercial flags. Workspace and scheduler
  // task definitions do not carry them; requiring them blocks those deploys.
  const requiresCommercialFlags = service === "venue" || service === "marketing";
  if (requiresCommercialFlags) {
    if (input.flags) {
      for (const key of REQUIRED_FLAGS) {
        const v = String(input.flags[key] ?? "").toLowerCase();
        if (v !== "true") errors.push(`live flag ${key} must be true (got ${input.flags[key]})`);
      }
      const mode = String(input.flags.COMMUNICATION_MODE ?? "");
      if (mode !== "real") errors.push(`COMMUNICATION_MODE must be real (got ${mode})`);
    } else if (input.requireFlags !== false) {
      errors.push("live feature-flag snapshot required");
    }
  }

  if (input.confirm) {
    const expected =
      input.expectedConfirm ||
      {
        venue: "DEPLOY_PRODUCTION_VENUE_ONLY",
        marketing: "DEPLOY_PRODUCTION_MARKETING_ONLY",
        workspace: "DEPLOY_PRODUCTION_WORKSPACE_ONLY",
        scheduler: "DEPLOY_PRODUCTION_SCHEDULER_ONLY",
      }[service];
    if (expected && input.confirm !== expected) {
      errors.push(`confirm must equal ${expected}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    normalized: { sha, digest, service, rollbackDigest, migrations },
  };
}

function awsJson(args) {
  const r = spawnSync("aws", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout || "aws failed");
  return JSON.parse(r.stdout);
}

function readLiveSnapshot(service) {
  const meta = SERVICE_META[service];
  const svc = awsJson([
    "ecs",
    "describe-services",
    "--cluster",
    meta.cluster,
    "--services",
    meta.ecs,
    "--query",
    "services[0].taskDefinition",
    "--output",
    "text",
  ]);
  const tdArn = String(svc).trim();
  const td = awsJson([
    "ecs",
    "describe-task-definition",
    "--task-definition",
    tdArn,
    "--query",
    "taskDefinition",
    "--output",
    "json",
  ]);
  const container = td.containerDefinitions?.[0] || {};
  const image = container.image || "";
  const env = Object.fromEntries((container.environment || []).map((e) => [e.name, e.value]));
  let liveDigest = "";
  const tag = image.includes(":") ? image.split(":").pop() : "";
  if (tag) {
    try {
      const dig = awsJson([
        "ecr",
        "describe-images",
        "--repository-name",
        meta.ecr,
        "--image-ids",
        `imageTag=${tag}`,
        "--query",
        "imageDetails[0].[imageDigest,imagePushedAt]",
        "--output",
        "json",
      ]);
      liveDigest = dig?.[0] || "";
      return { liveDigest, livePushedAt: dig?.[1], liveImage: image, liveTd: tdArn, flags: env };
    } catch {
      return { liveDigest: "", liveImage: image, liveTd: tdArn, flags: env };
    }
  }
  return { liveDigest: "", liveImage: image, liveTd: tdArn, flags: env };
}

function digestExists(repo, digest) {
  try {
    const out = awsJson([
      "ecr",
      "describe-images",
      "--repository-name",
      repo,
      "--image-ids",
      `imageDigest=${digest}`,
      "--query",
      "imageDetails[0].imageDigest",
      "--output",
      "text",
    ]);
    return normalizeDigest(out) === normalizeDigest(digest);
  } catch {
    return false;
  }
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--fixture") out.fixture = argv[++i];
    else if (a === "--live") out.live = true;
    else if (a === "--sha") out.sha = argv[++i];
    else if (a === "--digest") out.digest = argv[++i];
    else if (a === "--service") out.service = argv[++i];
    else if (a === "--migrations") out.migrationsAuthorization = argv[++i];
    else if (a === "--rollback-digest") out.rollbackDigest = argv[++i];
    else if (a === "--confirm") out.confirm = argv[++i];
    else if (a === "--allow-rollback") out.allowRollback = true;
  }
  return out;
}

function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  let input;
  if (args.fixture) {
    input = JSON.parse(readFileSync(args.fixture, "utf8"));
  } else if (args.live) {
    const service = args.service;
    const meta = SERVICE_META[service];
    if (!meta) {
      console.error(JSON.stringify({ ok: false, errors: ["invalid service"] }, null, 2));
      process.exit(2);
    }
    const live = readLiveSnapshot(service);
    const rollbackOk = digestExists(meta.ecr, normalizeDigest(args.rollbackDigest));
    let candidatePushedAt;
    try {
      candidatePushedAt = awsJson([
        "ecr",
        "describe-images",
        "--repository-name",
        meta.ecr,
        "--image-ids",
        `imageDigest=${normalizeDigest(args.digest)}`,
        "--query",
        "imageDetails[0].imagePushedAt",
        "--output",
        "text",
      ]);
    } catch {
      candidatePushedAt = undefined;
    }
    input = {
      sha: args.sha,
      digest: args.digest,
      service,
      migrationsAuthorization: args.migrationsAuthorization,
      rollbackDigest: args.rollbackDigest,
      rollbackDigestPresent: rollbackOk,
      allowRollback: Boolean(args.allowRollback),
      confirm: args.confirm,
      liveDigest: live.liveDigest,
      livePushedAt: live.livePushedAt,
      candidatePushedAt,
      flags: live.flags,
      requireFlags: true,
      untouchedServicesChanged: false,
    };
  } else {
    console.error("Provide --fixture <file> or --live with required flags");
    process.exit(2);
  }

  const result = evaluatePreflight(input);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 2);
}

const isDirect =
  process.argv[1] &&
  (process.argv[1].endsWith("/production-deploy-preflight.mjs") ||
    process.argv[1].endsWith("\\production-deploy-preflight.mjs"));
if (isDirect) {
  main();
}
