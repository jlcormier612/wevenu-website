/**
 * Sandbox-only — repair frozen attribution on the exact 23 Willow Grove
 * reporting-12mo-v1 demo booked leads whose operational source was remapped
 * but whose acquisition freeze blocked the snapshot.
 *
 * Usage:
 *   npx tsx scripts/sandbox/repair-willow-grove-demo-attribution.mts --dry-run
 *   FOUNDERS_ONLY=1 npx tsx scripts/sandbox/repair-willow-grove-demo-attribution.mts --apply
 *
 * Never Production. Never a broad source→acquisition copy.
 */
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";

import {
  AUTHORIZED_WILLOW_GROVE_DEMO_LEAD_IDS,
  assertSandboxOnlyRepairTarget,
  planWillowGroveDemoAttributionRepair,
  WILLOW_GROVE_VENUE_ID,
  type RepairCandidate,
} from "@/lib/attribution/willow-grove-demo-repair";

config({ path: ".env.local", quiet: true });

function parseArgs() {
  const apply = process.argv.includes("--apply");
  return { apply, dryRun: !apply };
}

async function main() {
  const { apply, dryRun } = parseArgs();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  const target = assertSandboxOnlyRepairTarget(url);
  if (!target.ok) {
    console.error(`Refusing repair: ${target.error}`);
    process.exit(1);
  }
  if (!key) {
    console.error("Missing SUPABASE_SERVICE_ROLE_KEY");
    process.exit(1);
  }
  if (apply && process.env.FOUNDERS_ONLY !== "1") {
    console.error("Apply requires FOUNDERS_ONLY=1");
    process.exit(1);
  }

  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: leads, error: leadErr } = await sb
    .from("leads")
    .select("id, venue_id, source, acquisition_source")
    .eq("venue_id", WILLOW_GROVE_VENUE_ID)
    .in("id", [...AUTHORIZED_WILLOW_GROVE_DEMO_LEAD_IDS]);
  if (leadErr) throw leadErr;

  const { data: snaps, error: snapErr } = await sb
    .from("lifecycle_booking_events")
    .select("lead_id, acquisition_source, metadata")
    .eq("venue_id", WILLOW_GROVE_VENUE_ID)
    .eq("event_kind", "first_booked")
    .in("lead_id", [...AUTHORIZED_WILLOW_GROVE_DEMO_LEAD_IDS]);
  if (snapErr) throw snapErr;

  const snapByLead = new Map(
    (snaps ?? []).map((s) => [
      s.lead_id as string,
      s as { lead_id: string; acquisition_source: string | null; metadata: { seed?: string; kind?: string } | null },
    ]),
  );

  const rows: RepairCandidate[] = (leads ?? []).map((lead) => {
    const snap = snapByLead.get(lead.id as string);
    return {
      leadId: lead.id as string,
      venueId: lead.venue_id as string,
      source: (lead.source as string | null) ?? null,
      acquisitionSource: (lead.acquisition_source as string | null) ?? null,
      snapshotAcquisitionSource: snap?.acquisition_source ?? null,
      snapshotSeed: snap?.metadata?.seed ?? null,
      snapshotKind: snap?.metadata?.kind ?? null,
    };
  });

  const plan = planWillowGroveDemoAttributionRepair(rows);
  console.log(JSON.stringify({ dryRun, apply, plan, before: rows }, null, 2));
  if (!plan.ok) {
    console.error(`Repair stopped: ${plan.error}`);
    process.exit(1);
  }
  if (plan.alreadyApplied) {
    console.log("Already applied; freeze left intact.");
    return;
  }
  if (dryRun) {
    console.log("Dry run only — no writes.");
    return;
  }

  console.error(
    "This script cannot bypass the freeze via supabase-js. Apply the transactional SQL through the Sandbox SQL path instead.",
  );
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
