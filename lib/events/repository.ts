/**
 * Events data access layer. Server-only.
 */
import { createClient } from "@/integrations/supabase/server";
import type {
  EventActivity,
  EventInput,
  EventNote,
  EventStatus,
  EventTeamMember,
  EventWithDetails,
  TeamMemberInput,
  VenueEvent,
} from "@/lib/events/types";

import { OccupancyWriteError, occupancyFailureFromUnknown, CalendarBlockWriteError, calendarBlockFailureFromUnknown } from "@/lib/availability/event-occupancy";
import { getFloorPlansByEvent } from "@/lib/floor-plans/repository";
import { getTimelineEntries } from "@/lib/timeline/repository";
import { getEventVendorAssignments } from "@/lib/vendors/repository";
import type { EventVendorRemovalRequest } from "@/lib/vendor-removal-requests/types";

type DbClient = Awaited<ReturnType<typeof createClient>>;

type RemovalRequestRow = {
  id: string;
  venue_id: string;
  event_id: string;
  vendor_id: string;
  assignment_id: string | null;
  requested_by: "couple" | "vendor";
  reason: string | null;
  status: "pending" | "approved" | "dismissed";
  created_at: string;
  resolved_at: string | null;
};

function mapRemovalRequest(r: RemovalRequestRow): EventVendorRemovalRequest {
  return {
    id: r.id,
    venueId: r.venue_id,
    eventId: r.event_id,
    vendorId: r.vendor_id,
    assignmentId: r.assignment_id,
    requestedBy: r.requested_by,
    reason: r.reason,
    status: r.status,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
  };
}
// ---- row types --------------------------------------------------------------

type EventRow = {
  id: string; venue_id: string; client_id: string | null; space_id: string | null;
  status: EventStatus; name: string; event_type: string | null;
  event_date: string; event_end_date: string | null;
  primary_event_date?: string | null;
  start_time: string | null; end_time: string | null;
  setup_time: string | null; teardown_time: string | null;
  guest_count: number | null;
  guaranteed_guest_count?: number | null;
  assigned_staff_id?: string | null; created_at: string; updated_at: string;
  booked_at: string | null;
  operational_floor_plan_id: string | null;
  couple_selected_floor_plan_id: string | null;
  couple_preference_status?: string | null;
  couple_approved_floor_plan_id?: string | null;
  seating_in_use_floor_plan_id?: string | null;
  external_ceremony_location?: string | null;
  external_reception_location?: string | null;
  // embedded client name from join
  clients?: { first_name: string; last_name: string; partner_first_name: string | null; partner_last_name: string | null } | null;
};
type NoteRow   = { id: string; venue_id: string; event_id: string; body: string; created_at: string; updated_at: string; };
type TeamRow   = { id: string; venue_id: string; event_id: string; full_name: string; role: string | null; phone: string | null; created_at: string; };
type ActRow    = { id: string; venue_id: string; event_id: string; type: string; title: string; description: string | null; created_at: string; };

function mapEvent(r: EventRow): VenueEvent {
  return {
    id: r.id, venueId: r.venue_id, clientId: r.client_id, spaceId: r.space_id,
    status: r.status, name: r.name, eventType: r.event_type,
    eventDate: r.event_date,
    eventEndDate: r.event_end_date && r.event_end_date !== r.event_date ? r.event_end_date : null,
    primaryEventDate: r.primary_event_date ?? null,
    startTime: r.start_time, endTime: r.end_time,
    setupTime: r.setup_time, teardownTime: r.teardown_time,
    guestCount: r.guest_count,
    guaranteedGuestCount: r.guaranteed_guest_count ?? null,
    assignedStaffId: r.assigned_staff_id ?? null,
    bookedAt: r.booked_at ?? null,
    operationalFloorPlanId: r.operational_floor_plan_id ?? null,
    coupleSelectedFloorPlanId: r.couple_selected_floor_plan_id ?? null,
    couplePreferenceStatus: r.couple_preference_status ?? null,
    coupleApprovedFloorPlanId: r.couple_approved_floor_plan_id ?? null,
    seatingInUseFloorPlanId: r.seating_in_use_floor_plan_id ?? null,
    externalCeremonyLocation: r.external_ceremony_location?.trim() || null,
    externalReceptionLocation: r.external_reception_location?.trim() || null,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function clientNameFromRow(r: EventRow): string | null {
  if (!r.clients) return null;
  const c = r.clients;
  const primary = [c.first_name, c.last_name].filter(Boolean).join(" ");
  const partner = c.partner_first_name || c.partner_last_name
    ? [c.partner_first_name, c.partner_last_name].filter(Boolean).join(" ")
    : null;
  return partner ? `${primary} & ${partner}` : primary;
}

const mapNote = (r: NoteRow): EventNote => ({ id: r.id, venueId: r.venue_id, eventId: r.event_id, body: r.body, createdAt: r.created_at, updatedAt: r.updated_at });
const mapTeam = (r: TeamRow): EventTeamMember => ({ id: r.id, venueId: r.venue_id, eventId: r.event_id, fullName: r.full_name, role: r.role, phone: r.phone, createdAt: r.created_at });
const mapAct  = (r: ActRow):  EventActivity    => ({ id: r.id, venueId: r.venue_id, eventId: r.event_id, type: r.type, title: r.title, description: r.description, createdAt: r.created_at });

// ---- queries ----------------------------------------------------------------

export async function getEvents(client: DbClient, venueId: string, filters?: { q?: string; status?: string }): Promise<VenueEvent[]> {
  let q = client.from("events").select("*").eq("venue_id", venueId);
  if (filters?.status) q = q.eq("status", filters.status);
  if (filters?.q) q = q.ilike("name", `%${filters.q}%`);
  const { data, error } = await q.order("event_date", { ascending: true });
  if (error) throw error;
  return (data as EventRow[]).map(mapEvent);
}

export async function getEvent(client: DbClient, venueId: string, eventId: string): Promise<EventWithDetails | null> {
  const [evRes, nRes, tRes, aRes, timeline, vendorAssignments, floorPlans, gcsRes, gccRes, removalRes] = await Promise.all([
    client.from("events")
      .select("*, clients(first_name, last_name, partner_first_name, partner_last_name)")
      .eq("id", eventId).eq("venue_id", venueId).maybeSingle<EventRow>(),
    client.from("event_notes").select("*").eq("event_id", eventId).order("created_at", { ascending: false }),
    client.from("event_team").select("*").eq("event_id", eventId).order("created_at", { ascending: true }),
    client.from("event_activities").select("*").eq("event_id", eventId).order("created_at", { ascending: false }),
    getTimelineEntries(client, venueId, eventId),
    getEventVendorAssignments(client, venueId, eventId),
    getFloorPlansByEvent(client, venueId, eventId),
    // Commitment Lifecycle Architecture §9 — latest Guest Count Submission,
    // shown distinctly from a coordinator's own manual guest_count entry.
    client.rpc("get_latest_guest_count_submission", { p_venue_id: venueId, p_event_id: eventId }),
    client.rpc("get_pending_guest_count_change_request", { p_venue_id: venueId, p_event_id: eventId }),
    client
      .from("event_vendor_removal_requests")
      .select("*")
      .eq("event_id", eventId)
      .eq("venue_id", venueId)
      .eq("status", "pending")
      .order("created_at", { ascending: true }),
  ]);
  if (evRes.error) throw evRes.error;
  if (nRes.error) throw nRes.error;
  if (tRes.error) throw tRes.error;
  if (aRes.error) throw aRes.error;
  if (!evRes.data) return null;

  const pendingByAssignment = new Map<string, EventVendorRemovalRequest[]>();
  for (const raw of (removalRes.data ?? []) as RemovalRequestRow[]) {
    const req = mapRemovalRequest(raw);
    if (!req.assignmentId) continue;
    const list = pendingByAssignment.get(req.assignmentId) ?? [];
    list.push(req);
    pendingByAssignment.set(req.assignmentId, list);
  }

  return {
    ...mapEvent(evRes.data),
    clientName: clientNameFromRow(evRes.data),
    notes: (nRes.data as NoteRow[]).map(mapNote),
    team: (tRes.data as TeamRow[]).map(mapTeam),
    activities: (aRes.data as ActRow[]).map(mapAct),
    timeline,
    vendorAssignments: vendorAssignments.map((a) => ({
      ...a,
      pendingRemovalRequests: pendingByAssignment.get(a.id) ?? [],
    })),
    floorPlans,
    guestCountSubmission: (gcsRes.data as { count: number; submittedAt: string } | null) ?? null,
    pendingGuestCountChange:
      (gccRes.data as {
        id: string;
        count: number;
        reason: string | null;
        requestedAt: string;
      } | null) ?? null,
  };
}

/** Events for one client. Multiple booked/historical events are allowed. */
export async function listEventsForClient(
  client: DbClient,
  venueId: string,
  clientId: string,
): Promise<Array<{ id: string; eventDate: string | null; status: string; name: string }>> {
  const { data, error } = await client.from("events")
    .select("id, event_date, status, name")
    .eq("venue_id", venueId)
    .eq("client_id", clientId)
    .neq("status", "cancelled")
    .order("event_date", { ascending: true });
  if (error) throw error;
  return ((data ?? []) as Array<{ id: string; event_date: string | null; status: string; name: string }>).map((row) => ({
    id: row.id,
    eventDate: row.event_date,
    status: row.status,
    name: row.name,
  }));
}

/** First linked event — never maybeSingle, because a client may have several. */
export async function getEventIdForClient(client: DbClient, venueId: string, clientId: string): Promise<string | null> {
  const { data } = await client.from("events").select("id")
    .eq("venue_id", venueId).eq("client_id", clientId)
    .or("booked_at.not.is.null,status.neq.draft")
    .order("event_date", { ascending: true })
    .limit(1)
    .maybeSingle<{ id: string }>();
  return data?.id ?? null;
}

/**
 * Booking redirect only needs client_id. Do not call full getEvent (notes,
 * timeline, vendors, floor plans, …) on the /events/[id] hop — that payload
 * is loaded again on the Booking workspace and contended Fancy navigations.
 */
export async function getEventClientId(
  client: DbClient,
  venueId: string,
  eventId: string,
): Promise<string | null> {
  const { data, error } = await client
    .from("events")
    .select("client_id")
    .eq("id", eventId)
    .eq("venue_id", venueId)
    .maybeSingle<{ client_id: string | null }>();
  if (error) throw error;
  return data?.client_id ?? null;
}

// ---- mutations --------------------------------------------------------------

function toEventRow(venueId: string, input: EventInput): Record<string, unknown> {
  const end = input.eventEndDate.trim();
  const multi = Boolean(end && end !== input.eventDate);
  const primary = (input.primaryEventDate ?? "").trim();
  return {
    venue_id: venueId,
    client_id: input.clientId || null,
    space_id: input.spaceId || null,
    name: input.name.trim(),
    event_type: input.eventType || null,
    event_date: input.eventDate,
    event_end_date: multi ? end : null,
    // Single-day: store primary = start. Multi-day: only persist when explicitly set.
    primary_event_date: multi
      ? (primary || null)
      : (input.eventDate || null),
    start_time: input.startTime || null,
    end_time: input.endTime || null,
    setup_time: input.setupTime || null,
    teardown_time: input.teardownTime || null,
    guest_count: input.guestCount.trim() ? parseInt(input.guestCount, 10) : null,
    guaranteed_guest_count: (input.guaranteedGuestCount ?? "").trim()
      ? parseInt(input.guaranteedGuestCount, 10)
      : null,
    external_ceremony_location: input.externalCeremonyLocation?.trim() || null,
    external_reception_location: input.externalReceptionLocation?.trim() || null,
  };
}

function throwIfOccupancyDenied(error: unknown): never | void {
  const fail = occupancyFailureFromUnknown(error);
  if (fail) throw new OccupancyWriteError(fail.code, fail.message);
  const blocked = calendarBlockFailureFromUnknown(error);
  if (blocked) throw new CalendarBlockWriteError(blocked.message);
}

export async function insertEvent(
  client: DbClient,
  venueId: string,
  input: EventInput,
  opts?: { status?: EventStatus; bookedAt?: string | null },
): Promise<string> {
  const row = toEventRow(venueId, input);
  if (opts?.status) row.status = opts.status;
  if (opts?.bookedAt) row.booked_at = opts.bookedAt;
  const { data, error } = await client.from("events")
    .insert(row)
    .select("id").single<{ id: string }>();
  if (error) {
    throwIfOccupancyDenied(error);
    throw error;
  }
  return data.id;
}

/**
 * Source booking date for an imported Event.
 * Null provenance means the original date is unknown. Does not write booked_at.
 */
export async function stampOriginalBookingDate(
  client: DbClient,
  venueId: string,
  eventId: string,
  originalBookedOn: string | null,
): Promise<void> {
  const patch = originalBookedOn
    ? { original_booked_on: originalBookedOn, original_booking_provenance: "source" }
    : { original_booked_on: null, original_booking_provenance: null };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("events") as any).update(patch).eq("id", eventId).eq("venue_id", venueId);
  if (error) throw error;
}

export async function updateEvent(client: DbClient, venueId: string, eventId: string, input: EventInput): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("events") as any)
    .update(toEventRow(venueId, input)).eq("id", eventId).eq("venue_id", venueId);
  if (error) {
    throwIfOccupancyDenied(error);
    throw error;
  }
}

/**
 * Synchronized representation of the event date on the client row.
 * Only event_date / end_date — never status, booked_at, or lifecycle fields.
 */
export async function syncClientEventDate(
  client: DbClient,
  venueId: string,
  clientId: string,
  eventDate: string,
  endDate: string | null,
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("clients") as any)
    .update({
      event_date: eventDate,
      end_date: endDate && endDate !== eventDate ? endDate : null,
    })
    .eq("id", clientId)
    .eq("venue_id", venueId);
  if (error) throw error;
}

export async function updateEventStatus(client: DbClient, venueId: string, eventId: string, status: EventStatus): Promise<void> {
  const { error } = await client.from("events").update({ status }).eq("id", eventId).eq("venue_id", venueId);
  if (error) {
    throwIfOccupancyDenied(error);
    throw error;
  }
}

/**
 * Stamp events.booked_at once — the system-of-record for "At booking" payment timing.
 * Never overwrites an existing booked_at. Returns the effective booking date.
 */
export async function ensureEventBookedAt(
  client: DbClient,
  venueId: string,
  eventId: string,
  bookedAt: string,
): Promise<string> {
  const date = bookedAt.trim().slice(0, 10);
  const { data: existing } = await client.from("events")
    .select("booked_at").eq("id", eventId).eq("venue_id", venueId)
    .maybeSingle<{ booked_at: string | null }>();
  if (existing?.booked_at) return existing.booked_at;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("events") as any)
    .update({ booked_at: date }).eq("id", eventId).eq("venue_id", venueId).is("booked_at", null);
  if (error) throw error;
  return date;
}

/**
 * Owner/Manager set or correct booked_at. Does not touch payment_line_items.
 */
export async function setEventBookedAt(
  client: DbClient,
  venueId: string,
  eventId: string,
  bookedAt: string,
): Promise<void> {
  const date = bookedAt.trim().slice(0, 10);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("events") as any)
    .update({ booked_at: date }).eq("id", eventId).eq("venue_id", venueId);
  if (error) throw error;
}

export async function getEventTimingAnchors(
  client: DbClient,
  venueId: string,
  eventId: string,
): Promise<{ eventDate: string | null; bookedAt: string | null } | null> {
  const { data } = await client.from("events")
    .select("event_date, booked_at")
    .eq("id", eventId).eq("venue_id", venueId)
    .maybeSingle<{ event_date: string; booked_at: string | null }>();
  if (!data) return null;
  return { eventDate: data.event_date ?? null, bookedAt: data.booked_at ?? null };
}

// ---- notes ------------------------------------------------------------------
export async function insertEventNote(client: DbClient, venueId: string, eventId: string, body: string): Promise<EventNote> {
  const { data, error } = await client.from("event_notes")
    .insert({ venue_id: venueId, event_id: eventId, body: body.trim() })
    .select().single<NoteRow>();
  if (error) throw error;
  return mapNote(data);
}

export async function updateEventNote(client: DbClient, venueId: string, noteId: string, body: string): Promise<void> {
  const { error } = await client.from("event_notes").update({ body: body.trim() }).eq("id", noteId).eq("venue_id", venueId);
  if (error) throw error;
}

export async function deleteEventNote(
  client: DbClient,
  venueId: string,
  noteId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data, error } = await client
    .from("event_notes")
    .delete()
    .eq("id", noteId)
    .eq("venue_id", venueId)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    return { ok: false, message: "Could not delete this note." };
  }
  return { ok: true };
}

// ---- team -------------------------------------------------------------------
export async function insertTeamMember(client: DbClient, venueId: string, eventId: string, input: TeamMemberInput): Promise<EventTeamMember> {
  const { data, error } = await client.from("event_team")
    .insert({ venue_id: venueId, event_id: eventId, full_name: input.fullName.trim(), role: input.role.trim() || null, phone: input.phone.trim() || null })
    .select().single<TeamRow>();
  if (error) throw error;
  return mapTeam(data);
}

export async function deleteTeamMember(
  client: DbClient,
  venueId: string,
  memberId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data, error } = await client
    .from("event_team")
    .delete()
    .eq("id", memberId)
    .eq("venue_id", venueId)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    return { ok: false, message: "Could not remove this team member." };
  }
  return { ok: true };
}

// ---- activities -------------------------------------------------------------
export async function insertEventActivity(client: DbClient, venueId: string, eventId: string, type: string, title: string, description?: string): Promise<void> {
  const { error } = await client.from("event_activities")
    .insert({ venue_id: venueId, event_id: eventId, type, title, description: description ?? null });
  if (error) throw error;
}
