/**
 * Google Calendar Wave A configuration. Server-only secrets.
 *
 * Required env vars:
 *   GOOGLE_CALENDAR_CLIENT_ID / NEXT_PUBLIC_GOOGLE_CALENDAR_CLIENT_ID
 *   GOOGLE_CALENDAR_CLIENT_SECRET
 *
 * Scopes are intentionally narrow: list calendars for the picker + manage
 * events on the selected calendar. Full calendar ownership is not requested.
 */

import { publicAppOrigin } from "@/lib/env";

function isRealCredential(value: string | undefined): boolean {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 && trimmed !== "CHANGE_ME";
}

export function isGoogleCalendarConfigured(): boolean {
  return (
    isRealCredential(process.env.GOOGLE_CALENDAR_CLIENT_ID) &&
    isRealCredential(process.env.GOOGLE_CALENDAR_CLIENT_SECRET)
  );
}

export const GOOGLE_OAUTH_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_OAUTH_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const GOOGLE_CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";

/** List calendars for picker + create/update/delete events on chosen calendar. */
export const GOOGLE_CALENDAR_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events",
  "openid",
  "email",
].join(" ");

export function googleCalendarPublicAppOrigin(): string {
  return publicAppOrigin();
}

export function googleCalendarClientId(): string {
  return (
    process.env.GOOGLE_CALENDAR_CLIENT_ID?.trim() ||
    process.env.NEXT_PUBLIC_GOOGLE_CALENDAR_CLIENT_ID?.trim() ||
    ""
  );
}

export function buildGoogleCalendarConnectUrl(venueId: string): string | null {
  const clientId = googleCalendarClientId();
  const appUrl = googleCalendarPublicAppOrigin();
  if (!clientId || clientId === "CHANGE_ME" || !appUrl || !venueId.trim()) return null;

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    scope: GOOGLE_CALENDAR_OAUTH_SCOPES,
    redirect_uri: `${appUrl}/api/google-calendar/callback`,
    state: venueId,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
  });

  return `${GOOGLE_OAUTH_AUTHORIZE_URL}?${params}`;
}
