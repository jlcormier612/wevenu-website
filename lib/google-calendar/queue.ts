/**
 * Fire-and-forget enqueue for Google Calendar Wave A.
 * Never throws into the caller's booking/hold/block path.
 */
import { createAdminClient } from "@/integrations/supabase/admin";
import { isGoogleCalendarConfigured } from "@/lib/google-calendar/config";
import * as repo from "@/lib/google-calendar/repository";
import type {
  GoogleCalendarSourceType,
  GoogleCalendarSyncOperation,
} from "@/lib/google-calendar/types";

export async function enqueueGoogleCalendarSync(
  venueId: string,
  sourceType: GoogleCalendarSourceType,
  sourceId: string,
  operation: GoogleCalendarSyncOperation = "upsert",
): Promise<void> {
  if (!isGoogleCalendarConfigured()) return;
  if (!venueId.trim() || !sourceId.trim()) return;
  try {
    const admin = createAdminClient();
    const conn = await repo.getConnection(admin, venueId);
    if (!conn?.syncReady) return;
    await repo.enqueueSync(admin, {
      venueId,
      sourceType,
      sourceId,
      operation,
    });
  } catch (err) {
    console.error(`[google-calendar] enqueue failed for ${sourceType}:${sourceId}`, err);
  }
}

export async function enqueueGoogleCalendarReconcile(venueId: string): Promise<void> {
  if (!isGoogleCalendarConfigured()) return;
  try {
    const admin = createAdminClient();
    const conn = await repo.getConnection(admin, venueId);
    if (!conn?.syncReady) return;
    await repo.enqueueSync(admin, {
      venueId,
      sourceType: "venue",
      sourceId: venueId,
      operation: "reconcile",
    });
  } catch (err) {
    console.error(`[google-calendar] reconcile enqueue failed for venue ${venueId}`, err);
  }
}
