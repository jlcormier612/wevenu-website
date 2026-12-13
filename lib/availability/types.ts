/**
 * Availability & Inventory types (Sprint 20).
 */

export type VenueSpace = {
  id: string;
  venueId: string;
  name: string;
  description: string | null;
  capacity: number | null;
  /** Venue-configured uses this physical space may serve. Empty = unrestricted. */
  permittedUses: string[];
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type VenueCapacityRules = {
  id: string;
  venueId: string;
  maxSimultaneousEvents: number;
  maxSimultaneousTours: number;
  minTurnaroundHours: number;
  createdAt: string;
  updatedAt: string;
};

export type HoldStatus = "active" | "converted" | "released" | "expired";

export type DateHold = {
  id: string;
  venueId: string;
  leadId: string | null;
  /** Legacy single-space mirror: set when exactly one space; null for whole venue or multi. */
  spaceId: string | null;
  /** Spaces protected by this hold. Empty = whole venue. */
  spaceIds: string[];
  title: string;
  /** Inclusive start date (YYYY-MM-DD). */
  holdDate: string;
  /**
   * Inclusive end date (YYYY-MM-DD). Equals holdDate for single-day / legacy holds.
   * All-day Fri–Sun: holdDate=Friday, endDate=Sunday.
   */
  endDate: string;
  /** Null start+end = all-day / date-range reservation for each day in [holdDate, endDate]. */
  startTime: string | null;
  endTime: string | null;
  status: HoldStatus;
  expiresAt: string | null;
  /** Wave 1: T-1 prospect email when expires_at is set. */
  remindProspectBeforeRelease: boolean;
  /** Wave 1: T-1 venue notification when expires_at is set. */
  remindVenueBeforeRelease: boolean;
  notes: string | null;
  /**
   * Optional explicit link to lead_event_space_preferences (e.g. rehearsal dinner).
   * Holds never invent contract components by themselves.
   */
  preferenceId: string | null;
  createdAt: string;
  updatedAt: string;
  // Embedded
  leadName: string | null;
  spaceName: string | null;
  /** Names for spaceIds (calendar / hold card). */
  spaceNames: string[];
};

export type BlockReason =
  | "maintenance"
  | "private_event"
  | "holiday"
  | "staff_training"
  | "other";

/**
 * The frequency half of a recurrence. The "every N" multiplier lives
 * separately in recurrenceInterval, and the stop condition in
 * recurrenceEndsOn / recurrenceCount — so "every 2 weeks, 10 times" is
 * expressible without a new rule value for every combination.
 */
export type RecurrenceRule = "none" | "daily" | "weekly" | "monthly" | "annual";

/** How a repeating schedule item stops: on a date, after N occurrences, or not at all. */
export type RecurrenceEndMode = "never" | "on_date" | "after_count";

// Calendar Manual Type Redesign — a manual entry is one of these types;
// "Blocked Time" replaces the old single-purpose "Block" concept as just
// one option among several, not the primary one. Every type but the two
// Booking types has no fields beyond the shared ones — reason (BlockReason)
// stays meaningful only for blocked_time; event_type/client_name/
// guestCount/estimatedRevenue/convertedLeadId stay meaningful only for
// wedding_event_booking/private_event (Calendar Booking Placeholder).
export const MANUAL_SCHEDULE_TYPES = [
  "tour", "consultation", "client_meeting", "walkthrough", "tasting",
  "vendor_meeting", "wedding_event_booking", "private_event",
  "personal_appointment", "blocked_time", "other", "custom",
] as const;
export type ManualScheduleType = (typeof MANUAL_SCHEDULE_TYPES)[number];

// The "Schedule Item" picker groups types this way when the venue catalog is
// unavailable. Calendar 2A.2.2 prefers catalog-driven groups (Appointments /
// Blocked & personal time / Holds) built in schedule-item-catalog.
export const MANUAL_SCHEDULE_TYPE_GROUPS: { label: string; types: ManualScheduleType[] }[] = [
  { label: "Appointments", types: ["consultation", "client_meeting", "walkthrough", "vendor_meeting"] },
  { label: "Blocked & personal time", types: ["personal_appointment", "blocked_time", "other"] },
  { label: "Holds", types: ["wedding_event_booking", "private_event"] },
];

export const BOOKING_SCHEDULE_TYPES: ManualScheduleType[] = ["wedding_event_booking", "private_event"];

export function isBookingPlaceholder(type: ManualScheduleType): boolean {
  return BOOKING_SCHEDULE_TYPES.includes(type);
}

export type CalendarBlock = {
  id: string;
  venueId: string;
  title: string;
  type: ManualScheduleType;
  reason: BlockReason | null;
  startDate: string;
  endDate: string;
  isAllDay: boolean;
  startTime: string | null;
  endTime: string | null;
  notes: string | null;
  recurrenceRule: RecurrenceRule;
  recurrenceEndsOn: string | null;
  /** The "every N" multiplier for recurrenceRule. Always >= 1. */
  recurrenceInterval: number;
  /** Stop after this many occurrences. Mutually exclusive with recurrenceEndsOn. */
  recurrenceCount: number | null;
  /** Optional "Related to" — the Lead this item is about. Mutually exclusive with clientId. */
  leadId: string | null;
  /** Optional "Related to" — the booked Client this item is about. Mutually exclusive with leadId. */
  clientId: string | null;
  createdAt: string;
  // Calendar Booking Placeholder — meaningful only when type is one of
  // BOOKING_SCHEDULE_TYPES; null for every other manual schedule type.
  eventType: string | null;
  clientName: string | null;
  guestCount: number | null;
  estimatedRevenue: number | null;
  /** Set once "Convert to Booking" creates a real Lead from this placeholder — the placeholder stays, as a receipt of where the date's booking came from. */
  convertedLeadId: string | null;
  /** Catalog offering this block was created from (configuration FK; null for placeholders/legacy). */
  scheduleItemTypeId: string | null;
  /** Occupancy snapshot for Event covering — authoritative until this row is edited. */
  blocksAvailability: boolean;
};

// ---- Conflict detection types -----------------------------------------------

export type ConflictType =
  | "event_capacity_full"  // max simultaneous events reached
  | "event_occupancy"      // space required / no spaces / invalid space
  | "tour_capacity_full"   // max simultaneous tours reached
  | "tour_event_overlap"   // Tour interval overlaps an Event operational window
  | "tour_outside_window"  // Tour duration does not fit a weekly availability window
  | "tour_exception"       // tour_availability_exceptions closed this date
  | "calendar_blocked"     // administrative block on this date
  | "space_booked"         // the specific space is already taken
  | "hold_exists"         // an active date hold exists
  | "event_turnaround";    // min_turnaround_hours not satisfied

export type ConflictItem = {
  type: ConflictType;
  message: string;
  severity: "warning" | "error"; // warning = can override; error = hard block
};

export type AvailabilityStatus = {
  available: boolean;
  conflicts: ConflictItem[];
};

// ---- Input types ------------------------------------------------------------

export type SpaceInput = {
  name: string;
  description: string;
  capacity: string;
  isActive: boolean;
  /** Venue-configured permitted uses (keys). Empty = unrestricted. */
  permittedUses?: string[];
};

export type CapacityRulesInput = {
  maxSimultaneousEvents: number;
  maxSimultaneousTours: number;
  minTurnaroundHours: number;
};

export type DateHoldInput = {
  leadId: string;
  /**
   * Spaces to protect. Empty / omitted = whole venue.
   * Legacy `spaceId` is accepted when spaceIds is empty.
   */
  spaceIds?: string[];
  /** @deprecated Prefer spaceIds. Single-space compat. */
  spaceId: string;
  title: string;
  holdDate: string;
  /** Inclusive end; defaults to holdDate when omitted. */
  endDate?: string;
  startTime: string;
  endTime: string;
  expiresAt: string;
  notes: string;
  /** Optional explicit link to a lead event-space preference component. */
  preferenceId?: string | null;
  remindProspectBeforeRelease?: boolean;
  remindVenueBeforeRelease?: boolean;
};

/** In-place edit. Omitting title / expiresAt preserves the stored values. Never writes notes. */
export type DateHoldUpdateInput = {
  leadId: string;
  spaceIds?: string[];
  spaceId: string;
  holdDate: string;
  endDate?: string;
  startTime: string;
  endTime: string;
  title?: string;
  expiresAt?: string;
  preferenceId?: string | null;
  remindProspectBeforeRelease?: boolean;
  remindVenueBeforeRelease?: boolean;
};

export type CalendarBlockInput = {
  title: string;
  type: ManualScheduleType;
  /** Only meaningful when type === "blocked_time"; ignored otherwise. */
  reason: BlockReason | null;
  startDate: string;
  endDate: string;
  isAllDay: boolean;
  startTime: string;
  endTime: string;
  notes: string;
  recurrenceRule: RecurrenceRule;
  recurrenceEndsOn: string | null;
  /** "Every N" multiplier. Omitted/invalid values are normalized to 1 server-side. */
  recurrenceInterval?: number;
  /** Stop after N occurrences. Ignored when recurrenceEndsOn is set. */
  recurrenceCount?: number | null;
  /** Optional "Related to". At most one of these is persisted. */
  leadId?: string | null;
  clientId?: string | null;
  /**
   * Required when type === "custom". Ignored for builtins (resolved by builtin_key)
   * and for reserved-time placeholders.
   */
  scheduleItemTypeId?: string | null;
  /** Only meaningful when type is one of BOOKING_SCHEDULE_TYPES; ignored otherwise. */
  eventType: string;
  clientName: string;
  guestCount: string;
  estimatedRevenue: string;
};

export type AvailabilityActionResult =
  | { ok: true }
  | { ok: false; message?: string };

export type CreateSpaceResult =
  | { ok: true; spaceId: string }
  | { ok: false; message?: string };

export type CreateHoldResult =
  | { ok: true; holdId: string }
  | { ok: false; message?: string };

export type ConvertScheduleItemResult =
  | { ok: true; leadId: string }
  | { ok: false; message?: string };
