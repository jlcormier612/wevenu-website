/**
 * Google Calendar Wave A queue processor — upsert/delete/reconcile with retries.
 */
import { createAdminClient } from "@/integrations/supabase/admin";
import { computeNextAttemptAt, MAX_ATTEMPTS } from "@/lib/google-calendar/backoff";
import {
  createGoogleEvent,
  deleteGoogleEvent,
  getValidAccessToken,
  updateGoogleEvent,
} from "@/lib/google-calendar/client";
import { isGoogleCalendarConfigured } from "@/lib/google-calendar/config";
import { buildBusyEventPayload, hashBusyPayload } from "@/lib/google-calendar/payload";
import * as repo from "@/lib/google-calendar/repository";
import { reconcileVenueGoogleCalendar } from "@/lib/google-calendar/reconcile";
import { loadOccupancySnapshot } from "@/lib/google-calendar/source-loader";
import type { GoogleCalendarSourceType } from "@/lib/google-calendar/types";

export type ProcessResult = {
  processed: number;
  succeeded: number;
  failedRetrying: number;
  deadLettered: number;
  skipped: number;
};

export async function processGoogleCalendarSyncQueue(): Promise<ProcessResult> {
  const result: ProcessResult = {
    processed: 0,
    succeeded: 0,
    failedRetrying: 0,
    deadLettered: 0,
    skipped: 0,
  };
  if (!isGoogleCalendarConfigured()) return result;

  const admin = createAdminClient();
  const jobs = await repo.claimDueJobs(admin, 25);
  for (const job of jobs) {
    result.processed += 1;
    try {
      if (job.operation === "reconcile") {
        await reconcileVenueGoogleCalendar(admin, job.venue_id);
        await repo.markQueueSucceeded(admin, job.id);
        await repo.appendSyncLog(admin, {
          venueId: job.venue_id,
          queueId: job.id,
          sourceType: job.source_type,
          sourceId: job.source_id,
          operation: job.operation,
          outcome: "succeeded",
          attemptNumber: job.attempt_count,
          message: "Reconcile completed",
        });
        result.succeeded += 1;
        continue;
      }

      const sourceType = job.source_type as GoogleCalendarSourceType;
      if (sourceType !== "event" && sourceType !== "date_hold" && sourceType !== "calendar_block" && sourceType !== "tour") {
        await repo.markQueueSucceeded(admin, job.id);
        result.skipped += 1;
        continue;
      }

      const token = await getValidAccessToken(admin, job.venue_id);
      if (!token.ok) {
        await failJob(admin, job, token.message, result);
        continue;
      }

      if (job.operation === "delete") {
        await runDelete(admin, job, token.accessToken, token.calendarId, result);
        continue;
      }

      // upsert
      const snap = await loadOccupancySnapshot(admin, job.venue_id, sourceType, job.source_id);
      if (!snap || !snap.shouldSync) {
        await runDelete(admin, job, token.accessToken, token.calendarId, result);
        continue;
      }

      const payload = buildBusyEventPayload(snap);
      const payloadHash = hashBusyPayload(payload);
      const existing = await repo.getMapping(admin, job.venue_id, sourceType, job.source_id);

      if (existing && existing.payload_hash === payloadHash && existing.google_calendar_id === token.calendarId) {
        await repo.markQueueSucceeded(admin, job.id);
        await repo.markSynced(admin, job.venue_id);
        result.succeeded += 1;
        continue;
      }

      let eventId = existing?.google_event_id ?? null;
      if (eventId && existing?.google_calendar_id === token.calendarId) {
        const updated = await updateGoogleEvent(token.accessToken, token.calendarId, eventId, payload);
        if (!updated.ok) {
          if (updated.status === 404 || updated.status === 410) {
            eventId = null;
          } else {
            await failJob(admin, job, updated.message, result);
            continue;
          }
        }
      }

      if (!eventId) {
        const created = await createGoogleEvent(token.accessToken, token.calendarId, payload);
        if (!created.ok) {
          await failJob(admin, job, created.message, result);
          continue;
        }
        eventId = created.eventId;
      }

      await repo.upsertMapping(admin, {
        venueId: job.venue_id,
        sourceType,
        sourceId: job.source_id,
        googleCalendarId: token.calendarId,
        googleEventId: eventId,
        payloadHash,
      });
      await repo.markQueueSucceeded(admin, job.id);
      await repo.markSynced(admin, job.venue_id);
      await repo.appendSyncLog(admin, {
        venueId: job.venue_id,
        queueId: job.id,
        sourceType,
        sourceId: job.source_id,
        operation: "upsert",
        outcome: "succeeded",
        attemptNumber: job.attempt_count,
        googleEventId: eventId,
      });
      result.succeeded += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown Google Calendar sync error";
      await failJob(admin, job, message, result);
    }
  }
  return result;
}

async function runDelete(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  job: repo.QueueRow,
  accessToken: string,
  calendarId: string,
  result: ProcessResult,
): Promise<void> {
  const sourceType = job.source_type as GoogleCalendarSourceType;
  const mapping = await repo.getMapping(admin, job.venue_id, sourceType, job.source_id);
  if (mapping) {
    const del = await deleteGoogleEvent(
      accessToken,
      mapping.google_calendar_id || calendarId,
      mapping.google_event_id,
    );
    if (!del.ok) {
      await failJob(admin, job, del.message, result);
      return;
    }
    await repo.deleteMapping(admin, job.venue_id, sourceType, job.source_id);
  }
  await repo.markQueueSucceeded(admin, job.id);
  await repo.markSynced(admin, job.venue_id);
  await repo.appendSyncLog(admin, {
    venueId: job.venue_id,
    queueId: job.id,
    sourceType: job.source_type,
    sourceId: job.source_id,
    operation: "delete",
    outcome: "succeeded",
    attemptNumber: job.attempt_count,
    googleEventId: mapping?.google_event_id ?? null,
  });
  result.succeeded += 1;
}

async function failJob(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  job: repo.QueueRow,
  message: string,
  result: ProcessResult,
): Promise<void> {
  const status = await repo.markQueueRetry(admin, job.id, {
    attemptCount: job.attempt_count,
    maxAttempts: job.max_attempts || MAX_ATTEMPTS,
    error: message,
    nextAttemptAt: computeNextAttemptAt(job.attempt_count),
  });
  await repo.appendSyncLog(admin, {
    venueId: job.venue_id,
    queueId: job.id,
    sourceType: job.source_type,
    sourceId: job.source_id,
    operation: job.operation,
    outcome: status === "dead_letter" ? "dead_lettered" : "failed",
    attemptNumber: job.attempt_count,
    message,
  });
  if (status === "dead_letter") result.deadLettered += 1;
  else result.failedRetrying += 1;
}
