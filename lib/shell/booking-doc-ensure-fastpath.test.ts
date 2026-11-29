/**
 * Booking document warm-path: ensure* must not re-read venue-wide catalogs when
 * seed-once / Family masters are already present (measured Fancy regression).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { networkVendorIdsToSeed } from "@/lib/vendor-recommendations/network-inheritance";

const recommendationsService = readFileSync(
  resolve("lib/vendor-recommendations/service.ts"),
  "utf8",
);
const provision = readFileSync(resolve("lib/questionnaire-family/provision.ts"), "utf8");

describe("booking document ensure* warm fast-path", () => {
  it("skips Network list when event already has recommendation rows", () => {
    assert.match(
      recommendationsService,
      /if \(existing\.length > 0\)[\s\S]*return \{ ok: true as const, seeded: 0, recommendations: existing \}/,
    );
    const ensureBody = recommendationsService.slice(
      recommendationsService.indexOf("export async function ensureEventRecommendationsFromNetwork"),
      recommendationsService.indexOf("export async function getOrEnsureEventRecommendations"),
    );
    const earlyReturnAt = ensureBody.indexOf("if (existing.length > 0)");
    const networkAt = ensureBody.indexOf("listNetworkVendorsForRecommendationSeed");
    assert.ok(earlyReturnAt >= 0, "early return present");
    assert.ok(networkAt > earlyReturnAt, "Network list only after empty check");
    // Semantics unchanged: seed-once still returns [] when any rows exist.
    assert.deepEqual(
      networkVendorIdsToSeed(
        [{ vendorId: "v1", status: "active", preferenceLevel: "preferred" }],
        ["v1"],
      ),
      [],
    );
  });

  it("questionnaire Family provision uses one bulk master-key read on the warm path", () => {
    assert.match(provision, /\.in\("source_master_key"/);
    assert.match(
      provision,
      /if \(masterKeys\.every\(\(k\) => presentKeys\.has\(k\)\)\)/,
    );
    const provisionBody = provision.slice(
      provision.indexOf("export async function provisionQuestionnaireFamily"),
      provision.indexOf("export async function seedQuestionnaireFamily"),
    );
    const bulkAt = provisionBody.indexOf('.in("source_master_key"');
    const loopAt = provisionBody.indexOf("for (const master of QUESTIONNAIRE_FAMILY_MASTERS)");
    assert.ok(bulkAt >= 0 && loopAt > bulkAt, "bulk exists check before per-master loop");
  });
});
