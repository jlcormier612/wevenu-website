export type GoogleCalendarConnectionStatus =
  | "connected"
  | "connected_pending_calendar"
  | "disconnected"
  | "error";

export type GoogleCalendarTitleMode = "short";

export type GoogleCalendarSourceType =
  | "event"
  | "date_hold"
  | "calendar_block"
  | "tour";

export type GoogleCalendarQueueSourceType = GoogleCalendarSourceType | "venue";

export type GoogleCalendarSyncOperation = "upsert" | "delete" | "reconcile";

export type GoogleCalendarConnection = {
  venueId: string;
  status: GoogleCalendarConnectionStatus;
  selectedCalendarId: string | null;
  selectedCalendarName: string | null;
  selectedCalendarTimezone: string | null;
  titleMode: GoogleCalendarTitleMode;
  googleAccountEmail: string | null;
  lastSyncedAt: string | null;
  lastReconcileAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  connectedAt: string;
  disconnectedAt: string | null;
  /** True when OAuth is live and a target calendar is chosen. */
  syncReady: boolean;
};

export type GoogleCalendarListEntry = {
  id: string;
  summary: string;
  primary: boolean;
  accessRole: string;
  timeZone: string | null;
};

export type GoogleCalendarSyncLogEntry = {
  id: string;
  sourceType: string;
  sourceId: string;
  operation: string;
  outcome: "succeeded" | "failed" | "dead_lettered";
  attemptNumber: number;
  googleEventId: string | null;
  message: string | null;
  createdAt: string;
};

export type GoogleCalendarActionResult =
  | { ok: true }
  | { ok: false; message: string };

export type GoogleCalendarBusyEventPayload = {
  summary: string;
  description: string;
  start: { date?: string; dateTime?: string; timeZone?: string };
  end: { date?: string; dateTime?: string; timeZone?: string };
  transparency?: "opaque" | "transparent";
  extendedProperties?: {
    private?: Record<string, string>;
  };
};
