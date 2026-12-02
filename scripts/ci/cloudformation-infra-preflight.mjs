#!/usr/bin/env node
/**
 * CloudFormation infrastructure preflight (planning / CI dry-run only).
 * Does not create or execute change sets.
 */
import { readFileSync } from "node:fs";

export function evaluateCfnPreflight(input) {
  const errors = [];
  const warnings = [];

  if (input.confirm !== "INFRA_PRODUCTION_CHANGE_SET") {
    errors.push("confirm must equal INFRA_PRODUCTION_CHANGE_SET");
  }
  if (!input.liveInventoryAttached) {
    errors.push("live ECS image digest + env/flag inventory must be attached");
  }
  if (!Array.isArray(input.proposedParameters) || input.proposedParameters.length === 0) {
    errors.push("proposedParameters must list every parameter that will be set or UsePreviousValue");
  }

  for (const p of input.proposedParameters || []) {
    if (/Image$/i.test(p.key) || /Image/i.test(p.key)) {
      const live = (input.liveImages || {})[p.key];
      if (p.usePreviousValue && live && p.previousValue && p.previousValue !== live) {
        errors.push(
          `stale image parameter ${p.key}: UsePreviousValue would keep ${p.previousValue} but live ECS is ${live}`,
        );
      }
      if (p.value && live && p.value !== live && !input.allowImageMove) {
        errors.push(
          `image parameter ${p.key} would move away from live digest/URI without allowImageMove`,
        );
      }
    }
  }

  for (const change of input.changeSetResources || []) {
    const t = String(change.type || "");
    const action = String(change.action || "");
    if (t.startsWith("AWS::ElasticLoadBalancingV2::") && /Replace|Remove/i.test(action)) {
      errors.push(`ALB change rejected: ${t} ${action}`);
    }
  }

  if (input.unauthorizedFlagChanges?.length) {
    errors.push(`unauthorized flag/env changes: ${input.unauthorizedFlagChanges.join(",")}`);
  }

  return { ok: errors.length === 0, errors, warnings };
}

const isDirect =
  process.argv[1] &&
  (process.argv[1].endsWith("/cloudformation-infra-preflight.mjs") ||
    process.argv[1].endsWith("\\cloudformation-infra-preflight.mjs"));
if (isDirect) {
  const input = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const result = evaluateCfnPreflight(input);
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 2);
}
