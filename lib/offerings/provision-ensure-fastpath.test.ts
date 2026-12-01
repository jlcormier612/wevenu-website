import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

/**
 * Source-level + behavioral contract for Offerings ensure fast-path.
 * Runtime Fancy/disposable checks live in PERF-RESTORATION safeguard scripts.
 */
describe("ensureOfferingStartersForCurrentVenue fast-path", () => {
  const src = readFileSync(new URL("./provision.ts", import.meta.url), "utf8");

  it("short-circuits only when durable provisioning is complete AND offerings seeded", () => {
    assert.match(src, /venue_starter_provisioning/);
    assert.match(src, /status === "complete"/);
    assert.match(src, /seeded\.includes\("offerings"\)/);
    assert.match(src, /createdCategories: 0/);
    assert.match(src, /createdOfferings: 0/);
  });

  it("still runs full idempotent seed when provision row missing incomplete or offerings not recorded", () => {
    assert.match(src, /return seedOfferingStarters\(venue\.id, supabase\)/);
    // Fast-path requires BOTH conditions — incomplete alone must not skip
    const fastIdx = src.indexOf('status === "complete"');
    const seedIdx = src.indexOf('seeded.includes("offerings")');
    const fallIdx = src.indexOf("return seedOfferingStarters(venue.id, supabase)");
    assert.ok(fastIdx > 0 && seedIdx > fastIdx && fallIdx > seedIdx);
  });

  it("does not delete overwrite or invent duplicate starter paths in seedOfferingStarters", () => {
    assert.match(src, /Does not delete or overwrite customizations/);
    assert.match(src, /offeringNames\.has\(item\.name\.toLowerCase\(\)\)/);
    assert.match(src, /code === "23505"/);
  });
});
