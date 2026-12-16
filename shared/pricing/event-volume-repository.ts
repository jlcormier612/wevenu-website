/**
 * Data-access for event-volume evaluation.
 * Separated from the pure evaluator so Phase 3 can schedule upgrades without
 * re-embedding SQL in counting logic.
 */

import { createCrmAdminClient, crmSupabaseConfigured } from "../relationships/pg-client";
import {
  evaluateEventVolume,
  type EventVolumeEvaluation,
  type EventVolumeInputEvent,
} from "./event-volume";

export type EventVolumeRow = {
  id: string;
  status: string;
  event_date: string;
  booked_at: string | null;
  /**
   * Bring-Your-Business / white-glove imported clients must not drive SaaS
   * plan-growth volume (Oehme: 52 imported 2026 celebrations ≠ live HTC bookings).
   */
  is_historical_import?: boolean | null;
  clients?: { is_historical_import?: boolean | null } | Array<{ is_historical_import?: boolean | null }> | null;
};

function rowIsHistoricalImport(row: EventVolumeRow): boolean {
  if (row.is_historical_import === true) return true;
  const clients = row.clients;
  if (Array.isArray(clients)) return clients.some((c) => c?.is_historical_import === true);
  return clients?.is_historical_import === true;
}

/** Map DB event rows into volume inputs — historical imports are dropped. */
export function mapEventRowsToVolumeInputs(
  rows: EventVolumeRow[],
): EventVolumeInputEvent[] {
  return rows
    .filter((row) => !rowIsHistoricalImport(row))
    .map((row) => ({
      id: row.id,
      status: row.status,
      eventDate: row.event_date,
      bookedAt: row.booked_at,
    }));
}

/**
 * Load events for a venue and evaluate peak booked volume.
 * Returns null when Supabase is not configured (local unit tests use the pure evaluator).
 */
export async function evaluateVenueEventVolume(input: {
  venueId: string;
  asOfDate?: string;
}): Promise<EventVolumeEvaluation | null> {
  if (!crmSupabaseConfigured()) return null;

  const admin = createCrmAdminClient();
  // Practice Run and internal verification Events must never drive SaaS volume.
  // practice_run_id is added by 20270128120000_practice_runs.sql.
  const { data, error } = await admin
    .from("events")
    .select(
      "id, status, event_date, booked_at, practice_run_id, exclude_from_business_reporting, clients(is_historical_import)",
    )
    .eq("venue_id", input.venueId)
    .is("practice_run_id", null)
    .eq("exclude_from_business_reporting", false);

  if (error) {
    throw new Error(`event-volume load failed: ${error.message}`);
  }

  const events = mapEventRowsToVolumeInputs((data ?? []) as EventVolumeRow[]);
  return evaluateEventVolume({ events, asOfDate: input.asOfDate });
}
