/**
 * Events domain types (Sprint 11 — Events module).
 *
 * An Event is the operational unit: the specific occasion taking place at the
 * venue. It is distinct from the Client (couple relationship) and Lead
 * (pre-booking). Vendors, timelines, and floor plans will attach to Events in
 * future sprints.
 *
 * Named VenueEvent to avoid conflict with the DOM Event type.
 */

import type { OccupancyCode } from "@/lib/availability/event-occupancy";

export type EventStatus =
  | "draft"
  | "confirmed"
  | "in_progress"
  | "complete"
  | "cancelled";

export type VenueEvent = {
  id: string;
  venueId: string;
  clientId: string | null;
  spaceId: string | null;     // nullable FK to venue_spaces (Sprint 20)
  status: EventStatus;
  name: string;
  eventType: string | null;
  eventDate: string; // ISO "YYYY-MM-DD" (reservation start)
  /** Inclusive end day; null = single-day (same as eventDate). */
  eventEndDate: string | null;
  /**
   * Venue-designated primary celebration date (countdowns / relative defaults).
   * Null until set on multi-day events — never infer from start/end.
   */
  primaryEventDate: string | null;
  startTime: string | null;   // "HH:MM"
  endTime: string | null;
  setupTime: string | null;
  teardownTime: string | null;
  /** Estimated guest count (`events.guest_count`). */
  guestCount: number | null;
  /** Optional Guaranteed guest count (`events.guaranteed_guest_count`). */
  guaranteedGuestCount: number | null;
  /** Operational owner. Null or omitted until the venue assigns someone. */
  assignedStaffId?: string | null;
  /**
   * Calendar date the booking commitment was made (payment timing "At booking").
   * Distinct from eventDate (celebration day) and createdAt (row insert).
   * Null until stamped at a real booking moment — never invent from createdAt.
   */
  bookedAt: string | null;
  /** Phase 1 — durable venue-controlled operational Floor Plan for this event. */
  operationalFloorPlanId: string | null;
  /** Phase 2 — couple-selected event floor plan (independent of operational). */
  coupleSelectedFloorPlanId: string | null;
  /** Phase 2 — preference lifecycle for coupleSelectedFloorPlanId. */
  couplePreferenceStatus?: string | null;
  /** Phase 2 — last approved preference (preserved across decline/defer/withdraw/supersede). */
  coupleApprovedFloorPlanId?: string | null;
  /** Phase 2 — explicit seating-in-use designation (C1). */
  seatingInUseFloorPlanId?: string | null;
  /** Post-book ceremony location outside the venue. Null until set. */
  externalCeremonyLocation: string | null;
  /** Post-book reception location outside the venue. Null until set. */
  externalReceptionLocation: string | null;
  createdAt: string;
  updatedAt: string;
};

export type EventNote = {
  id: string;
  venueId: string;
  eventId: string;
  body: string;
  createdAt: string;
  updatedAt: string;
};

export type EventTeamMember = {
  id: string;
  venueId: string;
  eventId: string;
  fullName: string;
  role: string | null;
  phone: string | null;
  createdAt: string;
};

export type EventActivity = {
  id: string;
  venueId: string;
  eventId: string;
  type: string;
  title: string;
  description: string | null;
  createdAt: string;
};

/** Event with all related data for the detail page. */
export type EventWithDetails = VenueEvent & {
  clientName: string | null; // embedded from client join
  notes: EventNote[];
  team: EventTeamMember[];
  activities: EventActivity[];
  timeline: import("@/lib/timeline/types").TimelineEntry[];
  vendorAssignments: import("@/lib/vendors/types").EventVendorAssignment[];
  // A booking may hold many floor plans (Booking Floor Plan Workspace task) —
  // metadata only here; the editor/print pages fetch a single plan's objects
  // by its own id via getFloorPlan().
  floorPlans: import("@/lib/floor-plans/types").FloorPlan[];
  // Commitment Lifecycle Architecture §9 — the couple's most recent
  // Guest Count Submission, distinct from guestCount above (which reflects
  // whichever write, coordinator or couple, happened most recently).
  guestCountSubmission: { count: number; submittedAt: string } | null;
  /** Pending couple-requested count change awaiting venue approve/deny. */
  pendingGuestCountChange: {
    id: string;
    count: number;
    reason: string | null;
    requestedAt: string;
  } | null;
};

/** Form model for create and edit. */
export type EventInput = {
  name: string;
  eventType: string;
  eventDate: string;
  /** Inclusive end day; empty = single-day. */
  eventEndDate: string;
  /** Primary celebration date; empty = unset (single-day uses start). */
  primaryEventDate: string;
  startTime: string;
  endTime: string;
  setupTime: string;
  teardownTime: string;
  guestCount: string;
  /** Optional Guaranteed; empty string = unset. */
  guaranteedGuestCount: string;
  clientId: string;
  spaceId: string;   // empty string = no space assigned
  externalCeremonyLocation?: string;
  externalReceptionLocation?: string;
  /**
   * Multi-space use → physical space rows. Undefined = leave existing
   * assignments untouched on update; [] clears. Single-space venues ignore.
   */
  spaceAssignments?: import("@/lib/venue-spaces/assignments").EventSpaceAssignmentInput[];
};

export type TeamMemberInput = {
  fullName: string;
  role: string;
  phone: string;
};

export type EventErrors = Record<string, string>;

/** P1c — after Edit Event save, offer working-timeline review when dates/start changed. */
export type EventTimingRecalcHint = {
  dateChanged: boolean;
  startChanged: boolean;
  previousEventDate: string;
  previousEventEndDate: string | null;
  previousStartTime: string | null;
};

export type EventActionResult =
  | {
      ok: true;
      timingRecalc?: EventTimingRecalcHint;
      timelineWarning?: string;
      flagWarning?: string;
      layoutSpaceWarning?: string;
      /** Narrow B armor — Save notice when headcount-bound EO lines did not auto-update. */
      headcountNotice?: string;
    }
  | { ok: false; errors?: EventErrors; message?: string; code?: OccupancyCode };

export type CreateEventResult =
  | { ok: true; eventId: string; timelineWarning?: string }
  | { ok: false; errors?: EventErrors; message?: string; code?: OccupancyCode };
