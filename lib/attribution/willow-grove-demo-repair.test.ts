import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  AUTHORIZED_WILLOW_GROVE_DEMO_REPAIRS,
  PRODUCTION_PROJECT_REF,
  SANDBOX_PROJECT_REF,
  WILLOW_GROVE_SEED_TAG,
  WILLOW_GROVE_SNAPSHOT_KIND,
  WILLOW_GROVE_VENUE_ID,
  assertSandboxOnlyRepairTarget,
  buildWillowGroveDemoRepairSql,
  planWillowGroveDemoAttributionRepair,
  type RepairCandidate,
} from "@/lib/attribution/willow-grove-demo-repair";

function candidate(
  overrides: Partial<RepairCandidate> & Pick<RepairCandidate, "leadId" | "source">,
): RepairCandidate {
  return {
    venueId: WILLOW_GROVE_VENUE_ID,
    acquisitionSource: "other",
    snapshotAcquisitionSource: "other",
    snapshotSeed: WILLOW_GROVE_SEED_TAG,
    snapshotKind: WILLOW_GROVE_SNAPSHOT_KIND,
    ...overrides,
  };
}

function allAuthorized(): RepairCandidate[] {
  return AUTHORIZED_WILLOW_GROVE_DEMO_REPAIRS.map((row) =>
    candidate({ leadId: row.leadId, source: row.intendedSource }),
  );
}

describe("Willow Grove demo attribution repair guards", () => {
  it("refuses Production and non-sandbox URLs", () => {
    assert.equal(
      assertSandboxOnlyRepairTarget(`https://${PRODUCTION_PROJECT_REF}.supabase.co`).ok,
      false,
    );
    assert.equal(assertSandboxOnlyRepairTarget("https://example.supabase.co").ok, false);
    assert.equal(
      assertSandboxOnlyRepairTarget(`https://${SANDBOX_PROJECT_REF}.supabase.co`).ok,
      true,
    );
  });

  it("plans the exact 23 authorized records", () => {
    const plan = planWillowGroveDemoAttributionRepair(allAuthorized());
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.alreadyApplied, false);
    assert.equal(plan.updates.length, 23);
    assert.equal(plan.updates[0]?.from, "other");
    assert.equal(
      plan.updates.find((u) => u.leadId === "30009445-b2f9-4e47-9798-5acc6b773fc0")?.to,
      "referral",
    );
  });

  it("stops on wrong venue, missing seed metadata, or unexpected values", () => {
    const rows = allAuthorized();
    rows[0] = { ...rows[0]!, venueId: "a415ac52-cd74-42a6-8df7-7a8f6e71d080" };
    assert.equal(planWillowGroveDemoAttributionRepair(rows).ok, false);

    const missingSeed = allAuthorized();
    missingSeed[1] = { ...missingSeed[1]!, snapshotSeed: null };
    assert.equal(planWillowGroveDemoAttributionRepair(missingSeed).ok, false);

    const unexpected = allAuthorized();
    unexpected[2] = { ...unexpected[2]!, source: "facebook" };
    assert.equal(planWillowGroveDemoAttributionRepair(unexpected).ok, false);
  });

  it("stops when an unauthorized id is present or the set is incomplete", () => {
    const extra = allAuthorized();
    extra[0] = { ...extra[0]!, leadId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" };
    assert.equal(planWillowGroveDemoAttributionRepair(extra).ok, false);
    assert.equal(planWillowGroveDemoAttributionRepair(allAuthorized().slice(0, 22)).ok, false);
  });

  it("is idempotent when every authorized row is already repaired", () => {
    const rows = AUTHORIZED_WILLOW_GROVE_DEMO_REPAIRS.map((row) =>
      candidate({
        leadId: row.leadId,
        source: row.intendedSource,
        acquisitionSource: row.intendedSource,
        snapshotAcquisitionSource: row.intendedSource,
      }),
    );
    const plan = planWillowGroveDemoAttributionRepair(rows);
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    assert.equal(plan.alreadyApplied, true);
  });

  it("builds transactional SQL only for the authorized Willow Grove ids", () => {
    const plan = planWillowGroveDemoAttributionRepair(allAuthorized());
    assert.equal(plan.ok, true);
    if (!plan.ok) return;
    const sql = buildWillowGroveDemoRepairSql(plan.updates);
    assert.match(sql, /DISABLE TRIGGER leads_acquisition_source_before_update/);
    assert.match(sql, /ENABLE TRIGGER leads_acquisition_source_before_update/);
    assert.doesNotMatch(sql, new RegExp(PRODUCTION_PROJECT_REF));
    for (const row of AUTHORIZED_WILLOW_GROVE_DEMO_REPAIRS) {
      assert.match(sql, new RegExp(row.leadId));
    }
    assert.doesNotMatch(sql, /a415ac52-cd74-42a6-8df7-7a8f6e71d080/);
  });

  it("stops on a mixed repaired and unrepaired set", () => {
    const rows = allAuthorized();
    const first = AUTHORIZED_WILLOW_GROVE_DEMO_REPAIRS[0]!;
    rows[0] = {
      ...rows[0]!,
      acquisitionSource: first.intendedSource,
      snapshotAcquisitionSource: first.intendedSource,
    };
    const plan = planWillowGroveDemoAttributionRepair(rows);
    assert.equal(plan.ok, false);
    if (plan.ok) return;
    assert.equal(plan.error, "inconsistent_partial_state");
  });
});
