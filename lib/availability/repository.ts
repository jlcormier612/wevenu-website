/**
 * Availability data access layer. Server-only.
 */
import { createClient } from "@/integrations/supabase/server";
import { BOOKING_SCHEDULE_TYPES } from "@/lib/availability/types";
import type { OccupancyInput, OccupancyResult } from "@/lib/availability/event-occupancy";
import {
  normalizeScheduleItemAllDay,
  persistScheduleItemTimes,
} from "@/lib/calendar/schedule-item-times";
import { mapCalendarBlockRow } from "@/lib/availability/calendar-block-coverage";
import { effectiveMinTurnaroundHours, protectedEndDate } from "@/lib/availability/event-occupancy";
import { holdSpaceIds } from "@/lib/availability/hold-occupancy";
import { foreignHoldCount } from "@/lib/availability/holds";
import { buildAvailabilityConflicts } from "@/lib/availability/precheck";
import {
  normalizeTourBlockedRecurrence,
  tourExceptionCoversDate,
} from "@/lib/tours/blocked-date-recurrence";
import { venueLocalToUtcIso } from "@/lib/venue/timezone";
import type {
  AvailabilityStatus,
  CalendarBlock,
  CalendarBlockInput,
  DateHold,
  DateHoldInput,
  DateHoldUpdateInput,
  SpaceInput,
  VenueCapacityRules,
  VenueSpace,
} from "@/lib/availability/types";

type DbClient = Awaited<ReturnType<typeof createClient>>;

type SpaceRow = {
  id: string; venue_id: string; name: string; description: string | null; capacity: number | null;
  permitted_uses?: string[] | null; is_active: boolean; sort_order: number; created_at: string; updated_at: string;
};
type RulesRow = { id: string; venue_id: string; max_simultaneous_events: number; max_simultaneous_tours: number; min_turnaround_hours: number; created_at: string; updated_at: string; };
type HoldRow = {
  id: string; venue_id: string; lead_id: string | null; space_id: string | null; title: string;
  hold_date: string; end_date?: string | null; preference_id?: string | null;
  start_time: string | null; end_time: string | null; status: DateHold["status"];
  expires_at: string | null; notes: string | null; created_at: string; updated_at: string;
  remind_prospect_before_release?: boolean | null;
  remind_venue_before_release?: boolean | null;
  leads?: { first_name: string; last_name: string } | null;
  venue_spaces?: { name: string } | null;
};
type BlockRow = {
  id: string; venue_id: string; title: string; type: CalendarBlock["type"]; reason: CalendarBlock["reason"];
  start_date: string; end_date: string; is_all_day: boolean; start_time: string | null; end_time: string | null;
  notes: string | null; recurrence_rule: string; recurrence_ends_on: string | null; recurrence_interval: number | null;
  recurrence_count: number | null; lead_id: string | null; client_id: string | null; created_at: string;
  event_type: string | null; client_name: string | null; guest_count: number | null;
  estimated_revenue: number | string | null; converted_lead_id: string | null;
  schedule_item_type_id: string | null; blocks_availability: boolean | null;
};

const mapSpace = (r: SpaceRow): VenueSpace => ({
  id: r.id, venueId: r.venue_id, name: r.name, description: r.description, capacity: r.capacity,
  permittedUses: Array.isArray(r.permitted_uses) ? r.permitted_uses : [],
  isActive: r.is_active, sortOrder: r.sort_order, createdAt: r.created_at, updatedAt: r.updated_at,
});
const mapRules = (r: RulesRow): VenueCapacityRules => ({ id: r.id, venueId: r.venue_id, maxSimultaneousEvents: r.max_simultaneous_events, maxSimultaneousTours: r.max_simultaneous_tours, minTurnaroundHours: Number(r.min_turnaround_hours), createdAt: r.created_at, updatedAt: r.updated_at });
function mapHold(r: HoldRow, spaces?: { space_id: string; name?: string | null }[]): DateHold {
  const ids = holdSpaceIds({
    spaceIds: spaces?.map((s) => s.space_id),
    spaceId: r.space_id,
  });
  const names = (spaces ?? [])
    .filter((s) => ids.includes(s.space_id))
    .map((s) => s.name?.trim())
    .filter((n): n is string => !!n);
  const legacyName = r.venue_spaces?.name ?? null;
  if (legacyName && ids.length === 1 && !names.includes(legacyName)) names.push(legacyName);
  return {
    id: r.id,
    venueId: r.venue_id,
    leadId: r.lead_id,
    spaceId: ids.length === 1 ? ids[0]! : null,
    spaceIds: ids,
    title: r.title,
    holdDate: r.hold_date,
    endDate: r.end_date && r.end_date >= r.hold_date ? r.end_date : r.hold_date,
    startTime: r.start_time?.slice(0, 5) ?? null,
    endTime: r.end_time?.slice(0, 5) ?? null,
    status: r.status,
    expiresAt: r.expires_at,
    remindProspectBeforeRelease: r.remind_prospect_before_release === true,
    remindVenueBeforeRelease: r.remind_venue_before_release === true,
    notes: r.notes,
    preferenceId: r.preference_id ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    leadName: r.leads ? `${r.leads.first_name} ${r.leads.last_name}` : null,
    spaceName: names.length === 1 ? names[0]! : names.length > 1 ? names.join(", ") : null,
    spaceNames: names,
  };
}

async function loadHoldSpaceMap(
  client: DbClient,
  venueId: string,
  holdIds: string[],
): Promise<Map<string, { space_id: string; name?: string | null }[]>> {
  const map = new Map<string, { space_id: string; name?: string | null }[]>();
  if (holdIds.length === 0) return map;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client.from("date_hold_spaces") as any)
    .select("hold_id, space_id, venue_spaces(name)")
    .eq("venue_id", venueId)
    .in("hold_id", holdIds);
  if (error) throw error;
  for (const row of (data ?? []) as {
    hold_id: string;
    space_id: string;
    venue_spaces?: { name: string } | null;
  }[]) {
    const list = map.get(row.hold_id) ?? [];
    list.push({ space_id: row.space_id, name: row.venue_spaces?.name ?? null });
    map.set(row.hold_id, list);
  }
  return map;
}
const mapBlock = (r: BlockRow): CalendarBlock => ({
  id: r.id, venueId: r.venue_id, title: r.title, type: r.type, reason: r.reason,
  startDate: r.start_date, endDate: r.end_date, isAllDay: r.is_all_day,
  startTime: r.start_time?.slice(0, 5) ?? null, endTime: r.end_time?.slice(0, 5) ?? null,
  notes: r.notes, recurrenceRule: (r.recurrence_rule ?? "none") as CalendarBlock["recurrenceRule"],
  recurrenceEndsOn: r.recurrence_ends_on ?? null, recurrenceInterval: r.recurrence_interval ?? 1,
  recurrenceCount: r.recurrence_count ?? null, leadId: r.lead_id ?? null, clientId: r.client_id ?? null,
  createdAt: r.created_at, eventType: r.event_type, clientName: r.client_name, guestCount: r.guest_count,
  estimatedRevenue: r.estimated_revenue != null ? Number(r.estimated_revenue) : null,
  convertedLeadId: r.converted_lead_id,
  scheduleItemTypeId: r.schedule_item_type_id ?? null,
  blocksAvailability: r.blocks_availability ?? true,
});

// ---- Spaces ------------------------------------------------------------------

export async function getSpaces(client: DbClient, venueId: string): Promise<VenueSpace[]> {
  const { data, error } = await client.from("venue_spaces").select("*").eq("venue_id", venueId).order("sort_order").order("name");
  if (error) throw error;
  return (data as SpaceRow[]).map(mapSpace);
}

export async function insertSpace(client: DbClient, venueId: string, input: SpaceInput): Promise<string> {
  const permittedUses = (input.permittedUses ?? []).map((u) => u.trim()).filter(Boolean);
  const { data, error } = await client.from("venue_spaces")
    .insert({
      venue_id: venueId,
      name: input.name.trim(),
      description: input.description.trim() || null,
      capacity: input.capacity.trim() ? parseInt(input.capacity, 10) : null,
      is_active: input.isActive,
      permitted_uses: permittedUses,
    })
    .select("id").single<{ id: string }>();
  if (error) throw error;
  return data.id;
}

export async function updateSpace(client: DbClient, venueId: string, spaceId: string, input: SpaceInput): Promise<void> {
  const permittedUses = (input.permittedUses ?? []).map((u) => u.trim()).filter(Boolean);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("venue_spaces") as any).update({
    name: input.name.trim(),
    description: input.description.trim() || null,
    capacity: input.capacity.trim() ? parseInt(input.capacity, 10) : null,
    is_active: input.isActive,
    permitted_uses: permittedUses,
  }).eq("id", spaceId).eq("venue_id", venueId);
  if (error) throw error;
}

export async function deleteSpace(client: DbClient, venueId: string, spaceId: string): Promise<void> {
  const { error } = await client.from("venue_spaces").delete().eq("id", spaceId).eq("venue_id", venueId);
  if (error) throw error;
}

// ---- Capacity Rules ----------------------------------------------------------

export async function getCapacityRules(client: DbClient, venueId: string): Promise<VenueCapacityRules | null> {
  const { data, error } = await client.from("venue_capacity_rules").select("*").eq("venue_id", venueId).maybeSingle<RulesRow>();
  if (error) throw error;
  return data ? mapRules(data) : null;
}

export async function upsertCapacityRules(client: DbClient, venueId: string, input: { maxSimultaneousEvents: number; maxSimultaneousTours: number; minTurnaroundHours: number }): Promise<void> {
  const { error } = await client.from("venue_capacity_rules").upsert({ venue_id: venueId, max_simultaneous_events: input.maxSimultaneousEvents, max_simultaneous_tours: input.maxSimultaneousTours, min_turnaround_hours: input.minTurnaroundHours }, { onConflict: "venue_id" });
  if (error) throw error;
}

/**
 * K.7 Phase 2 — occupancy assert RPC. Writes must NOT call this as a
 * standalone round trip; Phase 3 enforces occupancy via the
 * events_enforce_availability trigger in the same transaction as INSERT/
 * UPDATE. This helper remains for tests and diagnostics.
 */
export async function assertEventAvailability(
  client: DbClient,
  venueId: string,
  input: OccupancyInput,
): Promise<OccupancyResult> {
  const { data, error } = await client.rpc("assert_event_availability", {
    p_venue_id: venueId,
    p_event_date: input.eventDate,
    p_event_end_date: input.eventEndDate?.trim() || null,
    p_setup_time: input.setupTime?.trim() || null,
    p_start_time: input.startTime?.trim() || null,
    p_end_time: input.endTime?.trim() || null,
    p_teardown_time: input.teardownTime?.trim() || null,
    p_space_id: input.spaceId?.trim() || null,
    p_exclude_event_id: input.excludeEventId?.trim() || null,
  });
  if (error) throw error;
  const row = data as OccupancyResult | null;
  if (!row || typeof row !== "object" || !("ok" in row)) {
    throw new Error("assert_event_availability returned an unexpected payload.");
  }
  return row;
}

// ---- Date Holds -------------------------------------------------------------

/** Persist elapsed active holds as status='expired'. Readers also filter expires_at. */
export async function expireElapsedDateHolds(client: DbClient, venueId: string): Promise<void> {
  const { error } = await client.rpc("expire_elapsed_date_holds", { p_venue_id: venueId });
  if (error) console.error("[date_holds] expire_elapsed_date_holds:", error.message);
}

function unexpiredActiveHoldClause(): string {
  return `expires_at.is.null,expires_at.gt.${new Date().toISOString()}`;
}

export async function getHolds(client: DbClient, venueId: string, opts?: { leadId?: string; activeOnly?: boolean }): Promise<DateHold[]> {
  await expireElapsedDateHolds(client, venueId);
  let q = client.from("date_holds").select("*, leads(first_name, last_name), venue_spaces(name)").eq("venue_id", venueId);
  if (opts?.leadId) q = q.eq("lead_id", opts.leadId);
  if (opts?.activeOnly) q = q.eq("status", "active").or(unexpiredActiveHoldClause());
  const { data, error } = await q.order("hold_date").order("created_at");
  if (error) throw error;
  const rows = data as unknown as HoldRow[];
  const spaceMap = await loadHoldSpaceMap(client, venueId, rows.map((r) => r.id));
  return rows.map((r) => mapHold(r, spaceMap.get(r.id)));
}

export async function getHoldsForDates(client: DbClient, venueId: string, start: string, end: string): Promise<DateHold[]> {
  await expireElapsedDateHolds(client, venueId);
  // Inclusive range overlap: hold_date <= end AND end_date >= start.
  // Fallback for pre-migration rows without end_date: filter in mapHold via hold_date.
  const { data, error } = await client.from("date_holds").select("*, leads(first_name, last_name), venue_spaces(name)")
    .eq("venue_id", venueId)
    .eq("status", "active")
    .or(unexpiredActiveHoldClause())
    .lte("hold_date", end)
    .or(`end_date.gte.${start},end_date.is.null`);
  if (error) throw error;
  const rows = (data as unknown as HoldRow[]).filter((r) => {
    const holdEnd = r.end_date && r.end_date >= r.hold_date ? r.end_date : r.hold_date;
    return r.hold_date <= end && holdEnd >= start;
  });
  const spaceMap = await loadHoldSpaceMap(client, venueId, rows.map((r) => r.id));
  return rows.map((r) => mapHold(r, spaceMap.get(r.id)));
}

export async function getHold(client: DbClient, venueId: string, holdId: string): Promise<DateHold | null> {
  const { data, error } = await client.from("date_holds").select("*, leads(first_name, last_name), venue_spaces(name)")
    .eq("id", holdId).eq("venue_id", venueId).maybeSingle<HoldRow>();
  if (error) throw error;
  if (!data) return null;
  const spaceMap = await loadHoldSpaceMap(client, venueId, [data.id]);
  return mapHold(data, spaceMap.get(data.id));
}

/**
 * When a hold is linked to a space preference, copy the hold start date onto
 * preference.scheduled_date so contract merge / book-client can use one
 * authoritative date without a separate Space Preferences Date field.
 * Holds remain reservation-only — this does not invent contract components.
 */
export async function syncLinkedPreferenceScheduledDate(
  client: DbClient,
  venueId: string,
  preferenceId: string | null | undefined,
  holdDate: string,
): Promise<void> {
  const id = preferenceId?.trim();
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(holdDate)) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("lead_event_space_preferences") as any)
    .update({
      scheduled_date: holdDate,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("venue_id", venueId);
  if (error) throw error;
}

export async function insertHold(client: DbClient, venueId: string, input: DateHoldInput): Promise<string> {
  const spaces = holdSpaceIds({ spaceIds: input.spaceIds, spaceId: input.spaceId });
  const legacySpaceId = spaces.length === 1 ? spaces[0]! : null;
  const endDate = input.endDate && input.endDate >= input.holdDate ? input.endDate : input.holdDate;
  const preferenceId = input.preferenceId?.trim() || null;
  const expiresAt = input.expiresAt || null;
  const remindProspect = Boolean(expiresAt) && input.remindProspectBeforeRelease === true;
  const remindVenue = Boolean(expiresAt) && input.remindVenueBeforeRelease === true;
  const { data, error } = await client.from("date_holds")
    .insert({
      venue_id: venueId,
      lead_id: input.leadId || null,
      space_id: legacySpaceId,
      title: input.title.trim(),
      hold_date: input.holdDate,
      end_date: endDate,
      preference_id: preferenceId,
      start_time: input.startTime || null,
      end_time: input.endTime || null,
      expires_at: expiresAt,
      remind_prospect_before_release: remindProspect,
      remind_venue_before_release: remindVenue,
      notes: input.notes.trim() || null,
    })
    .select("id").single<{ id: string }>();
  if (error) throw error;
  if (spaces.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: spaceError } = await (client.from("date_hold_spaces") as any).insert(
      spaces.map((spaceId) => ({ venue_id: venueId, hold_id: data.id, space_id: spaceId })),
    );
    if (spaceError) throw spaceError;
  }
  await syncLinkedPreferenceScheduledDate(client, venueId, preferenceId, input.holdDate);
  return data.id;
}

export async function updateHold(
  client: DbClient,
  venueId: string,
  holdId: string,
  input: DateHoldUpdateInput,
): Promise<void> {
  const spaces = holdSpaceIds({ spaceIds: input.spaceIds, spaceId: input.spaceId });
  const legacySpaceId = spaces.length === 1 ? spaces[0]! : null;
  const endDate = input.endDate && input.endDate >= input.holdDate ? input.endDate : input.holdDate;
  const patch: {
    hold_date: string;
    end_date: string;
    start_time: string | null;
    end_time: string | null;
    space_id: string | null;
    preference_id?: string | null;
    title?: string;
    expires_at?: string | null;
    remind_prospect_before_release?: boolean;
    remind_venue_before_release?: boolean;
  } = {
    hold_date: input.holdDate,
    end_date: endDate,
    start_time: input.startTime || null,
    end_time: input.endTime || null,
    space_id: legacySpaceId,
  };
  if (input.title !== undefined) patch.title = input.title.trim();
  if (input.expiresAt !== undefined) patch.expires_at = input.expiresAt || null;
  if (input.preferenceId !== undefined) {
    patch.preference_id = input.preferenceId?.trim() || null;
  }
  const expiresForFlags =
    input.expiresAt !== undefined ? (input.expiresAt || null) : undefined;
  if (
    input.remindProspectBeforeRelease !== undefined
    || input.remindVenueBeforeRelease !== undefined
    || input.expiresAt !== undefined
  ) {
    const hasExpires = expiresForFlags === undefined
      ? true // preserve existing expires; flags still applied below when provided
      : Boolean(expiresForFlags);
    if (!hasExpires) {
      patch.remind_prospect_before_release = false;
      patch.remind_venue_before_release = false;
    } else {
      if (input.remindProspectBeforeRelease !== undefined) {
        patch.remind_prospect_before_release = input.remindProspectBeforeRelease === true;
      }
      if (input.remindVenueBeforeRelease !== undefined) {
        patch.remind_venue_before_release = input.remindVenueBeforeRelease === true;
      }
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("date_holds") as any)
    .update(patch)
    .eq("id", holdId)
    .eq("venue_id", venueId);
  if (error) throw error;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: deleteError } = await (client.from("date_hold_spaces") as any)
    .delete()
    .eq("hold_id", holdId)
    .eq("venue_id", venueId);
  if (deleteError) throw deleteError;
  if (spaces.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: spaceError } = await (client.from("date_hold_spaces") as any).insert(
      spaces.map((spaceId) => ({ venue_id: venueId, hold_id: holdId, space_id: spaceId })),
    );
    if (spaceError) throw spaceError;
  }
  // Prefer the patch value; otherwise read the row so date edits still sync.
  let linkedPreferenceId: string | null =
    input.preferenceId !== undefined ? (input.preferenceId?.trim() || null) : null;
  if (input.preferenceId === undefined) {
    const { data: row } = await client
      .from("date_holds")
      .select("preference_id")
      .eq("id", holdId)
      .eq("venue_id", venueId)
      .maybeSingle<{ preference_id: string | null }>();
    linkedPreferenceId = row?.preference_id ?? null;
  }
  await syncLinkedPreferenceScheduledDate(client, venueId, linkedPreferenceId, input.holdDate);
}

export async function updateHoldStatus(client: DbClient, venueId: string, holdId: string, status: DateHold["status"]): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("date_holds") as any).update({ status }).eq("id", holdId).eq("venue_id", venueId);
  if (error) throw error;
}

export async function deleteHold(client: DbClient, venueId: string, holdId: string): Promise<void> {
  const { error } = await client.from("date_holds").delete().eq("id", holdId).eq("venue_id", venueId);
  if (error) throw error;
}

// ---- Calendar Blocks --------------------------------------------------------

export async function getBlocks(client: DbClient, venueId: string): Promise<CalendarBlock[]> {
  const { data, error } = await client.from("calendar_blocks").select("*").eq("venue_id", venueId).order("start_date");
  if (error) throw error;
  return (data as BlockRow[]).map(mapBlock);
}

export async function getBlock(client: DbClient, venueId: string, blockId: string): Promise<CalendarBlock | null> {
  const { data, error } = await client.from("calendar_blocks").select("*")
    .eq("id", blockId).eq("venue_id", venueId).maybeSingle<BlockRow>();
  if (error) throw error;
  return data ? mapBlock(data) : null;
}

export async function getBlocksForDates(client: DbClient, venueId: string, start: string, end: string): Promise<CalendarBlock[]> {
  // Series rows whose first span overlaps [start,end], plus recurring series
  // that started on or before `end` and have not ended before `start`.
  // Callers that need occurrence-level coverage must run coveringCalendarBlockTitle.
  const { data, error } = await client.from("calendar_blocks").select("*")
    .eq("venue_id", venueId)
    .or(`and(start_date.lte.${end},end_date.gte.${start},recurrence_rule.eq.none),and(recurrence_rule.neq.none,start_date.lte.${end},or(recurrence_ends_on.is.null,recurrence_ends_on.gte.${start}))`);
  if (error) throw error;
  return (data as BlockRow[]).map(mapBlock);
}

/**
 * The full column set for a manual Schedule Item, shared by insert and update
 * so an edit can never persist a different shape than a create — the two
 * drifting apart is exactly how "edit quietly drops a field" bugs happen.
 *
 * scheduleItemTypeId / blocksAvailability must be resolved by the caller
 * (Calendar create/update or Migration Center catalog resolve) before insert/
 * update. type=custom requires a non-null schedule_item_type_id (DB check).
 */
function blockColumns(input: CalendarBlockInput & {
  scheduleItemTypeId?: string | null;
  blocksAvailability?: boolean;
}) {
  const isBooking = BOOKING_SCHEDULE_TYPES.includes(input.type);
  const repeats = !!input.recurrenceRule && input.recurrenceRule !== "none";
  // A date end and a count end are mutually exclusive (DB constraint
  // calendar_blocks_recurrence_end_one_of); the date wins when a caller
  // somehow supplies both, matching the form, which only ever sends one.
  const endsOn = repeats && input.recurrenceEndsOn ? input.recurrenceEndsOn : null;
  return {
    title: input.title.trim(), type: input.type,
    // reason only means something for Blocked Time — every other manual
    // type has no sub-reason concept.
    reason: input.type === "blocked_time" ? input.reason : null,
    // is_all_day defaults to true in Postgres — always send an explicit boolean
    // so a missing/undefined client flag cannot silently store an all-day row.
    start_date: input.startDate,
    end_date: input.endDate || input.startDate,
    is_all_day: normalizeScheduleItemAllDay(input.isAllDay),
    ...persistScheduleItemTimes(input.isAllDay, input.startTime, input.endTime),
    notes: input.notes.trim() || null,
    recurrence_rule: input.recurrenceRule ?? "none",
    recurrence_ends_on: endsOn,
    recurrence_interval: repeats ? Math.max(1, Math.trunc(input.recurrenceInterval ?? 1)) : 1,
    recurrence_count: repeats && !endsOn && input.recurrenceCount ? Math.max(1, Math.trunc(input.recurrenceCount)) : null,
    // "Related to" — at most one anchor, enforced in the DB too. A Client
    // link wins only when no Lead was chosen; the form is a single picker,
    // so in practice exactly one of these is ever populated.
    lead_id: input.leadId || null,
    client_id: input.leadId ? null : (input.clientId || null),
    // Calendar Booking Placeholder fields — only ever set for the two
    // Bookings types; every other manual type leaves them all null.
    event_type: isBooking ? (input.eventType.trim() || null) : null,
    client_name: isBooking ? (input.clientName.trim() || null) : null,
    guest_count: isBooking && input.guestCount.trim() ? parseInt(input.guestCount, 10) : null,
    estimated_revenue: isBooking && input.estimatedRevenue.trim() ? Number(input.estimatedRevenue.replace(/[$,]/g, "")) : null,
    schedule_item_type_id: input.scheduleItemTypeId ?? null,
    blocks_availability: input.blocksAvailability ?? true,
  };
}

export async function insertBlock(
  client: DbClient,
  venueId: string,
  input: CalendarBlockInput & { scheduleItemTypeId?: string | null; blocksAvailability?: boolean },
): Promise<string> {
  const { data, error } = await client.from("calendar_blocks")
    .insert({ venue_id: venueId, ...blockColumns(input) })
    .select("id").single<{ id: string }>();
  if (error) throw error;
  return data.id;
}

export async function updateBlock(
  client: DbClient,
  venueId: string,
  blockId: string,
  input: CalendarBlockInput & { scheduleItemTypeId?: string | null; blocksAvailability?: boolean },
): Promise<void> {
  // venue_id is never in the update payload and is re-asserted in the filter —
  // an edit must not be able to move a schedule item to another venue.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("calendar_blocks") as any)
    .update(blockColumns(input)).eq("id", blockId).eq("venue_id", venueId);
  if (error) throw error;
}

export async function deleteBlock(client: DbClient, venueId: string, blockId: string): Promise<void> {
  const { error } = await client.from("calendar_blocks").delete().eq("id", blockId).eq("venue_id", venueId);
  if (error) throw error;
}

/** "Convert to Booking" — marks a Booking placeholder as resolved into a real Lead. The placeholder row stays, as a record of where the date's booking came from, rather than being deleted. */
export async function markBlockConverted(client: DbClient, venueId: string, blockId: string, leadId: string): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("calendar_blocks") as any)
    .update({ converted_lead_id: leadId }).eq("id", blockId).eq("venue_id", venueId);
  if (error) throw error;
}

// ---- Conflict detection -----------------------------------------------------

export type CheckAvailabilityOpts = {
  date: string;
  endDate?: string;
  startTime?: string;
  endTime?: string;
  setupTime?: string;
  teardownTime?: string;
  spaceId?: string;
  windows?: Array<{ spaceId: string; startTime?: string | null; endTime?: string | null }>;
  type: "event" | "tour";
  excludeId?: string; // Event id when type=event; lead id when type=tour
  /**
   * When set, an active date hold owned by this lead does not count as a
   * conflict for this check. Other leads' holds still count. Identity is
   * date_holds.lead_id only.
   */
  excludeLeadId?: string;
  timezone?: string | null;
  /**
   * booking (default) — Event write pre-check.
   * preferred_date — Lead/inquiry preferred date (no space required).
   */
  purpose?: "booking" | "preferred_date";
};

function shiftIsoDate(iso: string, days: number): string {
  const cur = new Date(`${iso}T12:00:00`);
  cur.setDate(cur.getDate() + days);
  const y = cur.getFullYear();
  const m = String(cur.getMonth() + 1).padStart(2, "0");
  const d = String(cur.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * User-facing pre-check. Occupancy / tour triggers remain write-path authority.
 * Missing venue_capacity_rules is treated as max 1 (never skipped / unlimited).
 */
export async function checkAvailability(
  client: DbClient,
  venueId: string,
  opts: CheckAvailabilityOpts,
): Promise<AvailabilityStatus> {
  const rangeEnd = opts.type === "event"
    ? protectedEndDate(opts.date, opts.endDate)
    : opts.date;

  const { data: venueRow } = await client.from("venues")
    .select("timezone, tour_duration_minutes, allow_tours_during_booked_events, hold_blocks_availability, allow_simultaneous_public_availability")
    .eq("id", venueId)
    .maybeSingle<{
      timezone: string | null;
      tour_duration_minutes: number | null;
      allow_tours_during_booked_events: boolean | null;
      hold_blocks_availability: boolean | null;
      allow_simultaneous_public_availability: boolean | null;
    }>();
  const timezone = opts.timezone ?? venueRow?.timezone ?? null;
  await expireElapsedDateHolds(client, venueId);
  const tourDurationMinutes = venueRow?.tour_duration_minutes && venueRow.tour_duration_minutes > 0
    ? venueRow.tour_duration_minutes
    : 60;

  const blocksQuery = client.from("calendar_blocks")
    .select("title, type, start_date, end_date, is_all_day, start_time, end_time, recurrence_rule, recurrence_interval, recurrence_ends_on, recurrence_count, blocks_availability")
    .eq("venue_id", venueId)
    .or(`and(start_date.lte.${rangeEnd},end_date.gte.${opts.date},recurrence_rule.eq.none),and(recurrence_rule.neq.none,start_date.lte.${rangeEnd},or(recurrence_ends_on.is.null,recurrence_ends_on.gte.${opts.date}))`);

  const holdsQuery = client.from("date_holds").select("id, lead_id, space_id, hold_date, start_time, end_time")
    .eq("venue_id", venueId).eq("hold_date", opts.date).eq("status", "active")
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`);

  const rulesPromise = getCapacityRules(client, venueId);
  const spacesPromise = client.from("venue_spaces").select("id, is_active").eq("venue_id", venueId);

  const rulesForLook = await rulesPromise;
  const extraDays = opts.type === "event"
    ? Math.ceil(effectiveMinTurnaroundHours(rulesForLook) / 24)
    : 0;
  const eventLookStart = opts.type === "tour"
    ? shiftIsoDate(opts.date, -1)
    : shiftIsoDate(opts.date, extraDays > 0 ? -extraDays : 0);
  const eventLookEnd = opts.type === "tour"
    ? shiftIsoDate(opts.date, 1)
    : shiftIsoDate(rangeEnd, extraDays > 0 ? extraDays : 0);
  let eventsQuery = client.from("events")
    .select("id, name, status, event_date, event_end_date, space_id, setup_time, start_time, end_time, teardown_time, booked_at")
    .eq("venue_id", venueId)
    .not("status", "in", "(cancelled)")
    // Occupancy truth matches events_enforce_availability: only booked rows occupy.
    .not("booked_at", "is", null);
  eventsQuery = eventsQuery
    .lte("event_date", eventLookEnd)
    .or(`event_end_date.gte.${eventLookStart},and(event_end_date.is.null,event_date.gte.${eventLookStart})`);

  const dayStartIso = venueLocalToUtcIso(opts.date, "00:00", timezone);
  const dayStartMs = Date.parse(dayStartIso);
  const lookbehindIso = new Date(dayStartMs - 36 * 60 * 60 * 1000).toISOString();
  const lookaheadIso = new Date(dayStartMs + 36 * 60 * 60 * 1000).toISOString();
  const toursPromise = opts.type === "tour"
    ? client.from("tour_appointments")
      .select("id, lead_id, status, scheduled_at, duration_minutes")
      .eq("venue_id", venueId)
      .not("status", "eq", "cancelled")
      .gte("scheduled_at", lookbehindIso)
      .lte("scheduled_at", lookaheadIso)
    : Promise.resolve({ data: [] as unknown[] });

  // Tour Blocked Dates close event-date selection too (same authority as
  // _is_event_date_available). Load for tours and for event/preferred_date
  // prechecks; annual rows are matched in JS via tourExceptionCoversDate.
  const needsTourExceptions = opts.type === "tour" || opts.type === "event";
  const exceptionsPromise = needsTourExceptions
    ? client.from("tour_availability_exceptions")
      .select("label, start_date, end_date, recurrence_rule, floating_month, floating_weekday, floating_nth")
      .eq("venue_id", venueId)
    : Promise.resolve({ data: [] as unknown[] });

  const windowsPromise = opts.type === "tour"
    ? client.from("tour_availability_windows").select("day_of_week, start_time, end_time")
      .eq("venue_id", venueId)
    : Promise.resolve({ data: [] as unknown[] });

  const [blocksRes, holdsRes, rules, spacesRes, eventsRes, toursRes, exceptionsRes, windowsRes] = await Promise.all([
    blocksQuery,
    holdsQuery,
    rulesPromise,
    spacesPromise,
    eventsQuery,
    toursPromise,
    exceptionsPromise,
    windowsPromise,
  ]);

  const spaces = (spacesRes.data ?? []) as { id: string; is_active: boolean }[];
  const eventRows = (eventsRes.data ?? []) as {
    id: string; name: string | null; status: string;
    event_date: string; event_end_date: string | null; space_id: string | null;
    setup_time: string | null; start_time: string | null; end_time: string | null; teardown_time: string | null;
  }[];
  const eventSpaceMap = new Map<string, string[]>();
  const eventWindowMap = new Map<string, Array<{
    spaceId: string;
    startTime: string | null;
    endTime: string | null;
    scheduledDate: string | null;
  }>>();
  if (eventRows.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: assignRows } = await (client.from("event_space_assignments") as any)
      .select("event_id, space_id, start_time, end_time, scheduled_date")
      .eq("venue_id", venueId)
      .in("event_id", eventRows.map((e) => e.id));
    for (const row of (assignRows ?? []) as {
      event_id: string;
      space_id: string;
      start_time?: string | null;
      end_time?: string | null;
      scheduled_date?: string | null;
    }[]) {
      if (!row.event_id || !row.space_id) continue;
      const list = eventSpaceMap.get(row.event_id) ?? [];
      if (!list.includes(row.space_id)) list.push(row.space_id);
      eventSpaceMap.set(row.event_id, list);
      const timed = eventWindowMap.get(row.event_id) ?? [];
      timed.push({
        spaceId: row.space_id,
        startTime: row.start_time?.slice(0, 5) ?? null,
        endTime: row.end_time?.slice(0, 5) ?? null,
        scheduledDate: row.scheduled_date ?? null,
      });
      eventWindowMap.set(row.event_id, timed);
    }
  }
  const events = eventRows.map((e) => ({
    id: e.id,
    name: e.name ?? undefined,
    status: e.status,
    eventDate: e.event_date,
    eventEndDate: e.event_end_date,
    spaceId: e.space_id,
    spaceIds: eventSpaceMap.get(e.id) ?? (e.space_id ? [e.space_id] : []),
    windows: (eventWindowMap.get(e.id) ?? []).some((row) => row.startTime && row.endTime)
      ? eventWindowMap.get(e.id)
      : undefined,
    setupTime: e.setup_time,
    startTime: e.start_time,
    endTime: e.end_time,
    teardownTime: e.teardown_time,
  }));

  const holdRowsRaw = (holdsRes.data ?? []) as {
    id: string;
    lead_id: string | null;
    space_id: string | null;
    hold_date: string;
    start_time: string | null;
    end_time: string | null;
  }[];
  const holdSpaceMap = await loadHoldSpaceMap(client, venueId, holdRowsRaw.map((h) => h.id));
  const holdOccupancyRows = holdRowsRaw.map((h) => ({
    id: h.id,
    leadId: h.lead_id,
    holdDate: h.hold_date,
    startTime: h.start_time?.slice(0, 5) ?? null,
    endTime: h.end_time?.slice(0, 5) ?? null,
    spaceIds: holdSpaceIds({
      spaceIds: (holdSpaceMap.get(h.id) ?? []).map((s) => s.space_id),
      spaceId: h.space_id,
    }),
  }));

  const tours = ((toursRes.data ?? []) as {
    id: string; lead_id: string | null; status: string; scheduled_at: string; duration_minutes: number;
  }[]).map((t) => ({
    id: t.id,
    leadId: t.lead_id,
    status: t.status,
    scheduledAtMs: Date.parse(t.scheduled_at),
    durationMinutes: t.duration_minutes,
  }));

  const exceptionRows = ((exceptionsRes.data ?? []) as {
    label: string | null;
    start_date: string;
    end_date: string;
    recurrence_rule?: string | null;
    floating_month?: number | null;
    floating_weekday?: number | null;
    floating_nth?: number | null;
  }[]);
  const exceptionCheckDates: string[] = [];
  {
    let cursor = opts.date;
    const end = rangeEnd;
    for (let i = 0; i < 366; i += 1) {
      exceptionCheckDates.push(cursor);
      if (cursor >= end) break;
      cursor = shiftIsoDate(cursor, 1);
    }
  }
  let coveringExceptionLabel: string | undefined;
  for (const row of exceptionRows) {
    const recurrenceRule = normalizeTourBlockedRecurrence(row.recurrence_rule);
    const floatingRule =
      recurrenceRule === "annual_floating"
        ? {
            month: Number(row.floating_month),
            weekday: Number(row.floating_weekday) as 0 | 1 | 2 | 3 | 4 | 5 | 6,
            nth: Number(row.floating_nth) as 1 | 2 | 3 | 4 | -1,
          }
        : null;
    const covers = exceptionCheckDates.some((day) =>
      tourExceptionCoversDate(
        {
          startDate: row.start_date.slice(0, 10),
          endDate: row.end_date.slice(0, 10),
          recurrenceRule,
          floatingRule,
        },
        day,
      ),
    );
    if (covers) {
      coveringExceptionLabel = row.label ?? "";
      break;
    }
  }
  const tourWindows = ((windowsRes.data ?? []) as { day_of_week: number; start_time: string; end_time: string }[])
    .map((w) => ({
      dayOfWeek: w.day_of_week,
      startTime: w.start_time.slice(0, 5),
      endTime: w.end_time.slice(0, 5),
    }));
  const tourScheduledAtMs = opts.type === "tour" && opts.startTime
    ? Date.parse(venueLocalToUtcIso(opts.date, opts.startTime, timezone))
    : undefined;

  return buildAvailabilityConflicts(
    {
      date: opts.date,
      endDate: opts.endDate,
      startTime: opts.startTime,
      endTime: opts.endTime,
      setupTime: opts.setupTime,
      teardownTime: opts.teardownTime,
      spaceId: opts.spaceId,
      windows: opts.windows,
      type: opts.type,
      excludeId: opts.excludeId,
      purpose: opts.purpose,
      tourScheduledAtMs,
      tourDurationMinutes,
      timezone,
    },
    {
      calendarBlocks: ((blocksRes.data ?? []) as {
        title: string; type: string; start_date: string; end_date: string;
        is_all_day?: boolean | null; start_time?: string | null; end_time?: string | null;
        recurrence_rule?: string | null; recurrence_interval?: number | null;
        recurrence_ends_on?: string | null; recurrence_count?: number | null;
      }[]).map(mapCalendarBlockRow),
      holdCount: foreignHoldCount(
        holdRowsRaw.map((h) => ({ lead_id: h.lead_id })),
        opts.excludeLeadId,
      ),
      holds: holdOccupancyRows,
      excludeLeadId: opts.excludeLeadId,
      holdBlocksAvailability: venueRow?.hold_blocks_availability !== false,
      allowSimultaneousPublicAvailability: venueRow?.allow_simultaneous_public_availability === true,
      allowToursDuringBookedEvents: venueRow?.allow_tours_during_booked_events === true,
      rules,
      events,
      activeSpaceIds: spaces.filter((s) => s.is_active).map((s) => s.id),
      allSpaceIds: spaces.map((s) => s.id),
      tours,
      tourExceptionLabel: coveringExceptionLabel,
      tourWindows: opts.type === "tour" ? tourWindows : undefined,
    },
  );
}
