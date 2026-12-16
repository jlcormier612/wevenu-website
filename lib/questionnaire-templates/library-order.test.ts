/**
 * Library list: venue-authored questionnaires before stock starters.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

describe("questionnaire template library order", () => {
  it("lists null source_master_key (venue-authored) before starters", () => {
    const src = readFileSync(resolve("lib/questionnaire-templates/service.ts"), "utf8");
    assert.match(src, /nullsFirst:\s*true/);
    assert.match(src, /order\("source_master_key"/);
    assert.match(src, /order\("name"\)/);
  });
});
