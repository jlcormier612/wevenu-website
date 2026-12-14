/**
 * Reconcile: delete Google orphans whose HTC source no longer syncs,
 * and re-queue missing upserts for live HTC occupancy mappings gaps.
 *
 * This is the primary fix for "hold released in HTC but still busy in Google".
 */
import {
  deleteGoogleEvent,
  getValidAccessToken,
} from "@/lib/google-calendar/client";
import * as repo from "@/lib/google-calendar/repository";
import { loadOccupancySnapshot } from "@/lib/google-calendar/source-loader";
import type { GoogleCalendarSourceType } from "@/lib/google-calendar/types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClient = any;

export async function reconcileVenueGoogleCalendar(
  client: DbClient,
  venueId: string,
): Promise<{ removed: number; requeued: number }> {
  const token = await getValidAccessToken(client, venueId);
  if (!token.ok) {
    throw new Error(token.message);
  }

  const mappings = await repo.listMappings(client, venueId);
  let removed = 0;
  let requeued = 0;

  for (const mapping of mappings) {
    const sourceType = mapping.source_type as GoogleCalendarSourceType;
    const snap = await loadOccupancySnapshot(client, venueId, sourceType, mapping.source_id);
    if (!snap || !snap.shouldSync) {
      const del = await deleteGoogleEvent(
        token.accessToken,
        mapping.google_calendar_id,
        mapping.google_event_id,
      );
      if (!del.ok) {
        throw new Error(del.message);
      }
      await repo.deleteMapping(client, venueId, sourceType, mapping.source_id);
      removed += 1;
      continue;
    }
    // Still valid — ensure calendar id matches selected target; if moved, re-upsert.
    if (mapping.google_calendar_id !== token.calendarId) {
      await deleteGoogleEvent(
        token.accessToken,
        mapping.google_calendar_id,
        mapping.google_event_id,
      );
      await repo.deleteMapping(client, venueId, sourceType, mapping.source_id);
      await repo.enqueueSync(client, {
        venueId,
        sourceType,
        sourceId: mapping.source_id,
        operation: "upsert",
      });
      requeued += 1;
    }
  }

  await repo.markReconciled(client, venueId);
  await repo.markSynced(client, venueId);
  return { removed, requeued };
}

/**
 * Best-effort wipe of known HTC-created Google events on disconnect.
 */
export async function wipeVenueGoogleCalendarEvents(
  client: DbClient,
  venueId: string,
): Promise<void> {
  const conn = await repo.getConnectionWithTokens(client, venueId);
  if (!conn?.accessToken || !conn.selectedCalendarId) {
    await repo.deleteAllMappings(client, venueId);
    return;
  }
  const token = await getValidAccessToken(client, venueId);
  const mappings = await repo.listMappings(client, venueId);
  if (token.ok) {
    for (const mapping of mappings) {
      await deleteGoogleEvent(
        token.accessToken,
        mapping.google_calendar_id,
        mapping.google_event_id,
      );
    }
  }
  await repo.deleteAllMappings(client, venueId);
}
