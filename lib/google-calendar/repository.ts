import type {
  GoogleCalendarConnection,
  GoogleCalendarConnectionStatus,
  GoogleCalendarQueueSourceType,
  GoogleCalendarSourceType,
  GoogleCalendarSyncLogEntry,
  GoogleCalendarSyncOperation,
  GoogleCalendarTitleMode,
} from "@/lib/google-calendar/types";
import {
  openGoogleCalendarToken,
  sealGoogleCalendarToken,
} from "@/lib/google-calendar/token-crypto";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClient = any;

type ConnectionRow = {
  venue_id: string;
  status: GoogleCalendarConnectionStatus;
  selected_calendar_id: string | null;
  selected_calendar_name: string | null;
  selected_calendar_timezone: string | null;
  title_mode: GoogleCalendarTitleMode;
  google_account_email: string | null;
  last_synced_at: string | null;
  last_reconcile_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  connected_at: string;
  disconnected_at: string | null;
  access_token: string;
  access_token_expires_at: string;
  refresh_token: string;
};

export type ConnectionWithTokens = GoogleCalendarConnection & {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
};

export type SyncMappingRow = {
  id: string;
  venue_id: string;
  source_type: GoogleCalendarSourceType;
  source_id: string;
  google_calendar_id: string;
  google_event_id: string;
  payload_hash: string;
};

export type QueueRow = {
  id: string;
  venue_id: string;
  source_type: GoogleCalendarQueueSourceType;
  source_id: string;
  operation: GoogleCalendarSyncOperation;
  status: string;
  attempt_count: number;
  max_attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  payload_hash: string;
};

function mapConnection(row: ConnectionRow): GoogleCalendarConnection {
  const hasCalendar = Boolean(row.selected_calendar_id?.trim());
  const live =
    row.status === "connected" || row.status === "connected_pending_calendar";
  return {
    venueId: row.venue_id,
    status: row.status,
    selectedCalendarId: row.selected_calendar_id,
    selectedCalendarName: row.selected_calendar_name,
    selectedCalendarTimezone: row.selected_calendar_timezone,
    titleMode: row.title_mode,
    googleAccountEmail: row.google_account_email,
    lastSyncedAt: row.last_synced_at,
    lastReconcileAt: row.last_reconcile_at,
    lastError: row.last_error,
    lastErrorAt: row.last_error_at,
    connectedAt: row.connected_at,
    disconnectedAt: row.disconnected_at,
    syncReady: live && hasCalendar && row.status === "connected",
  };
}

function mapConnectionWithTokens(row: ConnectionRow): ConnectionWithTokens {
  return {
    ...mapConnection(row),
    accessToken: openGoogleCalendarToken(row.access_token),
    accessTokenExpiresAt: row.access_token_expires_at,
    refreshToken: openGoogleCalendarToken(row.refresh_token),
  };
}

export async function getConnection(
  client: DbClient,
  venueId: string,
): Promise<GoogleCalendarConnection | null> {
  const { data } = await client
    .from("google_calendar_connections")
    .select(
      "venue_id,status,selected_calendar_id,selected_calendar_name,selected_calendar_timezone,title_mode,google_account_email,last_synced_at,last_reconcile_at,last_error,last_error_at,connected_at,disconnected_at,access_token,access_token_expires_at,refresh_token",
    )
    .eq("venue_id", venueId)
    .maybeSingle();
  if (!data) return null;
  return mapConnection(data as ConnectionRow);
}

export async function getConnectionWithTokens(
  client: DbClient,
  venueId: string,
): Promise<ConnectionWithTokens | null> {
  const { data } = await client
    .from("google_calendar_connections")
    .select("*")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (!data) return null;
  return mapConnectionWithTokens(data as ConnectionRow);
}

export async function upsertConnection(
  client: DbClient,
  venueId: string,
  input: {
    accessToken: string;
    accessTokenExpiresAt: string;
    refreshToken: string;
    googleAccountEmail?: string | null;
  },
): Promise<void> {
  const existing = await getConnection(client, venueId);
  const keepCalendar =
    existing?.selectedCalendarId &&
    existing.status !== "disconnected"
      ? {
          selected_calendar_id: existing.selectedCalendarId,
          selected_calendar_name: existing.selectedCalendarName,
          selected_calendar_timezone: existing.selectedCalendarTimezone,
          status: "connected" as const,
        }
      : {
          selected_calendar_id: null,
          selected_calendar_name: null,
          selected_calendar_timezone: null,
          status: "connected_pending_calendar" as const,
        };

  const { error } = await client.from("google_calendar_connections").upsert(
    {
      venue_id: venueId,
      access_token: sealGoogleCalendarToken(input.accessToken),
      access_token_expires_at: input.accessTokenExpiresAt,
      refresh_token: sealGoogleCalendarToken(input.refreshToken),
      google_account_email: input.googleAccountEmail ?? existing?.googleAccountEmail ?? null,
      title_mode: "short",
      disconnected_at: null,
      last_error: null,
      last_error_at: null,
      connected_at: existing?.connectedAt ?? new Date().toISOString(),
      ...keepCalendar,
    },
    { onConflict: "venue_id" },
  );
  if (error) throw error;
}

export async function updateTokens(
  client: DbClient,
  venueId: string,
  input: {
    accessToken: string;
    accessTokenExpiresAt: string;
    refreshToken?: string;
  },
): Promise<void> {
  const patch: Record<string, unknown> = {
    access_token: sealGoogleCalendarToken(input.accessToken),
    access_token_expires_at: input.accessTokenExpiresAt,
  };
  if (input.refreshToken?.trim()) {
    patch.refresh_token = sealGoogleCalendarToken(input.refreshToken);
  }
  const { error } = await client
    .from("google_calendar_connections")
    .update(patch)
    .eq("venue_id", venueId);
  if (error) throw error;
}

export async function selectCalendar(
  client: DbClient,
  venueId: string,
  input: { calendarId: string; calendarName: string; timeZone: string | null },
): Promise<void> {
  const { error } = await client
    .from("google_calendar_connections")
    .update({
      selected_calendar_id: input.calendarId,
      selected_calendar_name: input.calendarName,
      selected_calendar_timezone: input.timeZone,
      status: "connected",
      last_error: null,
      last_error_at: null,
    })
    .eq("venue_id", venueId);
  if (error) throw error;
}

export async function disconnectConnection(client: DbClient, venueId: string): Promise<void> {
  const clearedAt = new Date(0).toISOString();
  const { error } = await client
    .from("google_calendar_connections")
    .update({
      status: "disconnected",
      disconnected_at: new Date().toISOString(),
      access_token: "",
      refresh_token: "",
      access_token_expires_at: clearedAt,
      selected_calendar_id: null,
      selected_calendar_name: null,
      selected_calendar_timezone: null,
      last_error: null,
      last_error_at: null,
    })
    .eq("venue_id", venueId);
  if (error) throw error;
}

export async function setConnectionError(
  client: DbClient,
  venueId: string,
  message: string,
): Promise<void> {
  const { error } = await client
    .from("google_calendar_connections")
    .update({
      status: "error",
      last_error: message,
      last_error_at: new Date().toISOString(),
    })
    .eq("venue_id", venueId);
  if (error) throw error;
}

export async function markSynced(client: DbClient, venueId: string): Promise<void> {
  const { error } = await client
    .from("google_calendar_connections")
    .update({
      last_synced_at: new Date().toISOString(),
      last_error: null,
      last_error_at: null,
    })
    .eq("venue_id", venueId);
  if (error) throw error;
}

export async function markReconciled(client: DbClient, venueId: string): Promise<void> {
  const { error } = await client
    .from("google_calendar_connections")
    .update({ last_reconcile_at: new Date().toISOString() })
    .eq("venue_id", venueId);
  if (error) throw error;
}

export async function enqueueSync(
  client: DbClient,
  input: {
    venueId: string;
    sourceType: GoogleCalendarQueueSourceType;
    sourceId: string;
    operation: GoogleCalendarSyncOperation;
    payloadHash?: string;
  },
): Promise<void> {
  const { error } = await client.from("google_calendar_sync_queue").upsert(
    {
      venue_id: input.venueId,
      source_type: input.sourceType,
      source_id: input.sourceId,
      operation: input.operation,
      status: "pending",
      attempt_count: 0,
      next_attempt_at: new Date().toISOString(),
      last_error: null,
      last_error_at: null,
      payload_hash: input.payloadHash ?? "",
    },
    {
      onConflict: "venue_id,source_type,source_id,operation",
      ignoreDuplicates: false,
    },
  );
  // Partial unique index — PostgREST upsert onConflict may not match.
  // Fall back to insert-or-update manually when upsert fails.
  if (error) {
    const { data: existing } = await client
      .from("google_calendar_sync_queue")
      .select("id")
      .eq("venue_id", input.venueId)
      .eq("source_type", input.sourceType)
      .eq("source_id", input.sourceId)
      .eq("operation", input.operation)
      .in("status", ["pending", "processing", "failed_retrying"])
      .maybeSingle();
    if (existing?.id) {
      const { error: updErr } = await client
        .from("google_calendar_sync_queue")
        .update({
          status: "pending",
          next_attempt_at: new Date().toISOString(),
          payload_hash: input.payloadHash ?? "",
          last_error: null,
        })
        .eq("id", existing.id);
      if (updErr) throw updErr;
      return;
    }
    const { error: insErr } = await client.from("google_calendar_sync_queue").insert({
      venue_id: input.venueId,
      source_type: input.sourceType,
      source_id: input.sourceId,
      operation: input.operation,
      status: "pending",
      attempt_count: 0,
      next_attempt_at: new Date().toISOString(),
      payload_hash: input.payloadHash ?? "",
    });
    if (insErr) throw insErr;
  }
}

export async function claimDueJobs(client: DbClient, limit = 25): Promise<QueueRow[]> {
  const now = new Date().toISOString();
  const { data } = await client
    .from("google_calendar_sync_queue")
    .select("*")
    .in("status", ["pending", "failed_retrying"])
    .lte("next_attempt_at", now)
    .order("next_attempt_at", { ascending: true })
    .limit(limit);
  const rows = (data ?? []) as QueueRow[];
  const claimed: QueueRow[] = [];
  for (const row of rows) {
    const { data: updated } = await client
      .from("google_calendar_sync_queue")
      .update({
        status: "processing",
        last_attempted_at: now,
        attempt_count: row.attempt_count + 1,
      })
      .eq("id", row.id)
      .in("status", ["pending", "failed_retrying"])
      .select("*")
      .maybeSingle();
    if (updated) claimed.push(updated as QueueRow);
  }
  return claimed;
}

export async function markQueueSucceeded(client: DbClient, queueId: string): Promise<void> {
  await client
    .from("google_calendar_sync_queue")
    .update({ status: "succeeded", last_error: null, last_error_at: null })
    .eq("id", queueId);
}

export async function markQueueRetry(
  client: DbClient,
  queueId: string,
  input: { attemptCount: number; maxAttempts: number; error: string; nextAttemptAt: string },
): Promise<"failed_retrying" | "dead_letter"> {
  const dead = input.attemptCount >= input.maxAttempts;
  const status = dead ? "dead_letter" : "failed_retrying";
  await client
    .from("google_calendar_sync_queue")
    .update({
      status,
      last_error: input.error,
      last_error_at: new Date().toISOString(),
      next_attempt_at: input.nextAttemptAt,
    })
    .eq("id", queueId);
  return status;
}

export async function appendSyncLog(
  client: DbClient,
  input: {
    venueId: string;
    queueId: string | null;
    sourceType: string;
    sourceId: string;
    operation: string;
    outcome: "succeeded" | "failed" | "dead_lettered";
    attemptNumber: number;
    googleEventId?: string | null;
    message?: string | null;
  },
): Promise<void> {
  await client.from("google_calendar_sync_log").insert({
    venue_id: input.venueId,
    queue_id: input.queueId,
    source_type: input.sourceType,
    source_id: input.sourceId,
    operation: input.operation,
    outcome: input.outcome,
    attempt_number: input.attemptNumber,
    google_event_id: input.googleEventId ?? null,
    message: input.message ?? null,
  });
}

export async function getRecentSyncLog(
  client: DbClient,
  venueId: string,
  limit = 20,
): Promise<GoogleCalendarSyncLogEntry[]> {
  const { data } = await client
    .from("google_calendar_sync_log")
    .select("id,source_type,source_id,operation,outcome,attempt_number,google_event_id,message,created_at")
    .eq("venue_id", venueId)
    .order("created_at", { ascending: false })
    .limit(limit);
  return ((data ?? []) as Array<{
    id: string;
    source_type: string;
    source_id: string;
    operation: string;
    outcome: "succeeded" | "failed" | "dead_lettered";
    attempt_number: number;
    google_event_id: string | null;
    message: string | null;
    created_at: string;
  }>).map((r) => ({
    id: r.id,
    sourceType: r.source_type,
    sourceId: r.source_id,
    operation: r.operation,
    outcome: r.outcome,
    attemptNumber: r.attempt_number,
    googleEventId: r.google_event_id,
    message: r.message,
    createdAt: r.created_at,
  }));
}

export async function getMapping(
  client: DbClient,
  venueId: string,
  sourceType: GoogleCalendarSourceType,
  sourceId: string,
): Promise<SyncMappingRow | null> {
  const { data } = await client
    .from("google_calendar_sync_mappings")
    .select("*")
    .eq("venue_id", venueId)
    .eq("source_type", sourceType)
    .eq("source_id", sourceId)
    .maybeSingle();
  return (data as SyncMappingRow | null) ?? null;
}

export async function listMappings(client: DbClient, venueId: string): Promise<SyncMappingRow[]> {
  const { data } = await client
    .from("google_calendar_sync_mappings")
    .select("*")
    .eq("venue_id", venueId);
  return (data ?? []) as SyncMappingRow[];
}

export async function upsertMapping(
  client: DbClient,
  input: {
    venueId: string;
    sourceType: GoogleCalendarSourceType;
    sourceId: string;
    googleCalendarId: string;
    googleEventId: string;
    payloadHash: string;
  },
): Promise<void> {
  const { error } = await client.from("google_calendar_sync_mappings").upsert(
    {
      venue_id: input.venueId,
      source_type: input.sourceType,
      source_id: input.sourceId,
      google_calendar_id: input.googleCalendarId,
      google_event_id: input.googleEventId,
      payload_hash: input.payloadHash,
    },
    { onConflict: "venue_id,source_type,source_id" },
  );
  if (error) throw error;
}

export async function deleteMapping(
  client: DbClient,
  venueId: string,
  sourceType: GoogleCalendarSourceType,
  sourceId: string,
): Promise<void> {
  await client
    .from("google_calendar_sync_mappings")
    .delete()
    .eq("venue_id", venueId)
    .eq("source_type", sourceType)
    .eq("source_id", sourceId);
}

export async function deleteAllMappings(client: DbClient, venueId: string): Promise<void> {
  await client.from("google_calendar_sync_mappings").delete().eq("venue_id", venueId);
}

export async function countPendingJobs(client: DbClient, venueId: string): Promise<number> {
  const { count } = await client
    .from("google_calendar_sync_queue")
    .select("id", { count: "exact", head: true })
    .eq("venue_id", venueId)
    .in("status", ["pending", "processing", "failed_retrying"]);
  return count ?? 0;
}
