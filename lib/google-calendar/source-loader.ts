/**
 * Loads current HTC occupancy state for a sync source.
 * Returns null when the row is gone or should not appear on Google.
 */
import { holdProtectsAvailability } from "@/lib/availability/hold-occupancy";
import type { OccupancySnapshot } from "@/lib/google-calendar/payload";
import type { GoogleCalendarSourceType } from "@/lib/google-calendar/types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClient = any;

async function venueTimezone(client: DbClient, venueId: string): Promise<string> {
  const { data } = await client
    .from("venues")
    .select("timezone")
    .eq("id", venueId)
    .maybeSingle();
  return (data?.timezone as string | undefined)?.trim() || "America/New_York";
}

export async function loadOccupancySnapshot(
  client: DbClient,
  venueId: string,
  sourceType: GoogleCalendarSourceType,
  sourceId: string,
): Promise<OccupancySnapshot | null> {
  const timeZone = await venueTimezone(client, venueId);

  if (sourceType === "date_hold") {
    const { data } = await client
      .from("date_holds")
      .select("id,status,hold_date,end_date,start_time,end_time,expires_at,space_id")
      .eq("venue_id", venueId)
      .eq("id", sourceId)
      .maybeSingle();
    if (!data) return { sourceType, sourceId, startDate: "1970-01-01", timeZone, shouldSync: false };
    const row = data as {
      status: "active" | "released" | "expired" | "converted";
      hold_date: string;
      end_date: string | null;
      start_time: string | null;
      end_time: string | null;
      expires_at: string | null;
      space_id: string | null;
    };
    // Mirror holds that still protect reserved time; delete when released/expired.
    const shouldSync = holdProtectsAvailability({
      status: row.status,
      expiresAt: row.expires_at,
    });
    let spaceLabel: string | null = null;
    const { data: holdSpaces } = await client
      .from("date_hold_spaces")
      .select("space_id, venue_spaces(name)")
      .eq("hold_id", sourceId)
      .limit(2);
    const named = ((holdSpaces ?? []) as Array<{ venue_spaces?: { name?: string } | null }>)
      .map((s) => s.venue_spaces?.name?.trim())
      .filter(Boolean) as string[];
    if (named.length === 1) spaceLabel = named[0]!;
    else if (named.length > 1) spaceLabel = "Multiple spaces";
    else if (row.space_id) {
      const { data: space } = await client
        .from("venue_spaces")
        .select("name")
        .eq("id", row.space_id)
        .maybeSingle();
      spaceLabel = (space?.name as string | undefined) ?? null;
    }
    return {
      sourceType,
      sourceId,
      startDate: row.hold_date,
      endDate: row.end_date,
      startTime: row.start_time,
      endTime: row.end_time,
      timeZone,
      spaceLabel,
      shouldSync,
    };
  }

  if (sourceType === "calendar_block") {
    const { data } = await client
      .from("calendar_blocks")
      .select("id,type,title,start_date,end_date,start_time,end_time,space_id")
      .eq("venue_id", venueId)
      .eq("id", sourceId)
      .maybeSingle();
    if (!data) return { sourceType, sourceId, startDate: "1970-01-01", timeZone, shouldSync: false };
    const row = data as {
      type: string;
      start_date: string;
      end_date: string | null;
      start_time: string | null;
      end_time: string | null;
      space_id: string | null;
    };
    let spaceLabel: string | null = null;
    if (row.space_id) {
      const { data: space } = await client
        .from("venue_spaces")
        .select("name")
        .eq("id", row.space_id)
        .maybeSingle();
      spaceLabel = (space?.name as string | undefined) ?? null;
    }
    return {
      sourceType,
      sourceId,
      startDate: row.start_date,
      endDate: row.end_date,
      startTime: row.start_time,
      endTime: row.end_time,
      timeZone,
      spaceLabel,
      blockKind: row.type,
      shouldSync: true,
    };
  }

  if (sourceType === "event") {
    const { data } = await client
      .from("events")
      .select("id,event_date,end_date,start_time,end_time,booked_at,status,cancelled_at")
      .eq("venue_id", venueId)
      .eq("id", sourceId)
      .maybeSingle();
    if (!data) return { sourceType, sourceId, startDate: "1970-01-01", timeZone, shouldSync: false };
    const row = data as {
      event_date: string;
      end_date: string | null;
      start_time: string | null;
      end_time: string | null;
      booked_at: string | null;
      status: string | null;
      cancelled_at: string | null;
    };
    const cancelled =
      Boolean(row.cancelled_at) ||
      row.status === "cancelled" ||
      row.status === "canceled";
    const shouldSync = Boolean(row.booked_at) && !cancelled && Boolean(row.event_date);
    return {
      sourceType,
      sourceId,
      startDate: row.event_date,
      endDate: row.end_date,
      startTime: row.start_time,
      endTime: row.end_time,
      timeZone,
      shouldSync,
    };
  }

  if (sourceType === "tour") {
    const { data } = await client
      .from("tour_appointments")
      .select("id,scheduled_at,duration_minutes,status,space_id")
      .eq("venue_id", venueId)
      .eq("id", sourceId)
      .maybeSingle();
    if (!data) return { sourceType, sourceId, startDate: "1970-01-01", timeZone, shouldSync: false };
    const row = data as {
      scheduled_at: string;
      duration_minutes: number | null;
      status: string | null;
      space_id: string | null;
    };
    const cancelled =
      row.status === "cancelled" ||
      row.status === "canceled" ||
      row.status === "no_show";
    const start = new Date(row.scheduled_at);
    if (!Number.isFinite(start.getTime())) {
      return { sourceType, sourceId, startDate: "1970-01-01", timeZone, shouldSync: false };
    }
    const duration = row.duration_minutes && row.duration_minutes > 0 ? row.duration_minutes : 60;
    const end = new Date(start.getTime() + duration * 60_000);
    // Format in venue TZ roughly via ISO slice — Google gets dateTime+timeZone.
    const startDate = row.scheduled_at.slice(0, 10);
    const startTime = row.scheduled_at.includes("T")
      ? row.scheduled_at.slice(11, 19)
      : null;
    const endIso = end.toISOString();
    let spaceLabel: string | null = null;
    if (row.space_id) {
      const { data: space } = await client
        .from("venue_spaces")
        .select("name")
        .eq("id", row.space_id)
        .maybeSingle();
      spaceLabel = (space?.name as string | undefined) ?? null;
    }
    return {
      sourceType,
      sourceId,
      startDate,
      endDate: endIso.slice(0, 10),
      startTime,
      endTime: endIso.slice(11, 19),
      timeZone,
      spaceLabel,
      shouldSync: !cancelled,
    };
  }

  return null;
}
