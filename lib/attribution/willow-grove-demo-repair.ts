/**
 * Sandbox-only Willow Grove demo-data attribution repair.
 *
 * The reporting-12mo-v1 seed remapped operational leads.source on 23 synthetic
 * booked records, but the acquisition freeze left acquisition_source and the
 * first_booked snapshot at `other`. This module plans that one-time repair.
 * It never runs against Production and never authorizes a broader copy of
 * leads.source into frozen attribution.
 */

export const WILLOW_GROVE_VENUE_ID = "31f38b79-eb99-4ebc-81bc-af85767b42aa";
export const WILLOW_GROVE_SEED_TAG = "reporting-12mo-v1";
export const WILLOW_GROVE_SNAPSHOT_KIND = "backfill_existing_booked";
export const SANDBOX_PROJECT_REF = "wvpsldwwjqdannqasrdf";
export const PRODUCTION_PROJECT_REF = "eovxuojwmqqufactxtqq";

export const AUTHORIZED_WILLOW_GROVE_DEMO_REPAIRS: readonly {
  leadId: string;
  intendedSource: string;
}[] = [
  { leadId: "e719f69d-4eb9-442f-8cdd-6c39d18c7c96", intendedSource: "wedding_wire" },
  { leadId: "15f61526-45a8-4874-9ba3-f5ed6468f27e", intendedSource: "phone" },
  { leadId: "30009445-b2f9-4e47-9798-5acc6b773fc0", intendedSource: "referral" },
  { leadId: "561bc47c-8744-42fe-ad76-5e2475b02b0a", intendedSource: "website" },
  { leadId: "a60da0dc-929c-4ca2-8718-c78be167e43c", intendedSource: "website" },
  { leadId: "727950bf-ea0c-4567-b106-ed1b26434f0f", intendedSource: "the_knot" },
  { leadId: "796c22d7-082c-442a-946f-6ca5ffb07890", intendedSource: "website" },
  { leadId: "eff85643-2f6c-4f4b-aac8-58738578919d", intendedSource: "wedding_wire" },
  { leadId: "7c8fe86f-c974-407d-9ecb-c679c5b38ed5", intendedSource: "instagram" },
  { leadId: "817b62e3-fec2-42a8-a416-f3a051cf3635", intendedSource: "the_knot" },
  { leadId: "db2fafdc-c6b5-4117-be1c-671b82726a1b", intendedSource: "google" },
  { leadId: "ca1f9d51-1e52-48c2-951b-3dc753a4277b", intendedSource: "the_knot" },
  { leadId: "54db1c0c-4332-4a4b-b5b3-eca9067ecffe", intendedSource: "email" },
  { leadId: "673244a7-6419-4f81-bbb1-f961085cb742", intendedSource: "instagram" },
  { leadId: "e0ab9e13-f81a-48fe-b6dc-2f1a6ac1e8a9", intendedSource: "google" },
  { leadId: "481f19a3-6459-4410-b5c5-15991b7124a4", intendedSource: "google" },
  { leadId: "84f3741b-f41b-4ccd-9312-1bf4d1011361", intendedSource: "instagram" },
  { leadId: "1e75f685-9f6c-4b44-8f43-0f80fb5ec5f6", intendedSource: "phone" },
  { leadId: "bb4d9037-56ac-4930-9d5b-8f1eb7e5f2e7", intendedSource: "wedding_wire" },
  { leadId: "00ea6593-2a83-4790-ab15-c4ea682b68fd", intendedSource: "referral" },
  { leadId: "680f2b7d-5a8d-4a33-9a05-e6e85164cdf7", intendedSource: "email" },
  { leadId: "5f47b0b9-217b-4ec1-a8e2-37d874c65220", intendedSource: "referral" },
  { leadId: "d877550d-24d7-45ec-9817-677991fa9e09", intendedSource: "email" },
] as const;

export const AUTHORIZED_WILLOW_GROVE_DEMO_LEAD_IDS = AUTHORIZED_WILLOW_GROVE_DEMO_REPAIRS.map(
  (row) => row.leadId,
);

const INTENDED_BY_ID = new Map(
  AUTHORIZED_WILLOW_GROVE_DEMO_REPAIRS.map((row) => [row.leadId, row.intendedSource]),
);

export type RepairCandidate = {
  leadId: string;
  venueId: string;
  source: string | null;
  acquisitionSource: string | null;
  snapshotAcquisitionSource: string | null;
  snapshotSeed: string | null;
  snapshotKind: string | null;
};

export type RepairUpdate = {
  leadId: string;
  from: string | null;
  to: string;
};

export function assertSandboxOnlyRepairTarget(
  supabaseUrl: string,
): { ok: true } | { ok: false; error: string } {
  const url = supabaseUrl.toLowerCase();
  if (url.includes(PRODUCTION_PROJECT_REF)) {
    return { ok: false, error: "refuses_production" };
  }
  if (!url.includes(SANDBOX_PROJECT_REF)) {
    return { ok: false, error: "not_sandbox" };
  }
  return { ok: true };
}

function alreadyRepaired(row: RepairCandidate, intended: string): boolean {
  return row.acquisitionSource === intended && row.snapshotAcquisitionSource === intended;
}

/**
 * Plans the exact 23-record repair. Stops on wrong venue, missing seed
 * metadata, unexpected values, extra IDs, or a mixed repaired/unrepaired set.
 */
export function planWillowGroveDemoAttributionRepair(
  rows: RepairCandidate[],
):
  | { ok: true; alreadyApplied: true; updates: RepairUpdate[] }
  | { ok: true; alreadyApplied: false; updates: RepairUpdate[] }
  | { ok: false; error: string } {
  if (rows.length !== AUTHORIZED_WILLOW_GROVE_DEMO_REPAIRS.length) {
    return { ok: false, error: "count_mismatch" };
  }

  const seen = new Set<string>();
  const updates: RepairUpdate[] = [];
  let repairedCount = 0;

  for (const row of rows) {
    if (seen.has(row.leadId)) return { ok: false, error: "duplicate_id" };
    seen.add(row.leadId);

    const intended = INTENDED_BY_ID.get(row.leadId);
    if (!intended) return { ok: false, error: "unauthorized_id" };
    if (row.venueId !== WILLOW_GROVE_VENUE_ID) return { ok: false, error: "wrong_venue" };
    if (row.snapshotSeed !== WILLOW_GROVE_SEED_TAG) return { ok: false, error: "missing_seed_metadata" };
    if (row.snapshotKind !== WILLOW_GROVE_SNAPSHOT_KIND) {
      return { ok: false, error: "unexpected_snapshot_kind" };
    }
    if (row.source !== intended) return { ok: false, error: "unexpected_operational_source" };

    if (alreadyRepaired(row, intended)) {
      repairedCount += 1;
      updates.push({ leadId: row.leadId, from: row.acquisitionSource, to: intended });
      continue;
    }

    if (row.acquisitionSource !== "other") return { ok: false, error: "unexpected_frozen_value" };
    if (row.snapshotAcquisitionSource !== "other") {
      return { ok: false, error: "unexpected_snapshot_value" };
    }
    updates.push({ leadId: row.leadId, from: "other", to: intended });
  }

  if (seen.size !== AUTHORIZED_WILLOW_GROVE_DEMO_REPAIRS.length) {
    return { ok: false, error: "incomplete_authorized_set" };
  }
  if (repairedCount === AUTHORIZED_WILLOW_GROVE_DEMO_REPAIRS.length) {
    return { ok: true, alreadyApplied: true, updates };
  }
  if (repairedCount > 0) return { ok: false, error: "inconsistent_partial_state" };
  return { ok: true, alreadyApplied: false, updates };
}

/** One-statement transactional SQL. Freeze triggers are disabled only inside this block. */
export function buildWillowGroveDemoRepairSql(updates: RepairUpdate[]): string {
  if (updates.length !== AUTHORIZED_WILLOW_GROVE_DEMO_REPAIRS.length) {
    throw new Error("repair sql requires the exact authorized set");
  }
  const tuples = updates
    .map((u) => `    ('${u.leadId}'::uuid, '${u.to}')`)
    .join(",\n");
  return `
DO $repair$
DECLARE
  v_leads int;
  v_snaps int;
BEGIN
  ALTER TABLE public.leads DISABLE TRIGGER leads_acquisition_source_before_update;
  ALTER TABLE public.lifecycle_booking_events DISABLE TRIGGER lifecycle_booking_acquisition_source_before_update;

  UPDATE public.leads l
  SET acquisition_source = p.intended
  FROM (VALUES
${tuples}
  ) AS p(lead_id, intended)
  WHERE l.id = p.lead_id
    AND l.venue_id = '${WILLOW_GROVE_VENUE_ID}'
    AND l.acquisition_source = 'other';
  GET DIAGNOSTICS v_leads = ROW_COUNT;
  IF v_leads <> ${updates.length} THEN
    RAISE EXCEPTION 'lead repair row count % expected ${updates.length}', v_leads;
  END IF;

  UPDATE public.lifecycle_booking_events e
  SET acquisition_source = p.intended
  FROM (VALUES
${tuples}
  ) AS p(lead_id, intended)
  WHERE e.lead_id = p.lead_id
    AND e.venue_id = '${WILLOW_GROVE_VENUE_ID}'
    AND e.event_kind = 'first_booked'
    AND e.acquisition_source = 'other';
  GET DIAGNOSTICS v_snaps = ROW_COUNT;
  IF v_snaps <> ${updates.length} THEN
    RAISE EXCEPTION 'snapshot repair row count % expected ${updates.length}', v_snaps;
  END IF;

  ALTER TABLE public.leads ENABLE TRIGGER leads_acquisition_source_before_update;
  ALTER TABLE public.lifecycle_booking_events ENABLE TRIGGER lifecycle_booking_acquisition_source_before_update;
END
$repair$;
`.trim();
}
