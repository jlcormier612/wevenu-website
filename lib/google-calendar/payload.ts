/**
 * Builds short-title Google Calendar event payloads from HTC occupancy rows.
 */
import { createHash } from "node:crypto";

import {
  shortGoogleCalendarDescription,
  shortGoogleCalendarTitle,
} from "@/lib/google-calendar/titles";
import type {
  GoogleCalendarBusyEventPayload,
  GoogleCalendarSourceType,
} from "@/lib/google-calendar/types";

export type OccupancySnapshot = {
  sourceType: GoogleCalendarSourceType;
  sourceId: string;
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD inclusive end for all-day; ignored when timed */
  endDate?: string | null;
  /** HH:MM or HH:MM:SS — when both start+end time present, timed event */
  startTime?: string | null;
  endTime?: string | null;
  timeZone: string;
  spaceLabel?: string | null;
  blockKind?: string | null;
  /** When false, enqueue a delete instead of upsert. */
  shouldSync: boolean;
};

function normalizeTime(t: string): string {
  const parts = t.trim().split(":");
  const hh = (parts[0] ?? "00").padStart(2, "0");
  const mm = (parts[1] ?? "00").padStart(2, "0");
  const ss = (parts[2] ?? "00").padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

/** Google all-day end is exclusive — add one calendar day to inclusive HTC end. */
export function exclusiveAllDayEnd(inclusiveEndDate: string): string {
  const d = new Date(`${inclusiveEndDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function buildBusyEventPayload(snap: OccupancySnapshot): GoogleCalendarBusyEventPayload {
  const summary = shortGoogleCalendarTitle({
    sourceType: snap.sourceType,
    spaceLabel: snap.spaceLabel,
    blockKind: snap.blockKind,
  });
  const description = shortGoogleCalendarDescription();
  const privateProps = {
    htc_source_type: snap.sourceType,
    htc_source_id: snap.sourceId,
  };

  const hasTimed =
    Boolean(snap.startTime?.trim()) && Boolean(snap.endTime?.trim());

  if (hasTimed) {
    const start = `${snap.startDate}T${normalizeTime(snap.startTime!)}`;
    const endDate = snap.endDate && snap.endDate > snap.startDate ? snap.endDate : snap.startDate;
    const end = `${endDate}T${normalizeTime(snap.endTime!)}`;
    return {
      summary,
      description,
      start: { dateTime: start, timeZone: snap.timeZone },
      end: { dateTime: end, timeZone: snap.timeZone },
      transparency: "opaque",
      extendedProperties: { private: privateProps },
    };
  }

  const inclusiveEnd = snap.endDate && snap.endDate >= snap.startDate
    ? snap.endDate
    : snap.startDate;
  return {
    summary,
    description,
    start: { date: snap.startDate },
    end: { date: exclusiveAllDayEnd(inclusiveEnd) },
    transparency: "opaque",
    extendedProperties: { private: privateProps },
  };
}

export function hashBusyPayload(payload: GoogleCalendarBusyEventPayload): string {
  const stable = JSON.stringify({
    summary: payload.summary,
    description: payload.description,
    start: payload.start,
    end: payload.end,
    transparency: payload.transparency,
    extendedProperties: payload.extendedProperties,
  });
  return createHash("sha256").update(stable).digest("hex");
}
