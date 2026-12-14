/**
 * Google Calendar Wave A — venue-facing service (connect, calendar pick, repair).
 */
import { createClient } from "@/integrations/supabase/server";
import { createAdminClient } from "@/integrations/supabase/admin";
import { isSupabaseConfigured } from "@/lib/env";
import {
  exchangeGoogleAuthorizationCode,
  listWritableCalendars,
  revokeGoogleToken,
} from "@/lib/google-calendar/client";
import { isGoogleCalendarConfigured } from "@/lib/google-calendar/config";
import { processGoogleCalendarSyncQueue } from "@/lib/google-calendar/processor";
import { enqueueGoogleCalendarReconcile } from "@/lib/google-calendar/queue";
import { wipeVenueGoogleCalendarEvents } from "@/lib/google-calendar/reconcile";
import * as repo from "@/lib/google-calendar/repository";
import type {
  GoogleCalendarActionResult,
  GoogleCalendarConnection,
  GoogleCalendarListEntry,
  GoogleCalendarSyncLogEntry,
} from "@/lib/google-calendar/types";
import { getCurrentVenue } from "@/lib/venue/service";

export async function getGoogleCalendarConnection(): Promise<GoogleCalendarConnection | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  return repo.getConnection(await createClient(), venue.id);
}

export async function getRecentGoogleCalendarSyncLog(): Promise<GoogleCalendarSyncLogEntry[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getRecentSyncLog(await createClient(), venue.id);
}

export async function getGoogleCalendarPendingJobCount(): Promise<number> {
  if (!isSupabaseConfigured) return 0;
  const venue = await getCurrentVenue();
  if (!venue) return 0;
  return repo.countPendingJobs(await createClient(), venue.id);
}

export async function connectGoogleCalendar(input: {
  code: string;
}): Promise<GoogleCalendarActionResult> {
  if (!isGoogleCalendarConfigured()) {
    return { ok: false, message: "Google Calendar is not configured." };
  }
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue in session." };

  const exchanged = await exchangeGoogleAuthorizationCode(input.code);
  if (!exchanged.ok) return { ok: false, message: exchanged.message };
  if (!exchanged.refreshToken) {
    return {
      ok: false,
      message:
        "Google did not return a refresh token. Disconnect the Hello to Cheers app from your Google Account permissions, then connect again.",
    };
  }

  const admin = createAdminClient();
  await repo.upsertConnection(admin, venue.id, {
    accessToken: exchanged.accessToken,
    accessTokenExpiresAt: new Date(Date.now() + exchanged.expiresIn * 1000).toISOString(),
    refreshToken: exchanged.refreshToken,
    googleAccountEmail: exchanged.email,
  });
  return { ok: true };
}

export async function listGoogleCalendarsForPicker(): Promise<
  { ok: true; calendars: GoogleCalendarListEntry[] } | { ok: false; message: string }
> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue in session." };
  const admin = createAdminClient();
  const conn = await repo.getConnectionWithTokens(admin, venue.id);
  if (!conn || conn.status === "disconnected") {
    return { ok: false, message: "Connect Google Calendar first." };
  }
  // Prefer a fresh token without requiring calendar selection yet.
  let accessToken = conn.accessToken;
  const expiresAt = Date.parse(conn.accessTokenExpiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt - Date.now() < 60_000) {
    const { refreshGoogleAccessToken } = await import("@/lib/google-calendar/client");
    const refreshed = await refreshGoogleAccessToken(conn.refreshToken);
    if (!refreshed.ok) return { ok: false, message: refreshed.message };
    await repo.updateTokens(admin, venue.id, {
      accessToken: refreshed.accessToken,
      accessTokenExpiresAt: new Date(Date.now() + refreshed.expiresIn * 1000).toISOString(),
      refreshToken: refreshed.refreshToken ?? undefined,
    });
    accessToken = refreshed.accessToken;
  }
  return listWritableCalendars(accessToken);
}

export async function selectGoogleCalendar(input: {
  calendarId: string;
}): Promise<GoogleCalendarActionResult> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue in session." };
  const listed = await listGoogleCalendarsForPicker();
  if (!listed.ok) return listed;
  const chosen = listed.calendars.find((c) => c.id === input.calendarId);
  if (!chosen) {
    return {
      ok: false,
      message: "That calendar is not available. Pick a shared venue calendar you can edit.",
    };
  }
  const admin = createAdminClient();
  await repo.selectCalendar(admin, venue.id, {
    calendarId: chosen.id,
    calendarName: chosen.summary,
    timeZone: chosen.timeZone,
  });
  // Kick a reconcile so future occupancy pushes have a clean mapping baseline.
  await enqueueGoogleCalendarReconcile(venue.id);
  return { ok: true };
}

export async function disconnectGoogleCalendar(opts?: {
  removeGoogleEvents?: boolean;
}): Promise<GoogleCalendarActionResult> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue in session." };
  const admin = createAdminClient();
  const conn = await repo.getConnectionWithTokens(admin, venue.id);
  if (opts?.removeGoogleEvents !== false) {
    try {
      await wipeVenueGoogleCalendarEvents(admin, venue.id);
    } catch (err) {
      console.error("[google-calendar] wipe on disconnect failed", err);
    }
  } else {
    await repo.deleteAllMappings(admin, venue.id);
  }
  if (conn?.refreshToken) {
    await revokeGoogleToken(conn.refreshToken);
  } else if (conn?.accessToken) {
    await revokeGoogleToken(conn.accessToken);
  }
  await repo.disconnectConnection(admin, venue.id);
  return { ok: true };
}

export async function repairGoogleCalendarSync(): Promise<GoogleCalendarActionResult> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue in session." };
  const conn = await getGoogleCalendarConnection();
  if (!conn?.syncReady) {
    return {
      ok: false,
      message: "Connect Google and choose a calendar before repairing sync.",
    };
  }
  await enqueueGoogleCalendarReconcile(venue.id);
  // Drain reconcile + backfilled upserts (venues can have many existing bookings).
  for (let round = 0; round < 40; round += 1) {
    const batch = await processGoogleCalendarSyncQueue();
    if (batch.processed === 0) break;
  }
  return { ok: true };
}
