/**
 * Thin Google Calendar API + OAuth token helpers for Wave A.
 */
import {
  GOOGLE_CALENDAR_API_BASE,
  GOOGLE_OAUTH_REVOKE_URL,
  GOOGLE_OAUTH_TOKEN_URL,
  googleCalendarClientId,
  googleCalendarPublicAppOrigin,
} from "@/lib/google-calendar/config";
import * as repo from "@/lib/google-calendar/repository";
import type { GoogleCalendarBusyEventPayload, GoogleCalendarListEntry } from "@/lib/google-calendar/types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClient = any;

export type GoogleTokenExchangeResult =
  | {
      ok: true;
      accessToken: string;
      expiresIn: number;
      refreshToken: string | null;
      email: string | null;
    }
  | { ok: false; message: string };

export async function exchangeGoogleAuthorizationCode(
  code: string,
): Promise<GoogleTokenExchangeResult> {
  const clientId = googleCalendarClientId();
  const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return { ok: false, message: "Google Calendar is not configured." };
  }
  const redirectUri = `${googleCalendarPublicAppOrigin()}/api/google-calendar/callback`;
  const response = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const data = (await response.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
    id_token?: string;
    error?: string;
    error_description?: string;
  } | null;
  if (!response.ok || !data?.access_token) {
    return {
      ok: false,
      message: data?.error_description ?? data?.error ?? "Token exchange failed.",
    };
  }
  return {
    ok: true,
    accessToken: data.access_token,
    expiresIn: data.expires_in ?? 3600,
    refreshToken: data.refresh_token ?? null,
    email: emailFromIdToken(data.id_token),
  };
}

function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  try {
    const payload = idToken.split(".")[1];
    if (!payload) return null;
    const json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      email?: string;
    };
    return json.email?.trim() || null;
  } catch {
    return null;
  }
}

export async function refreshGoogleAccessToken(
  refreshToken: string,
): Promise<GoogleTokenExchangeResult> {
  const clientId = googleCalendarClientId();
  const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return { ok: false, message: "Google Calendar is not configured." };
  }
  const response = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = (await response.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
    error?: string;
    error_description?: string;
  } | null;
  if (!response.ok || !data?.access_token) {
    return {
      ok: false,
      message: data?.error_description ?? data?.error ?? "Token refresh failed.",
    };
  }
  return {
    ok: true,
    accessToken: data.access_token,
    expiresIn: data.expires_in ?? 3600,
    refreshToken: data.refresh_token ?? refreshToken,
    email: null,
  };
}

export async function revokeGoogleToken(token: string): Promise<void> {
  try {
    await fetch(`${GOOGLE_OAUTH_REVOKE_URL}?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
  } catch {
    // Best-effort revoke — local disconnect always proceeds.
  }
}

export async function getValidAccessToken(
  client: DbClient,
  venueId: string,
): Promise<{ ok: true; accessToken: string; calendarId: string; timeZone: string | null } | { ok: false; message: string }> {
  const conn = await repo.getConnectionWithTokens(client, venueId);
  if (!conn || conn.status === "disconnected") {
    return { ok: false, message: "Google Calendar is not connected." };
  }
  if (!conn.selectedCalendarId || conn.status === "connected_pending_calendar") {
    return { ok: false, message: "Choose which Google calendar should receive Hello to Cheers busy time." };
  }
  if (!conn.refreshToken && !conn.accessToken) {
    return { ok: false, message: "Google Calendar credentials are missing. Reconnect." };
  }

  const expiresAt = Date.parse(conn.accessTokenExpiresAt);
  const stillValid = Number.isFinite(expiresAt) && expiresAt - Date.now() > 60_000;
  if (stillValid && conn.accessToken) {
    return {
      ok: true,
      accessToken: conn.accessToken,
      calendarId: conn.selectedCalendarId,
      timeZone: conn.selectedCalendarTimezone,
    };
  }

  if (!conn.refreshToken) {
    await repo.setConnectionError(client, venueId, "Google access expired. Reconnect Google Calendar.");
    return { ok: false, message: "Google access expired. Reconnect Google Calendar." };
  }

  const refreshed = await refreshGoogleAccessToken(conn.refreshToken);
  if (!refreshed.ok) {
    await repo.setConnectionError(client, venueId, refreshed.message);
    return { ok: false, message: refreshed.message };
  }
  await repo.updateTokens(client, venueId, {
    accessToken: refreshed.accessToken,
    accessTokenExpiresAt: new Date(Date.now() + refreshed.expiresIn * 1000).toISOString(),
    refreshToken: refreshed.refreshToken ?? undefined,
  });
  return {
    ok: true,
    accessToken: refreshed.accessToken,
    calendarId: conn.selectedCalendarId,
    timeZone: conn.selectedCalendarTimezone,
  };
}

async function googleFetch(
  accessToken: string,
  path: string,
  init?: RequestInit,
): Promise<{ ok: true; status: number; json: unknown } | { ok: false; status: number; message: string }> {
  const response = await fetch(`${GOOGLE_CALENDAR_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!response.ok) {
    const err = json as { error?: { message?: string } } | null;
    return {
      ok: false,
      status: response.status,
      message: err?.error?.message ?? `Google Calendar API error (${response.status})`,
    };
  }
  return { ok: true, status: response.status, json };
}

export async function listWritableCalendars(
  accessToken: string,
): Promise<{ ok: true; calendars: GoogleCalendarListEntry[] } | { ok: false; message: string }> {
  const result = await googleFetch(
    accessToken,
    "/users/me/calendarList?minAccessRole=writer&maxResults=250",
  );
  if (!result.ok) return { ok: false, message: result.message };
  const body = result.json as {
    items?: Array<{
      id?: string;
      summary?: string;
      primary?: boolean;
      accessRole?: string;
      timeZone?: string;
    }>;
  };
  const calendars: GoogleCalendarListEntry[] = (body.items ?? [])
    .filter((c) => c.id && c.summary)
    .map((c) => ({
      id: c.id!,
      summary: c.summary!,
      primary: Boolean(c.primary),
      accessRole: c.accessRole ?? "writer",
      timeZone: c.timeZone ?? null,
    }));
  return { ok: true, calendars };
}

export async function createGoogleEvent(
  accessToken: string,
  calendarId: string,
  payload: GoogleCalendarBusyEventPayload,
): Promise<{ ok: true; eventId: string } | { ok: false; message: string; status: number }> {
  const result = await googleFetch(
    accessToken,
    `/calendars/${encodeURIComponent(calendarId)}/events`,
    { method: "POST", body: JSON.stringify(payload) },
  );
  if (!result.ok) return { ok: false, message: result.message, status: result.status };
  const body = result.json as { id?: string };
  if (!body.id) return { ok: false, message: "Google did not return an event id.", status: 500 };
  return { ok: true, eventId: body.id };
}

export async function updateGoogleEvent(
  accessToken: string,
  calendarId: string,
  eventId: string,
  payload: GoogleCalendarBusyEventPayload,
): Promise<{ ok: true; eventId: string } | { ok: false; message: string; status: number }> {
  const result = await googleFetch(
    accessToken,
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: "PUT", body: JSON.stringify(payload) },
  );
  if (!result.ok) return { ok: false, message: result.message, status: result.status };
  return { ok: true, eventId };
}

export async function deleteGoogleEvent(
  accessToken: string,
  calendarId: string,
  eventId: string,
): Promise<{ ok: true } | { ok: false; message: string; status: number }> {
  const result = await googleFetch(
    accessToken,
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: "DELETE" },
  );
  if (!result.ok) {
    // Already gone is success for delete/reconcile.
    if (result.status === 404 || result.status === 410) return { ok: true };
    return { ok: false, message: result.message, status: result.status };
  }
  return { ok: true };
}
