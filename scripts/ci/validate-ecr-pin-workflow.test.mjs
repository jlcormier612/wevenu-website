#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const wf = readFileSync(join(root, ".github/workflows/ecr-pin-release-images.yml"), "utf8");
const sh = readFileSync(join(root, "scripts/ci/ecr-pin-release-images.sh"), "utf8");

assert.match(wf, /AccessDenied inspecting pin repo/);
assert.match(wf, /will not create it/);
assert.match(wf, /mode:\s*\n[\s\S]*candidate/);
assert.match(wf, /Inventory existing Production active\/rollback pins/);
assert.match(wf, /Protected pin tag .* changed during candidate pin/);
assert.doesNotMatch(wf, /describe-repositories --repository-names "\$PIN" >\/dev\/null 2>&1/);

assert.match(sh, /--mode\) MODE=/);
assert.match(sh, /candidate-\$\{CANDIDATE_LABEL\}/);
assert.match(sh, /refusing to write protected pin tag/);

console.log("validate-ecr-pin-workflow.test.mjs: all assertions passed");
