/**
 * Events application service. Server-only.
 */
import { occupancyFailureFromUnknown, calendarBlockFailureFromUnknown } from "@/lib/availability/event-occupancy";
import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import * as repo from "@/lib/events/repository";
import { recalculateEventTaskDueDates } from "@/lib/playbooks/service";
import type {
  CreateEventResult,
  EventActionResult,
  EventInput,
  EventStatus,
  EventWithDetails,
  TeamMemberInput,
  VenueEvent,
} from "@/lib/events/types";
import { validateEventInput, validateEventStatus, validateTeamMemberInput } from "@/lib/events/validation";
import { normalizeEventEndDate } from "@/lib/events/constants";
import { resolvePrimaryEventDate } from "@/lib/events/primary-event-date";
import { clientEventDateSyncPatch } from "@/lib/events/sync-client-event-date";
import { syncEventVendorAvailability } from "@/lib/vendor-availability/sync";
import { getCurrentUserRole, getCurrentVenue } from "@/lib/venue/service";

function occupancyActionFailure(err: unknown): EventActionResult | CreateEventResult | null {
  const fail = occupancyFailureFromUnknown(err);
  if (fail) {
    const errors = fail.code === "missing_space" || fail.code === "invalid_space" || fail.code === "no_spaces"
      ? { spaceId: fail.message }
      : undefined;
    return { ok: false, message: fail.message, code: fail.code, errors };
  }
  const blocked = calendarBlockFailureFromUnknown(err);
  if (blocked) return { ok: false, message: blocked.message };
  return null;
}

async function withVenue<T>(
  fn: (supabase: Awaited<ReturnType<typeof createClient>>, venueId: string) => Promise<T>,
): Promise<T | EventActionResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Session expired." };
  return fn(supabase, venue.id);
}

// ---- read -------------------------------------------------------------------

export async function getEvents(filters?: { q?: string; status?: string }): Promise<VenueEvent[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getEvents(await createClient(), venue.id, filters);
}

export async function getEvent(eventId: string): Promise<EventWithDetails | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  return repo.getEvent(await createClient(), venue.id, eventId);
}

/** Slim client_id lookup for /events/[id] → Booking redirect (not full getEvent). */
export async function getEventClientId(eventId: string): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  return repo.getEventClientId(await createClient(), venue.id, eventId);
}

export async function getEventIdForClient(clientId: string): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  return repo.getEventIdForClient(await createClient(), venue.id, clientId);
}

export async function listEventsForClient(clientId: string) {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.listEventsForClient(await createClient(), venue.id, clientId);
}

// ---- create -----------------------------------------------------------------

export async function createEvent(input: EventInput): Promise<CreateEventResult> {
  const errors = validateEventInput(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  if (!input.clientId) {
    return {
      ok: false,
      message: "An event is created when you book the relationship. Choose the client, then book.",
    };
  }
  const result = await withVenue(async (supabase, venueId) => {
    const { bookClient } = await import("@/lib/booking-journey/book-client");
    const booked = await bookClient(supabase, {
      venueId,
      clientId: input.clientId,
      source: "manual",
      spaceId: input.spaceId,
      event: {
        name: input.name,
        eventType: input.eventType,
        eventDate: input.eventDate,
        eventEndDate: input.eventEndDate,
        startTime: input.startTime,
        endTime: input.endTime,
        setupTime: input.setupTime,
        teardownTime: input.teardownTime,
        guestCount: input.guestCount,
      },
    });
    if (!booked.ok) return { ok: false, message: booked.message } as CreateEventResult;
    // book_relationship does not yet accept Guaranteed; persist it after create (B0).
    if ((input.guaranteedGuestCount ?? "").trim()) {
      await repo.updateEvent(supabase, venueId, booked.eventId, input);
    }
    let timelineWarning: string | undefined;
    if (input.spaceAssignments && input.spaceAssignments.length > 0) {
      const { replaceEventSpaceAssignments } = await import("@/lib/events/space-assignments");
      const venue = await getCurrentVenue();
      if (venue?.spaceOperatingMode === "multi") {
        const assigned = await replaceEventSpaceAssignments(booked.eventId, input.spaceAssignments);
        if (!assigned.ok) {
          return { ok: false, message: assigned.message } as CreateEventResult;
        }
        timelineWarning = assigned.timelineWarning;
      }
    }
    const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
    void enqueueGoogleCalendarSync(venueId, "event", booked.eventId, "upsert");
    if (timelineWarning) {
      return { ok: true, eventId: booked.eventId, timelineWarning } as CreateEventResult;
    }
    return { ok: true, eventId: booked.eventId } as CreateEventResult;
  });
  return result as CreateEventResult;
}

// ---- update -----------------------------------------------------------------

export async function updateEvent_(eventId: string, input: EventInput): Promise<EventActionResult> {
  const errors = validateEventInput(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const result = await withVenue(async (supabase, venueId) => {
    let timelineWarning: string | undefined;
    let flagWarning: string | undefined;
    let layoutSpaceWarning: string | undefined;
    const before = await repo.getEvent(supabase, venueId, eventId);
    try {
      await repo.updateEvent(supabase, venueId, eventId, input);
    } catch (err) {
      const fail = occupancyActionFailure(err);
      if (fail) return fail as EventActionResult;
      throw err;
    }
    // Narrow B2–B4 — when Guaranteed ?? Estimated changes, recalc bound EO lines
    // (flag-gated; never touches invoices). Surface a Save notice when blocked.
    let headcountNotice: string | undefined;
    if (before) {
      const { boundHeadcountForApply } = await import("@/lib/events/headcount");
      const nextEstimated = input.guestCount.trim() ? parseInt(input.guestCount, 10) : null;
      const nextGuaranteed = (input.guaranteedGuestCount ?? "").trim()
        ? parseInt(input.guaranteedGuestCount, 10)
        : null;
      const prevBound = boundHeadcountForApply(before.guestCount, before.guaranteedGuestCount);
      const nextBound = boundHeadcountForApply(nextEstimated, nextGuaranteed);
      if (prevBound !== nextBound) {
        const {
          recalculateBoundEventOrderLinesForEvent,
          venueNoticeForHeadcountSkip,
        } = await import("@/lib/events/headcount-recalc");
        const recalc = await recalculateBoundEventOrderLinesForEvent(
          supabase,
          venueId,
          eventId,
          nextEstimated,
          nextGuaranteed,
        );
        const notice = venueNoticeForHeadcountSkip(recalc.skippedReason);
        if (notice) headcountNotice = notice;
        else if (recalc.reopened) {
          headcountNotice =
            "Guest count saved. Live Event Order quantities updated — send the updated copy to the couple.";
        }
      }
    }
    let reconciledViaAssignments = false;
    if (input.spaceAssignments !== undefined) {
      const venue = await getCurrentVenue();
      if (venue?.spaceOperatingMode === "multi") {
        const {
          getEventSpaceAssignments,
          replaceEventSpaceAssignments,
        } = await import("@/lib/events/space-assignments");
        const { preserveOmittedComponentScheduleFields } = await import(
          "@/lib/venue-spaces/assignments"
        );
        // Edit-event (and any partial assignment payload) must not null out
        // component dates/times that the caller did not include.
        const existingAssignments = await getEventSpaceAssignments(eventId);
        const assignments = preserveOmittedComponentScheduleFields(
          input.spaceAssignments,
          existingAssignments,
        );
        const assigned = await replaceEventSpaceAssignments(eventId, assignments);
        if (!assigned.ok) return { ok: false, message: assigned.message };
        if (assigned.timelineWarning) timelineWarning = assigned.timelineWarning;
        if (assigned.flagWarning) flagWarning = assigned.flagWarning;
        if (assigned.layoutSpaceWarning) layoutSpaceWarning = assigned.layoutSpaceWarning;
        reconciledViaAssignments = true;
      }
    }
    // Phase 5 — primary space_id change when assignments path did not run.
    if (
      !reconciledViaAssignments
      && before
      && (before.spaceId ?? null) !== (input.spaceId?.trim() || null)
    ) {
      try {
        const { reconcileT1BookingRoomFlags } = await import(
          "@/lib/floor-plans/review-flag-service"
        );
        const flags = await reconcileT1BookingRoomFlags(eventId, {
          previousBookingRoomSet: before.spaceId ? [before.spaceId] : [],
        });
        if (flags.ok && flags.flagWarning) flagWarning = flags.flagWarning;
      } catch (err) {
        const detail = err instanceof Error ? err.message : "unknown";
        console.error("[updateEvent_] review flag reconcile failed", { eventId, detail });
        flagWarning =
          "Rooms were saved, but layout review flags could not be updated. Refresh and try again, or contact support if this continues.";
      }
    }
    await repo.insertEventActivity(supabase, venueId, eventId, "event_updated", "Event details updated");

    const nextEnd = normalizeEventEndDate(input.eventDate, input.eventEndDate);

    // Keep clients.event_date synchronized with the authoritative event date.
    // Clients list Past / All Bookings split still reads the client copy.
    if (before) {
      const clientDatePatch = clientEventDateSyncPatch({
        clientId: before.clientId,
        eventStatus: before.status,
        previousEventDate: before.eventDate,
        previousEventEndDate: before.eventEndDate,
        nextEventDate: input.eventDate,
        nextEventEndDate: nextEnd,
      });
      if (clientDatePatch) {
        await repo.syncClientEventDate(
          supabase,
          venueId,
          clientDatePatch.clientId,
          clientDatePatch.eventDate,
          clientDatePatch.endDate,
        );
      }
    }

    // Product Decisions (2026-07-08) + primary-date model: relative planning
    // due dates track the general planning anchor (primary when set; else
    // start). Locked / activity-specific dates are not rewritten here.
    if (before) {
      const nextEndForPrimary = normalizeEventEndDate(input.eventDate, input.eventEndDate || null);
      const prevPrimary = resolvePrimaryEventDate({
        eventDate: before.eventDate,
        eventEndDate: before.eventEndDate,
        primaryEventDate: before.primaryEventDate,
      }).anchorDate;
      const nextPrimary = resolvePrimaryEventDate({
        eventDate: input.eventDate,
        eventEndDate: nextEndForPrimary,
        primaryEventDate: (input.primaryEventDate ?? "").trim() || null,
      }).anchorDate;
      if (prevPrimary && nextPrimary && prevPrimary !== nextPrimary) {
        await recalculateEventTaskDueDates(eventId, nextPrimary);
      }
    }

    // Move Booked availability when the secured event date range (or name) changes.
    if (
      before &&
      (before.eventDate !== input.eventDate
        || before.eventEndDate !== nextEnd
        || before.name !== input.name.trim())
    ) {
      await syncEventVendorAvailability(eventId, {
        eventDate:    input.eventDate,
        eventEndDate: nextEnd,
        eventName:    input.name.trim(),
        status:       before.status,
      });
    }

    // P1c — event save succeeds independently of timeline recalculation.
    // Return a review hint when wedding dates or Day-of start changed.
    const prevStart = before?.startTime?.slice(0, 5) ?? null;
    const nextStart = input.startTime?.slice(0, 5) || null;
    const dateChanged = Boolean(
      before
      && (before.eventDate !== input.eventDate || (before.eventEndDate ?? null) !== (nextEnd ?? null)),
    );
    const startChanged = Boolean(before && prevStart !== nextStart);
    const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
    void enqueueGoogleCalendarSync(venueId, "event", eventId, "upsert");

    if (before && (dateChanged || startChanged)) {
      return {
        ok: true,
        timingRecalc: {
          dateChanged,
          startChanged,
          previousEventDate: before.eventDate,
          previousEventEndDate: before.eventEndDate ?? null,
          previousStartTime: prevStart,
        },
        timelineWarning,
        flagWarning,
        layoutSpaceWarning,
        headcountNotice,
      } as EventActionResult;
    }

    return { ok: true, timelineWarning, flagWarning, layoutSpaceWarning, headcountNotice } as EventActionResult;
  });
  return result as EventActionResult;
}

export async function updateEventStatus_(eventId: string, status: string): Promise<EventActionResult> {
  if (!validateEventStatus(status)) return { ok: false, message: `"${status}" is not a valid status.` };
  const result = await withVenue(async (supabase, venueId) => {
    const before = await repo.getEvent(supabase, venueId, eventId);
    if (status === "cancelled") {
      const { data, error } = await supabase.rpc("cancel_booked_event_relationship", {
        p_venue_id: venueId,
        p_event_id: eventId,
      });
      if (error) {
        const fail = occupancyActionFailure(error);
        if (fail) return fail as EventActionResult;
        throw error;
      }
      const row = data as { ok?: boolean; message?: string } | null;
      if (row && row.ok === false) {
        return { ok: false, message: row.message ?? "This event could not be cancelled." } as EventActionResult;
      }
      if (before && before.status !== status) {
        await syncEventVendorAvailability(eventId, {
          eventDate:    before.eventDate,
          eventEndDate: before.eventEndDate,
          eventName:    before.name,
          status,
        });
      }
      const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
      void enqueueGoogleCalendarSync(venueId, "event", eventId, "delete");
      return { ok: true } as EventActionResult;
    }
    try {
      await repo.updateEventStatus(supabase, venueId, eventId, status as EventStatus);
    } catch (err) {
      const fail = occupancyActionFailure(err);
      if (fail) return fail as EventActionResult;
      throw err;
    }
    // Restoring a cancelled event re-books occupancy. Do NOT stamp booked_at
    // here — status changes are not the booking commitment moment.
    if (before && before.status !== status) {
      await syncEventVendorAvailability(eventId, {
        eventDate:    before.eventDate,
        eventEndDate: before.eventEndDate,
        eventName:    before.name,
        status,
      });
    }
    const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
    void enqueueGoogleCalendarSync(venueId, "event", eventId, "upsert");
    return { ok: true } as EventActionResult;
  });
  return result as EventActionResult;
}

/**
 * Owner/Manager correction of the booking commitment date (payment timing "At booking").
 * Never rewrites existing payment schedule due dates — those stay concrete until
 * the venue explicitly regenerates or edits lines.
 */
export async function updateEventBookedAt_(
  eventId: string,
  bookedAt: string,
): Promise<EventActionResult> {
  const date = bookedAt.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ok: false, errors: { bookedAt: "Enter a valid booking date." } };
  }
  const result = await withVenue(async (supabase, venueId) => {
    const role = await getCurrentUserRole();
    if (role !== "owner" && role !== "manager") {
      return { ok: false, message: "Only an Owner or Manager can set or correct the booking date." } as EventActionResult;
    }
    const before = await repo.getEvent(supabase, venueId, eventId);
    if (!before) return { ok: false, message: "Event not found." } as EventActionResult;
    await repo.setEventBookedAt(supabase, venueId, eventId, date);
    await repo.insertEventActivity(
      supabase, venueId, eventId, "event_updated",
      "Booking date updated",
      before.bookedAt
        ? `Booking date corrected to ${date}. Existing payment due dates were not changed.`
        : `Booking date set to ${date}. Existing payment due dates were not changed.`,
    );
    return { ok: true } as EventActionResult;
  });
  return result as EventActionResult;
}

// ---- notes ------------------------------------------------------------------

export async function addEventNote(eventId: string, body: string): Promise<EventActionResult> {
  if (!body.trim()) return { ok: false, message: "Note cannot be empty." };
  const result = await withVenue(async (supabase, venueId) => {
    await repo.insertEventNote(supabase, venueId, eventId, body);
    await repo.insertEventActivity(supabase, venueId, eventId, "note_added", "Note added");
    return { ok: true } as EventActionResult;
  });
  return result as EventActionResult;
}

export async function updateEventNote_(noteId: string, eventId: string, body: string): Promise<EventActionResult> {
  if (!body.trim()) return { ok: false, message: "Note cannot be empty." };
  const result = await withVenue(async (supabase, venueId) => {
    await repo.updateEventNote(supabase, venueId, noteId, body);
    await repo.insertEventActivity(supabase, venueId, eventId, "note_updated", "Note edited");
    return { ok: true } as EventActionResult;
  });
  return result as EventActionResult;
}

export async function deleteEventNote_(noteId: string): Promise<EventActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const deleted = await repo.deleteEventNote(supabase, venueId, noteId);
    if (!deleted.ok) return { ok: false, message: deleted.message } as EventActionResult;
    return { ok: true } as EventActionResult;
  });
  return result as EventActionResult;
}

// ---- team -------------------------------------------------------------------

export async function addTeamMember(eventId: string, input: TeamMemberInput): Promise<EventActionResult> {
  const errors = validateTeamMemberInput(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors, message: errors.fullName };
  const result = await withVenue(async (supabase, venueId) => {
    const member = await repo.insertTeamMember(supabase, venueId, eventId, input);
    await repo.insertEventActivity(supabase, venueId, eventId, "team_updated",
      `Team member added: ${member.fullName}${input.role ? ` (${input.role})` : ""}`);
    return { ok: true } as EventActionResult;
  });
  return result as EventActionResult;
}

export async function removeTeamMember(memberId: string, memberName: string, eventId: string): Promise<EventActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const deleted = await repo.deleteTeamMember(supabase, venueId, memberId);
    if (!deleted.ok) {
      return { ok: false, message: deleted.message } as EventActionResult;
    }
    await repo.insertEventActivity(supabase, venueId, eventId, "team_updated", `Team member removed: ${memberName}`);
    return { ok: true } as EventActionResult;
  });
  return result as EventActionResult;
}

export async function setEventAssignedStaff(
  eventId: string,
  staffId: string | null,
): Promise<EventActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const { persistEventStaffAssignment } = await import("@/lib/team/staff-assignment");
    const saved = await persistEventStaffAssignment(supabase, venueId, eventId, staffId);
    if (!saved.ok) return { ok: false, message: saved.message } as EventActionResult;
    return { ok: true } as EventActionResult;
  });
  return result as EventActionResult;
}
