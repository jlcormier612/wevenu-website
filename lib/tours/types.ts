import type { FloatingHolidayRule } from "@/lib/calendar/floating-holiday";

export type TourSlot = {
  start: string;     // ISO timestamp
  end: string;
  date: string;      // "YYYY-MM-DD"
  time: string;      // "10:00 AM"
};

export type TourVenueInfo = {
  name: string;
  headline: string;
  description: string | null;
  duration: number;  // minutes
  // Contact & location (Sprint 91)
  email: string | null;
  phone: string | null;
  addressLine1: string | null;
  city: string | null;
  stateRegion: string | null;
  // Venue Brand Experience Phase 1
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  neutralColor: string;
  logoUrl: string | null;
};

export type TourProtectionMode = "none" | "setup" | "fee";

export type TourSettings = {
  tourSchedulingEnabled: boolean;
  tourEmbedKey: string;
  tourDurationMinutes: number;
  tourMinNoticeHours: number;
  tourMaxAdvanceDays: number;
  tourBufferMinutes: number;
  tourPageHeadline: string | null;
  tourPageDescription: string | null;
  tourProtectionMode: TourProtectionMode;
  tourProtectionFeeCents: number;
  tourProtectionEligible: boolean;
};

/**
 * Tour Scheduling Completion — the weekly recurring availability schedule,
 * replacing "tour hours inferred from venue_business_hours." dayOfWeek
 * follows Postgres's extract(dow) convention (0 = Sunday .. 6 = Saturday),
 * same as venue_business_hours.day_of_week.
 */
export type TourAvailabilityWindow = {
  id: string;
  dayOfWeek: number;
  startTime: string; // "HH:MM"
  endTime: string;
  sortOrder: number;
};

export type TourAvailabilityWindowInput = {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
};

/** Blocked dates / holidays / venue closures — a date range, not a single day. */
export type TourAvailabilityException = {
  id: string;
  startDate: string; // "YYYY-MM-DD"
  endDate: string;
  label: string | null;
  /** none = one-time; annual = same month/day; annual_floating = nth weekday of month. */
  recurrenceRule: "none" | "annual" | "annual_floating";
  /** Required when recurrenceRule is annual_floating. */
  floatingRule?: FloatingHolidayRule | null;
};

export type TourAvailabilityExceptionInput = {
  startDate: string;
  endDate: string;
  label?: string;
  recurrenceRule?: "none" | "annual" | "annual_floating";
  floatingRule?: FloatingHolidayRule | null;
};

export type TourOutcome = "interested" | "considering" | "not_a_fit" | "booked" | "unknown";

export type TourAppointment = {
  id: string;
  venueId: string;
  leadId: string | null;
  /** Null only for genuine walk-ins (origin=walk_in). */
  scheduledAt: string | null;
  /** When the tour actually occurred; never overwrites scheduledAt. */
  actualOccurredAt: string | null;
  origin: "scheduled" | "walk_in";
  durationMinutes: number;
  status: "scheduled" | "confirmed" | "completed" | "cancelled" | "no_show";
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  eventType: string | null;
  eventDate: string | null;
  guestCount: number | null;
  notes: string | null;
  // Lifecycle fields (Sprint 47)
  assignedTo: string | null;
  confirmedAt: string | null;
  completedAt: string | null;
  followUpSentAt: string | null;
  outcome: TourOutcome | null;
  cancellationReason: string | null;
  createdAt: string;
  /** Last staff/system update — used for “Recorded …” outcome copy. */
  updatedAt?: string | null;
  // Tour confirmation — status vs. communication are separate concepts.
  /** When a confirmation request was last sent. Does not itself mean the tour is confirmed. */
  confirmationRequestedAt: string | null;
  /** How the tour became Confirmed. Null until confirmed. */
  confirmationSource: "manual" | "prospect_link" | null;
  /**
   * List hygiene for the Tours workspace. Orthogonal to status —
   * a completed archived tour is still status=completed.
   */
  isArchived: boolean;
};

export type BookingResult = {
  ok: boolean;
  error?: string;
  leadId?: string;
  relationshipId?: string | null;
  appointmentId?: string;
  scheduledAt?: string;
  venueName?: string;
  venueEmail?: string | null;
  venuePhone?: string | null;
  addressLine1?: string | null;
  city?: string | null;
  stateRegion?: string | null;
  venueId?: string;
  contactEmail?: string;
  contactName?: string;
  contactPhone?: string;
  duration?: number;
  /** Lead Intake architecture — lets the caller record a coordinator-notification outcome onto the same intake attempt row. */
  intakeAttemptId?: string | null;
  /** Present when protection is required: Stripe Checkout/Setup URL. No appointment yet. */
  protectionRequired?: boolean;
  checkoutUrl?: string;
  protectionRequestId?: string;
  /** Public booking attached to an existing Lead — not a new opportunity. */
  attachedExistingLead?: boolean;
};

// Coordinator Tour Scheduling — the Lead already exists, so there's no
// contact form; the RPC resolves everything from the Lead and returns the
// same shape a booking result needs to send a confirmation.
export type CoordinatorTourResult =
  | {
      ok: true;
      appointmentId: string;
      leadId: string;
      relationshipId: string | null;
      scheduledAt: string;
      venueName: string;
      venueId: string;
      duration: number;
      contactName: string | null;
      contactEmail: string | null;
      contactPhone: string | null;
      oldScheduledAt?: string; // present on reschedule
      /** Outcome of the confirmation email. The tour save still succeeds when this is not ok. */
      confirmationEmail: { ok: true } | { ok: false; message: string };
    }
  | { ok: false; error: string };

export type SimpleTourResult =
  | {
      ok: true;
      status?: string;
      scheduledAt?: string | null;
      actualOccurredAt?: string | null;
      completedAt?: string | null;
    }
  | { ok: false; error: string };

/** Customer-facing preview of a tour email. `body` and `html` come from the send builder. */
export type TourCustomerSendPreview = {
  who: string | null;
  channel: "Email";
  subject: string;
  body: string;
  html: string;
  why: string;
  recipientAction: string;
  htcAfterward: string;
};
