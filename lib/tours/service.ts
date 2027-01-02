import { createClient } from "@/integrations/supabase/server";
import { createAdminClient } from "@/integrations/supabase/admin";
import { isSupabaseConfigured } from "@/lib/env";
import { emailBrandFromVenue } from "@/lib/email/venue-brand";
import { getCurrentVenue } from "@/lib/venue/service";
import { formatVenueLocalTourDisplay, getVenueTimezone, utcToVenueLocalParts, venueLocalToUtcIso } from "@/lib/venue/timezone";
import type { OccupyingTourForDrag } from "@/lib/leads/tour-completed-drag";
import { nthWeekdayOfMonth } from "@/lib/calendar/floating-holiday";
import { parseCoordinatorTourAvailability, type TourAvailabilityLoad } from "@/lib/tours/availability-read";
import { tourCapacityFailureFromUnknown } from "@/lib/tours/occupancy";
import { actualOccurrenceIsFuture, FUTURE_ACTUAL_OCCURRENCE_MESSAGE } from "@/lib/tours/occurrence-clock";
import type { BookingResult, CoordinatorTourResult, SimpleTourResult, TourAvailabilityException, TourAvailabilityExceptionInput, TourAvailabilityWindow, TourAvailabilityWindowInput, TourCustomerSendPreview, TourSettings, TourSlot, TourVenueInfo } from "@/lib/tours/types";
import type { CalendarItem } from "@/lib/calendar/types";
import { eventTypeLabel } from "@/lib/leads/constants";
import {
  resolveTourContactDisplayName,
  resolveTourContactEmail,
  resolveTourContactPhone,
} from "@/lib/tours/contact-display";
import {
  previewTourConfirmationRequest,
  previewTourScheduled,
  sendTourCancelled,
  sendTourConfirmation,
  sendTourConfirmationRequest,
  sendTourScheduled,
} from "@/lib/tours/communication";
import {
  cancelPendingTourReminders,
  replaceTourReminders,
  restoreTourRemindersIfNeeded,
  scheduleTourRemindersForAppointment,
} from "@/lib/tours/tour-reminders";

type TourContactRow = {
  lead_id: string | null;
  contact_email: string | null;
  contact_name: string | null;
  contact_phone?: string | null;
};

type LeadContactRow = {
  email: string | null;
  phone: string | null;
  first_name: string;
  last_name: string;
  partner_first_name: string | null;
  partner_last_name: string | null;
  relationship_id?: string | null;
};

/**
 * Resolve the email/name the customer-facing tour emails should use.
 * Tour snapshot wins when present; empty snapshots fall back to the linked Lead
 * (same identity Contact Information shows). Never crosses tenants or partners.
 */
async function resolveTourRecipientFromAppt(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  appt: TourContactRow,
): Promise<{ contactEmail: string | null; contactName: string | null; contactPhone: string | null; relationshipId: string | null; lead: LeadContactRow | null }> {
  let lead: LeadContactRow | null = null;
  if (appt.lead_id) {
    const { data } = await supabase
      .from("leads")
      .select("email, phone, first_name, last_name, partner_first_name, partner_last_name, relationship_id")
      .eq("id", appt.lead_id)
      .maybeSingle();
    lead = (data as LeadContactRow | null) ?? null;
  }
  return {
    contactEmail: resolveTourContactEmail({
      contactEmail: appt.contact_email,
      leadEmail: lead?.email,
    }),
    contactName: resolveTourContactDisplayName({
      contactName: appt.contact_name,
      lead,
    }),
    contactPhone: resolveTourContactPhone({
      contactPhone: appt.contact_phone,
      leadPhone: lead?.phone,
    }),
    relationshipId: lead?.relationship_id ?? null,
    lead,
  };
}

/** Persist Lead contact onto empty tour snapshot columns only (never overwrite). */
async function persistEmptyTourContactFromLead(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  venueId: string,
  appointmentId: string,
  appt: TourContactRow,
  resolved: { contactEmail: string | null; contactName: string | null; contactPhone: string | null },
): Promise<void> {
  const patch: {
    contact_email?: string | null;
    contact_name?: string | null;
    contact_phone?: string | null;
  } = {};
  if (!appt.contact_email?.trim() && resolved.contactEmail) patch.contact_email = resolved.contactEmail;
  if (!appt.contact_name?.trim() && resolved.contactName) patch.contact_name = resolved.contactName;
  if (!appt.contact_phone?.trim() && resolved.contactPhone) patch.contact_phone = resolved.contactPhone;
  if (Object.keys(patch).length === 0) return;
  await supabase
    .from("tour_appointments")
    .update(patch)
    .eq("id", appointmentId)
    .eq("venue_id", venueId);
}
import { advanceLeadSalesStageIfForward, repairLeadTourScheduledColumnForCurrentVenue } from "@/lib/leads/service";
import { placeLeadOnTourScheduled, releaseLeadAfterCancelledTour } from "@/lib/leads/tour-scheduled-placement-write";
import { ingestLead } from "@/lib/lead-intake/pipeline";
import { recordNotificationStatus } from "@/lib/lead-intake/attempt-log";
import { checkRateLimit, isNearRateLimit } from "@/lib/lead-intake/rate-limit";
import { isTurnstileConfigured, verifyTurnstileToken } from "@/lib/lead-intake/turnstile";
import { isForwardSalesStageMove, isSalesStage } from "@/lib/leads/sales-stages";
import { normalizeEmail } from "@/lib/leads/duplicate-detection";
import { isOpenLeadLifecycle } from "@/lib/leads/open-lifecycle";
import { triggerSequencesForRelationship } from "@/lib/message-sequences/service";
import {
  createTourOriginToken,
  requireTourOriginSigningSecret,
  tourOriginSigningSecret,
  verifyTourOriginToken,
} from "@/lib/tours/origin-context";
import { publicTourSchedulingPathForLead } from "@/lib/tours/public-link";
import {
  decidePublicTourAttach,
  type PublicTourLeadRow,
} from "@/lib/tours/public-tour-attach";
import { loadVenueProtectionByTourKey, startProtectedTour, venueRequiresPublicProtection } from "@/lib/tours/protection";
import { isConnectEligible, type TourProtectionMode } from "@/lib/tours/protection-rules";
import { canHardDeleteTourAppointment } from "@/lib/tours/delete-guard";

type DbClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Tours' own calendar projection (Program 2 Phase 1b) — the Calendar
 * aggregator composes this rather than reaching into tour_appointments
 * directly, so tours' schema is only ever known here. This is also the fix
 * for TR-B4: the calendar used to read the legacy leads.tour_date field
 * (now dropped), which silently never reflected tours booked through the
 * public widget.
 */
export async function getTourCalendarEntries(
  client: DbClient,
  venueId: string,
  start: string,
  end: string,
  timezone?: string | null,
): Promise<CalendarItem[]> {
  const tz = timezone === undefined ? await getVenueTimezone(client, venueId) : timezone;
  // The window is venue-local calendar dates. A naive `${start}T00:00:00`
  // filter is UTC on ECS, so an Eastern 11pm tour on the last day of the
  // month (03:00Z the next day) would vanish from that month's Calendar.
  const windowStart = venueLocalToUtcIso(start, "00:00", tz);
  const [ey, em, ed] = end.split("-").map(Number);
  const next = new Date(Date.UTC(ey, em - 1, ed + 1));
  const nextIso = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
  const windowEnd = venueLocalToUtcIso(nextIso, "00:00", tz);

  const select =
    "id, scheduled_at, actual_occurred_at, origin, status, lead_id, event_type, contact_name, leads(first_name, last_name, partner_first_name, partner_last_name)";

  // Occupying scheduled/confirmed render from scheduled_at.
  // Walk-ins and completed tours with an actual clock render from actual_occurred_at.
  const [{ data: scheduledRows }, { data: actualRows }] = await Promise.all([
    client.from("tour_appointments")
      .select(select)
      .eq("venue_id", venueId)
      .eq("is_archived", false)
      .not("status", "in", "(cancelled,no_show)")
      .not("scheduled_at", "is", null)
      .or("status.in.(scheduled,confirmed),actual_occurred_at.is.null")
      .gte("scheduled_at", windowStart)
      .lt("scheduled_at", windowEnd),
    client.from("tour_appointments")
      .select(select)
      .eq("venue_id", venueId)
      .eq("is_archived", false)
      .not("status", "in", "(cancelled,no_show)")
      .not("actual_occurred_at", "is", null)
      .or("origin.eq.walk_in,status.eq.completed")
      .gte("actual_occurred_at", windowStart)
      .lt("actual_occurred_at", windowEnd),
  ]);

  const seen = new Set<string>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const t of [...(scheduledRows ?? []), ...(actualRows ?? [])] as any[]) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    rows.push(t);
  }

  return rows.map((t) => {
    const lead = t.leads as {
      first_name: string;
      last_name: string;
      partner_first_name: string | null;
      partner_last_name: string | null;
    } | null;
    const name = resolveTourContactDisplayName({ contactName: t.contact_name, lead }) ?? "Unknown";
    const clockIso =
      t.origin === "walk_in" || !t.scheduled_at || (t.status === "completed" && t.actual_occurred_at)
        ? (t.actual_occurred_at as string)
        : (t.scheduled_at as string);
    const { date, time } = utcToVenueLocalParts(clockIso, tz);
    const walkIn = t.origin === "walk_in";
    return {
      id: `tour-${t.id}`,
      type: "tour",
      date,
      title: `Venue Tour — ${name}`,
      subtitle: [
        walkIn ? "Walk-in" : null,
        t.status === "completed" ? "Completed" : null,
        t.event_type ? eventTypeLabel(t.event_type) : null,
      ].filter(Boolean).join(" · ") || null,
      time,
      link: t.lead_id ? `/leads/${t.lead_id}` : "/tours",
    };
  });
}

// ── Public (no auth) ----------------------------------------------------------

export async function getVenueByTourKey(key: string): Promise<TourVenueInfo | null> {
  if (!isSupabaseConfigured) return null;
  const supabase = await createClient();
  const { data } = await supabase.rpc("get_venue_by_tour_key", { p_key: key });
  if (!data || (data as Record<string, unknown>).error) return null;
  const d = data as Record<string, unknown>;
  return {
    name: d.name as string,
    headline: (d.headline as string) ?? "Schedule a Tour",
    description: (d.description as string | null) ?? null,
    duration: (d.duration as number) ?? 60,
    email: (d.email as string | null) ?? null,
    phone: (d.phone as string | null) ?? null,
    addressLine1: (d.addressLine1 as string | null) ?? null,
    city: (d.city as string | null) ?? null,
    stateRegion: (d.stateRegion as string | null) ?? null,
    primaryColor: (d.primaryColor as string) ?? "#5D6F5D",
    secondaryColor: (d.secondaryColor as string) ?? "#4F5F4F",
    accentColor: (d.accentColor as string) ?? "#B8AEA1",
    neutralColor: (d.neutralColor as string) ?? "#F7F5F1",
    logoUrl: (d.logoUrl as string | null) ?? null,
  };
}

export async function getTourSlots(key: string, startDate: string, endDate: string): Promise<TourSlot[]> {
  if (!isSupabaseConfigured) return [];
  const supabase = await createClient();
  const { data } = await supabase.rpc("get_tour_slots", { p_embed_key: key, p_start_date: startDate, p_end_date: endDate });
  if (!data || (data as Record<string, unknown>).error) return [];
  return ((data as Record<string, unknown>).slots ?? []) as TourSlot[];
}

const TOUR_BOOK_ERRORS: Record<string, string> = {
  slot_taken: "That time is no longer available. Please choose another time.",
  slot_unavailable: "That time is no longer available. Please choose another time.",
  slot_too_soon: "Please choose a time at least 24 hours from now.",
  slot_too_far: "This slot is too far in the future.",
  invalid_key: "This booking link is not valid.",
  event_type_required: "Event type is required.",
  event_type_not_accepted: "That event type is not accepted for this venue.",
  date_unavailable: "That date is no longer available. Please choose another date.",
  protection_required: "This venue requires a payment step before the tour can be booked.",
  tour_page_closed: "This Hello to Cheers tour page is no longer accepting tour requests.",
  lead_not_found: "This scheduling link is not valid.",
  lead_not_open: "This scheduling link is no longer valid.",
};

function mapLeadAttachRow(row: {
  id: string;
  venue_id: string;
  sales_stage: string | null;
  email: string | null;
  partner_email: string | null;
  relationship_id: string | null;
  first_name?: string | null;
  last_name?: string | null;
  phone?: string | null;
}): PublicTourLeadRow {
  return {
    id: row.id,
    venueId: row.venue_id,
    salesStage: row.sales_stage,
    email: row.email,
    partnerEmail: row.partner_email,
    relationshipId: row.relationship_id,
    firstName: row.first_name ?? null,
    lastName: row.last_name ?? null,
    phone: row.phone ?? null,
  };
}

async function loadOriginLeadForToken(
  admin: ReturnType<typeof createAdminClient>,
  originToken: string | null | undefined,
): Promise<{ originLead: PublicTourLeadRow | null }> {
  const token = originToken?.trim();
  if (!token) return { originLead: null };
  const secret = tourOriginSigningSecret();
  if (!secret) return { originLead: null };
  const payload = verifyTourOriginToken(token, secret);
  if (!payload) return { originLead: null };
  const { data } = await admin
    .from("leads")
    .select("id, venue_id, sales_stage, email, partner_email, relationship_id, first_name, last_name, phone")
    .eq("id", payload.leadId)
    .maybeSingle<{
      id: string;
      venue_id: string;
      sales_stage: string | null;
      email: string | null;
      partner_email: string | null;
      relationship_id: string | null;
      first_name: string | null;
      last_name: string | null;
      phone: string | null;
    }>();
  return { originLead: data ? mapLeadAttachRow(data) : null };
}

async function loadOpenEmailMatches(
  admin: ReturnType<typeof createAdminClient>,
  venueId: string,
  email: string | null | undefined,
): Promise<PublicTourLeadRow[]> {
  const normalized = normalizeEmail(email);
  if (!normalized) return [];
  const escaped = normalized.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
  const { data } = await admin
    .from("leads")
    .select("id, venue_id, sales_stage, email, partner_email, relationship_id, first_name, last_name, phone")
    .eq("venue_id", venueId)
    .or(`email.ilike.${escaped},partner_email.ilike.${escaped}`);
  return ((data ?? []) as Array<{
    id: string;
    venue_id: string;
    sales_stage: string | null;
    email: string | null;
    partner_email: string | null;
    relationship_id: string | null;
    first_name: string | null;
    last_name: string | null;
    phone: string | null;
  }>)
    .map(mapLeadAttachRow)
    .filter((row) => isOpenLeadLifecycle(row.salesStage));
}

export async function resolvePublicTourAttachDecision(opts: {
  admin: ReturnType<typeof createAdminClient>;
  venueId: string;
  originToken?: string | null;
  email?: string | null;
  submittedIdentity?: {
    firstName?: string | null;
    lastName?: string | null;
    phone?: string | null;
  } | null;
}): Promise<ReturnType<typeof decidePublicTourAttach>> {
  const { originLead } = await loadOriginLeadForToken(opts.admin, opts.originToken);
  const openEmailMatches = opts.originToken?.trim()
    ? []
    : await loadOpenEmailMatches(opts.admin, opts.venueId, opts.email);
  return decidePublicTourAttach({
    venueId: opts.venueId,
    originToken: opts.originToken,
    signingSecret: tourOriginSigningSecret(),
    originLead,
    email: opts.email,
    openEmailMatches,
    submittedIdentity: opts.submittedIdentity,
  });
}

async function enforcePublicTourIntakeGuards(
  admin: ReturnType<typeof createAdminClient>,
  venueId: string,
  opts?: { turnstileToken?: string | null; ipAddress?: string | null },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const rateLimit = await checkRateLimit(admin, { venueId, ipAddress: opts?.ipAddress ?? null });
  if (!rateLimit.withinLimit) return { ok: false, error: rateLimit.reason };
  if (isTurnstileConfigured()) {
    const nearLimit = await isNearRateLimit(admin, { venueId, ipAddress: opts?.ipAddress ?? null });
    const turnstileOk = await verifyTurnstileToken(opts?.turnstileToken ?? null, opts?.ipAddress ?? null);
    if (nearLimit && !turnstileOk) {
      return { ok: false, error: "Please complete the verification challenge and try again." };
    }
  }
  return { ok: true };
}

async function advanceAttachedLeadToTourScheduled(
  admin: ReturnType<typeof createAdminClient>,
  venueId: string,
  leadId: string,
): Promise<void> {
  const { data: row } = await admin
    .from("leads")
    .select("sales_stage, relationship_id")
    .eq("id", leadId)
    .eq("venue_id", venueId)
    .maybeSingle<{ sales_stage: string | null; relationship_id: string | null }>();

  // Tour Requested nurture (opt-in) must stop when a calendar tour is booked,
  // even if sales_stage was already tour_scheduled (Tour Requested maps there).
  if (row?.relationship_id) {
    try {
      const { exitOptInEnrollmentsOnStageChange } = await import("@/lib/message-sequences/repository");
      await exitOptInEnrollmentsOnStageChange(admin, venueId, row.relationship_id);
    } catch (err) {
      console.error("Series exit on tour schedule (exit_on_stage_change) failed:", err);
    }
  }

  if (!row?.sales_stage || !isSalesStage(row.sales_stage)) return;
  if (isForwardSalesStageMove(row.sales_stage, "tour_scheduled")) {
    await placeLeadOnTourScheduled(admin, venueId, leadId, {
      onAdvanced: (relationshipId) => {
        if (!relationshipId) return;
        void triggerSequencesForRelationship(
          admin,
          venueId,
          relationshipId,
          "lead_stage_changed",
          "tour_scheduled",
        ).catch((err) => console.error("Series enrollment (lead_stage_changed) failed:", err));
      },
    });
    return;
  }
  if (row.sales_stage === "tour_scheduled") {
    const { repairLeadTourScheduledColumn } = await import("@/lib/leads/tour-scheduled-placement-write");
    await repairLeadTourScheduledColumn(admin, venueId, leadId);
  }
}

async function bookPublicTourOntoExistingLead(opts: {
  admin: ReturnType<typeof createAdminClient>;
  key: string;
  venueId: string;
  leadId: string;
  slotStart: string;
  fields: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    notes: string;
  };
}): Promise<BookingResult> {
  const submittedName = `${opts.fields.firstName} ${opts.fields.lastName}`.trim();
  const { data, error } = await opts.admin.rpc("book_public_tour_for_lead", {
    p_embed_key: opts.key,
    p_lead_id: opts.leadId,
    p_slot_start: opts.slotStart,
    p_notes: opts.fields.notes ?? null,
    p_contact_name: submittedName || null,
    p_contact_email: opts.fields.email?.trim() || null,
    p_contact_phone: opts.fields.phone?.trim() || null,
  });
  if (error) {
    const fail = tourCapacityFailureFromUnknown(error);
    return { ok: false, error: fail ? TOUR_BOOK_ERRORS.slot_unavailable : error.message };
  }
  const d = data as Record<string, unknown>;
  if (!d?.ok) {
    return { ok: false, error: TOUR_BOOK_ERRORS[d?.error as string] ?? "Could not book this slot. Please try again." };
  }
  const appointmentId = d.appointmentId as string;
  const leadId = d.leadId as string;
  const relationshipId = (d.relationshipId as string | null) ?? null;
  const scheduledAt = d.scheduledAt as string;
  const duration = d.duration as number;
  const venueName = d.venueName as string;

  const { data: apptRow } = await opts.admin
    .from("tour_appointments")
    .select("contact_email, contact_name, contact_phone, confirm_token, venues(name, email, phone, primary_color, logo_url, email_signature, email_footer_show_signature, email_footer_show_email, email_footer_show_phone)")
    .eq("id", appointmentId)
    .maybeSingle<{
      contact_email: string | null;
      contact_name: string | null;
      contact_phone: string | null;
      confirm_token: string;
      venues: {
        name: string | null;
        email: string | null;
        phone: string | null;
        primary_color: string | null;
        logo_url: string | null;
        email_signature: string | null;
      } | null;
    }>();

  await advanceAttachedLeadToTourScheduled(opts.admin, opts.venueId, leadId);

  if (apptRow?.confirm_token) {
    void sendTourScheduled({
      venueId: opts.venueId,
      leadId,
      relationshipId,
      contactEmail: apptRow.contact_email ?? opts.fields.email,
      contactName: apptRow.contact_name ?? `${opts.fields.firstName} ${opts.fields.lastName}`.trim(),
      venueName,
      primaryColor: apptRow.venues?.primary_color ?? null,
      brand: emailBrandFromVenue(apptRow.venues),
      scheduledAt,
      durationMinutes: duration,
      confirmToken: apptRow.confirm_token,
      timezone: null,
    }).catch((err) => console.error("sendTourScheduled failed:", err));
  }

  return {
    ok: true,
    leadId,
    relationshipId,
    appointmentId,
    scheduledAt,
    venueName,
    duration,
    venueId: opts.venueId,
    attachedExistingLead: true,
    venueEmail: apptRow?.venues?.email ?? null,
    venuePhone: d.venuePhone as string | null | undefined,
    addressLine1: d.addressLine1 as string | null | undefined,
    city: d.city as string | null | undefined,
    stateRegion: d.stateRegion as string | null | undefined,
    contactEmail: apptRow?.contact_email ?? opts.fields.email,
    contactName: apptRow?.contact_name ?? `${opts.fields.firstName} ${opts.fields.lastName}`.trim(),
    contactPhone: apptRow?.contact_phone ?? opts.fields.phone,
  };
}

export type PublicTourBookFields = {
  firstName: string;
  lastName: string;
  partnerName: string;
  partnerFirst?: string | null;
  partnerLast?: string | null;
  partnerEmail?: string | null;
  email: string;
  phone: string;
  eventType: string;
  eventDate: string;
  guestCount: number | null;
  notes: string;
};

/**
 * book_tour historically stores a single partnerName into partner_first_name.
 * When the shared inquiry/tour form sends structured partner fields (including
 * partner email), persist them onto the lead after create — column already exists.
 */
async function applyStructuredPartnerFieldsToLead(
  admin: ReturnType<typeof createAdminClient>,
  venueId: string,
  leadId: string,
  fields: PublicTourBookFields,
): Promise<void> {
  const partnerFirst = fields.partnerFirst?.trim() || null;
  const partnerLast = fields.partnerLast?.trim() || null;
  const partnerEmail = fields.partnerEmail?.trim().toLowerCase() || null;
  if (!partnerFirst && !partnerLast && !partnerEmail) return;
  const update: Record<string, string | null> = {};
  if (partnerFirst) update.partner_first_name = partnerFirst;
  if (partnerLast) update.partner_last_name = partnerLast;
  if (partnerEmail) update.partner_email = partnerEmail;
  if (Object.keys(update).length === 0) return;
  await admin.from("leads").update(update).eq("id", leadId).eq("venue_id", venueId);
}

export async function bookTour(
  key: string,
  slotStart: string,
  fields: PublicTourBookFields,
  opts?: { turnstileToken?: string | null; ipAddress?: string | null; qrCampaignId?: string | null; sourceData?: Record<string, unknown>; originToken?: string | null },
): Promise<BookingResult> {
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };

  // Found while verifying this pass, not assumed: this route has no
  // session (it's public), and `anon` turns out to have zero grants on
  // tour_appointments at all — confirmed directly against PostgREST
  // ("permission denied for table tour_appointments"). Same TR-M7 pattern
  // as every other session-less route in this codebase: the admin client,
  // used throughout this function (including the Lead Intake pipeline call
  // below) rather than mixing it with a second, anon-key client.
  const admin = createAdminClient();

  // Venue resolution happens up front (not only inside book_tour) so the
  // Lead Intake pipeline can log/rate-limit against a known venue_id before
  // the RPC call — book_tour still independently re-validates the key.
  const venueRow = await loadVenueProtectionByTourKey(admin, key);
  if (!venueRow) {
    return { ok: false, error: TOUR_BOOK_ERRORS.invalid_key };
  }
  const { venueIsClosed } = await import("@/lib/venue/closed-venue");
  const { CLOSED_TOUR_PAGE_SUBMIT } = await import("@/lib/venue/closed-public-intake");
  if (await venueIsClosed(venueRow.id)) {
    return { ok: false, error: CLOSED_TOUR_PAGE_SUBMIT };
  }

  const attach = await resolvePublicTourAttachDecision({
    admin,
    venueId: venueRow.id,
    originToken: opts?.originToken,
    email: fields.email,
    submittedIdentity: {
      firstName: fields.firstName,
      lastName: fields.lastName,
      phone: fields.phone,
    },
  });
  if (attach.action === "reject") {
    return { ok: false, error: attach.error };
  }

  if (venueRequiresPublicProtection(venueRow)) {
    return startProtectedTour({
      key,
      slotStart,
      fields,
      ...opts,
      attachLeadId: attach.action === "attach" ? attach.leadId : null,
    });
  }

  if (attach.action === "attach") {
    const guards = await enforcePublicTourIntakeGuards(admin, venueRow.id, opts);
    if (!guards.ok) return guards;
    return bookPublicTourOntoExistingLead({
      admin,
      key,
      venueId: venueRow.id,
      leadId: attach.leadId,
      slotStart,
      fields,
    });
  }

  // book_tour's own response carries booking-specific fields (appointmentId,
  // venueName, scheduledAt, duration) that don't belong on CreateOutcome —
  // captured via this closure variable rather than smuggled through the
  // pipeline's generic result shape.
  let booking: Record<string, unknown> | null = null;

  const outcome = await ingestLead({
    supabase: admin,
    venueId: venueRow.id,
    source: "tour_scheduling",
    trustTier: "direct",
    ipAddress: opts?.ipAddress ?? null,
    turnstileToken: opts?.turnstileToken ?? null,
    rawPayload: { key, slotStart, fields },
    input: {
      firstName: fields.firstName,
      lastName: fields.lastName,
      partnerFirstName: fields.partnerFirst?.trim() || fields.partnerName || null,
      partnerLastName: fields.partnerLast?.trim() || null,
      partnerEmail: fields.partnerEmail?.trim() || null,
      email: fields.email,
      phone: fields.phone,
      eventType: fields.eventType,
      eventDate: fields.eventDate || null,
      guestCount: fields.guestCount,
      inquiryMessage: fields.notes,
    },
    create: async (normalized) => {
      const { data, error } = await admin.rpc("book_tour", {
        p_embed_key: key, p_slot_start: slotStart,
        p_first_name: normalized.firstName, p_last_name: normalized.lastName,
        p_partner_name: normalized.partnerFirstName ?? "",
        p_email: normalized.email ?? "", p_phone: normalized.phone ?? "",
        p_event_type: normalized.eventType ?? "", p_event_date: normalized.eventDate,
        p_guest_count: normalized.guestCount, p_notes: normalized.inquiryMessage ?? "",
        p_qr_campaign_id: opts?.qrCampaignId ?? null,
        p_source_data: {
          ...(opts?.sourceData ?? {}),
          custom_answers: (opts?.sourceData?.custom_answers as Record<string, unknown> | undefined) ?? undefined,
        },
      });
      if (error) {
        const fail = tourCapacityFailureFromUnknown(error);
        return { ok: false, error: fail ? TOUR_BOOK_ERRORS.slot_unavailable : error.message };
      }
      const d = data as Record<string, unknown>;
      if (!d?.ok) {
        return { ok: false, error: TOUR_BOOK_ERRORS[d?.error as string] ?? "Could not book this slot. Please try again." };
      }
      const { data: leadRow } = await admin.from("leads").select("relationship_id")
        .eq("id", d.leadId as string).maybeSingle<{ relationship_id: string | null }>();
      await admin.from("leads")
        .update({ inquiry_message_origin: "customer" })
        .eq("id", d.leadId as string)
        .eq("venue_id", venueRow.id);
      await applyStructuredPartnerFieldsToLead(admin, venueRow.id, d.leadId as string, fields);
      if (!leadRow?.relationship_id) return { ok: false, error: "Lead created without a relationship." };
      const { count } = await admin.from("leads")
        .select("id", { count: "exact", head: true })
        .eq("relationship_id", leadRow.relationship_id);
      booking = d;
      return {
        ok: true,
        leadId: d.leadId as string,
        relationshipId: leadRow.relationship_id,
        isReturningRelationship: (count ?? 0) > 1,
      };
    },
  });

  if (!outcome.ok || !booking) {
    return { ok: false, error: outcome.ok ? "Could not book this slot. Please try again." : outcome.error };
  }

  const confirmedBooking = booking as Record<string, unknown>;
  const appointmentId = confirmedBooking.appointmentId as string;
  const leadId = outcome.leadId;
  const venueName = confirmedBooking.venueName as string;
  const scheduledAt = confirmedBooking.scheduledAt as string;
  const duration = confirmedBooking.duration as number;
  const relationshipId = outcome.relationshipId;

  const { data: apptRow } = await admin
    .from("tour_appointments")
    .select("contact_email, contact_name, contact_phone, confirm_token, venues(name, email, phone, primary_color, logo_url, email_signature, email_footer_show_signature, email_footer_show_email, email_footer_show_phone)")
    .eq("id", appointmentId)
    .maybeSingle<{
      contact_email: string | null;
      contact_name: string | null;
      contact_phone: string | null;
      confirm_token: string;
      venues: {
        name: string | null;
        email: string | null;
        phone: string | null;
        primary_color: string | null;
        logo_url: string | null;
        email_signature: string | null;
      } | null;
    }>();

  const contactEmail = apptRow?.contact_email ?? fields.email;
  const contactName = apptRow?.contact_name ?? `${fields.firstName} ${fields.lastName}`.trim();
  const venueId = venueRow.id;

  await advanceAttachedLeadToTourScheduled(admin, venueId, leadId)
    .catch((err) => console.error("Lead Tour Scheduled placement on public booking failed:", err));

  // Scheduled-language email (Confirm CTA) — tour remains scheduled until
  // the client confirms. Never blocks the booking response.
  if (apptRow?.confirm_token) {
    void sendTourScheduled({
      venueId, leadId, relationshipId, contactEmail, contactName,
      venueName, primaryColor: apptRow?.venues?.primary_color ?? null,
      brand: emailBrandFromVenue(apptRow?.venues), scheduledAt, durationMinutes: duration,
      confirmToken: apptRow.confirm_token, timezone: venueRow.timezone,
    }).then(
      (send) => recordNotificationStatus(admin, outcome.attemptId, send.ok ? "sent" : "failed"),
      (err) => { console.error("sendTourScheduled failed:", err); void recordNotificationStatus(admin, outcome.attemptId, "failed"); },
    );
  }

  return {
    ok: true,
    leadId,
    relationshipId,
    appointmentId,
    scheduledAt,
    venueName,
    duration,
    venueId,
    intakeAttemptId: outcome.attemptId,
    venueEmail: apptRow?.venues?.email ?? null,
    venuePhone: confirmedBooking.venuePhone as string | null | undefined,
    addressLine1: confirmedBooking.addressLine1 as string | null | undefined,
    city: confirmedBooking.city as string | null | undefined,
    stateRegion: confirmedBooking.stateRegion as string | null | undefined,
    contactEmail,
    contactName,
    contactPhone: apptRow?.contact_phone ?? fields.phone,
  };
}

// ── Coordinator (authenticated) -----------------------------------------------

export async function getTourSettings(): Promise<TourSettings | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  const supabase = await createClient();
  const { data } = await supabase.from("venues").select("tour_scheduling_enabled,tour_embed_key,tour_duration_minutes,tour_min_notice_hours,tour_max_advance_days,tour_buffer_minutes,tour_page_headline,tour_page_description,tour_protection_mode,tour_protection_fee_cents,stripe_account_id,stripe_charges_enabled").eq("id", venue.id).maybeSingle<Record<string, unknown>>();
  if (!data) return null;
  const mode = (data.tour_protection_mode as TourProtectionMode | null) ?? "none";
  return {
    tourSchedulingEnabled: data.tour_scheduling_enabled as boolean,
    tourEmbedKey: data.tour_embed_key as string,
    tourDurationMinutes: data.tour_duration_minutes as number,
    tourMinNoticeHours: data.tour_min_notice_hours as number,
    tourMaxAdvanceDays: data.tour_max_advance_days as number,
    tourBufferMinutes: data.tour_buffer_minutes as number,
    tourPageHeadline: (data.tour_page_headline ?? null) as string | null,
    tourPageDescription: (data.tour_page_description ?? null) as string | null,
    tourProtectionMode: mode === "setup" || mode === "fee" ? mode : "none",
    tourProtectionFeeCents: Number(data.tour_protection_fee_cents ?? 0),
    tourProtectionEligible: isConnectEligible({
      stripeAccountId: (data.stripe_account_id as string | null) ?? null,
      stripeChargesEnabled: Boolean(data.stripe_charges_enabled),
    }),
  };
}

export async function updateTourSettings(patch: Partial<Omit<TourSettings, "tourEmbedKey">>): Promise<{ ok: boolean }> {
  if (!isSupabaseConfigured) return { ok: false };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false };
  const supabase = await createClient();
  const dbPatch: Record<string, unknown> = {};
  if (patch.tourSchedulingEnabled !== undefined) dbPatch.tour_scheduling_enabled = patch.tourSchedulingEnabled;
  if (patch.tourDurationMinutes !== undefined) dbPatch.tour_duration_minutes = patch.tourDurationMinutes;
  if (patch.tourMinNoticeHours !== undefined) dbPatch.tour_min_notice_hours = patch.tourMinNoticeHours;
  if (patch.tourMaxAdvanceDays !== undefined) dbPatch.tour_max_advance_days = patch.tourMaxAdvanceDays;
  if (patch.tourBufferMinutes !== undefined) dbPatch.tour_buffer_minutes = patch.tourBufferMinutes;
  if (patch.tourPageHeadline !== undefined) dbPatch.tour_page_headline = patch.tourPageHeadline || null;
  if (patch.tourPageDescription !== undefined) dbPatch.tour_page_description = patch.tourPageDescription || null;
  if (patch.tourProtectionMode !== undefined) {
    dbPatch.tour_protection_mode = patch.tourProtectionMode;
  }
  if (patch.tourProtectionFeeCents !== undefined) {
    dbPatch.tour_protection_fee_cents = Math.max(0, Math.round(patch.tourProtectionFeeCents));
  }
  if ((patch.tourProtectionMode ?? undefined) === "fee") {
    const fee = patch.tourProtectionFeeCents ?? Number(dbPatch.tour_protection_fee_cents ?? 0);
    if (fee <= 0) return { ok: false };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from("venues") as any)
    .update(dbPatch)
    .eq("id", venue.id)
    .select("id")
    .maybeSingle();
  return { ok: !error && !!data?.id };
}

// ── Weekly availability + exceptions (Tour Scheduling Completion) ------------
// Authoritative read is get_coordinator_tour_availability (security definer,
// current_user_venue_id). Table SELECT must never be interpreted as "no hours."

export async function getTourAvailability(): Promise<TourAvailabilityLoad> {
  if (!isSupabaseConfigured) {
    console.error("getTourAvailability: backend not configured");
    return { ok: false, error: "Backend not configured." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_coordinator_tour_availability");
  if (error) {
    console.error("get_coordinator_tour_availability failed:", error);
    return { ok: false, error: "Could not load tour availability." };
  }
  const parsed = parseCoordinatorTourAvailability(data);
  if (!parsed.ok) {
    console.error("get_coordinator_tour_availability returned a failed payload:", parsed.error);
  }
  return parsed;
}

/** @deprecated Prefer getTourAvailability — throws on read failure so callers cannot treat errors as []. */
export async function getTourAvailabilityWindows(): Promise<TourAvailabilityWindow[]> {
  const result = await getTourAvailability();
  if (!result.ok) throw new Error(result.error);
  return result.windows;
}

/**
 * Full replace, not a per-row upsert — there's no unique (venue_id,
 * day_of_week) constraint here the way venue_business_hours has, since
 * multiple windows per day are the whole point. A day with zero windows
 * in the input is simply closed; the caller (the Settings UI) is
 * responsible for only submitting windows for enabled days.
 */
export async function replaceTourAvailabilityWindows(windows: TourAvailabilityWindowInput[]): Promise<{ ok: boolean }> {
  if (!isSupabaseConfigured) return { ok: false };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false };
  const supabase = await createClient();
  const { error: deleteError } = await supabase.from("tour_availability_windows").delete().eq("venue_id", venue.id);
  if (deleteError) return { ok: false };
  if (windows.length === 0) return { ok: true };
  const rows = windows.map((w, i) => ({
    venue_id: venue.id, day_of_week: w.dayOfWeek, start_time: w.startTime, end_time: w.endTime, sort_order: i,
  }));
  const { error: insertError } = await supabase.from("tour_availability_windows").insert(rows);
  return { ok: !insertError };
}

/** @deprecated Prefer getTourAvailability — throws on read failure so callers cannot treat errors as []. */
export async function getTourAvailabilityExceptions(): Promise<TourAvailabilityException[]> {
  const result = await getTourAvailability();
  if (!result.ok) throw new Error(result.error);
  return result.exceptions;
}

export async function addTourAvailabilityException(
  input: TourAvailabilityExceptionInput,
): Promise<{ ok: true; id: string } | { ok: false }> {
  if (!isSupabaseConfigured) return { ok: false };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false };
  const supabase = await createClient();
  const recurrenceRule =
    input.recurrenceRule === "annual"
      ? "annual"
      : input.recurrenceRule === "annual_floating"
        ? "annual_floating"
        : "none";
  const floating =
    recurrenceRule === "annual_floating" && input.floatingRule
      ? {
          floating_month: input.floatingRule.month,
          floating_weekday: input.floatingRule.weekday,
          floating_nth: input.floatingRule.nth,
        }
      : {
          floating_month: null,
          floating_weekday: null,
          floating_nth: null,
        };
  if (recurrenceRule === "annual_floating" && !input.floatingRule) {
    return { ok: false };
  }
  let startDate = input.startDate;
  if (recurrenceRule === "annual_floating" && input.floatingRule) {
    const year = Number((input.startDate || new Date().toISOString().slice(0, 10)).slice(0, 4));
    try {
      startDate = nthWeekdayOfMonth(year, {
        month: input.floatingRule.month,
        weekday: input.floatingRule.weekday as 0 | 1 | 2 | 3 | 4 | 5 | 6,
        nth: input.floatingRule.nth as 1 | 2 | 3 | 4 | -1,
      });
    } catch {
      // keep startDate from input
    }
  }
  const endDate = recurrenceRule === "annual_floating" ? startDate : input.endDate;
  const { data, error } = await supabase.from("tour_availability_exceptions").insert({
    venue_id: venue.id,
    start_date: startDate,
    end_date: endDate,
    label: input.label?.trim() || null,
    recurrence_rule: recurrenceRule,
    ...floating,
  }).select("id").single<{ id: string }>();
  if (error || !data?.id) return { ok: false };
  return { ok: true, id: data.id };
}

export async function removeTourAvailabilityException(id: string): Promise<{ ok: boolean }> {
  if (!isSupabaseConfigured) return { ok: false };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tour_availability_exceptions")
    .delete()
    .eq("id", id)
    .eq("venue_id", venue.id)
    .select("id");
  return { ok: !error && (data?.length ?? 0) > 0 };
}

function enrichAppointmentContact(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  r: any,
): import("@/lib/tours/types").TourAppointment {
  const appt = mapAppointment(r);
  // Prefer live Lead identity when lead_id resolves. Stale contact_name must
  // not win over an attached Lead after a rename.
  appt.contactName = resolveTourContactDisplayName({
    contactName: appt.contactName,
    lead: r.leads ?? null,
  });
  return appt;
}

const TOUR_LIST_SELECT =
  "*, leads(first_name,last_name,partner_first_name,partner_last_name)";

export async function getTourAppointments(): Promise<import("@/lib/tours/types").TourAppointment[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();
  // Upcoming = soonest-first (scheduled_at asc). Past history is fetched
  // separately so a long past cannot push upcoming out of a single limit.
  // Archived tours are excluded here — list hygiene, not status change.
  const nowIso = new Date().toISOString();
  const select = TOUR_LIST_SELECT;
  // Cancelled (non-archived) are loaded for the Tours Cancelled section —
  // presentation discoverability only; status semantics unchanged.
  const [{ data: upcomingRows }, { data: completedRows }, { data: overdueRows }, { data: cancelledRows }] = await Promise.all([
    supabase
      .from("tour_appointments")
      .select(select)
      .eq("venue_id", venue.id)
      .eq("is_archived", false)
      .in("status", ["scheduled", "confirmed"])
      .gte("scheduled_at", nowIso)
      .order("scheduled_at", { ascending: true })
      .limit(50),
    supabase
      .from("tour_appointments")
      .select(select)
      .eq("venue_id", venue.id)
      .eq("is_archived", false)
      .in("status", ["completed", "no_show"])
      .order("scheduled_at", { ascending: false })
      .limit(50),
    supabase
      .from("tour_appointments")
      .select(select)
      .eq("venue_id", venue.id)
      .eq("is_archived", false)
      .in("status", ["scheduled", "confirmed"])
      .lt("scheduled_at", nowIso)
      .order("scheduled_at", { ascending: false })
      .limit(50),
    supabase
      .from("tour_appointments")
      .select(select)
      .eq("venue_id", venue.id)
      .eq("is_archived", false)
      .eq("status", "cancelled")
      .order("scheduled_at", { ascending: false })
      .limit(50),
  ]);
  // Completed/walk-in history: sort by actual occurrence when scheduled_at is null.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const completedSorted = (completedRows ?? []).slice().sort((a: any, b: any) => {
    const ac = a.actual_occurred_at ?? a.scheduled_at ?? "";
    const bc = b.actual_occurred_at ?? b.scheduled_at ?? "";
    return bc.localeCompare(ac);
  });
  const merged = [
    ...(upcomingRows ?? []),
    ...completedSorted,
    ...(overdueRows ?? []),
    ...(cancelledRows ?? []),
  ];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (merged as any[]).map(enrichAppointmentContact);
}

/** Archived Tours workspace section — recoverable history, not reporting exclusion. */
export async function getArchivedTourAppointments(): Promise<import("@/lib/tours/types").TourAppointment[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("tour_appointments")
    .select(TOUR_LIST_SELECT)
    .eq("venue_id", venue.id)
    .eq("is_archived", true)
    .order("scheduled_at", { ascending: false })
    .limit(100);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(enrichAppointmentContact);
}

export async function getTourAppointmentsForLead(leadId: string): Promise<import("@/lib/tours/types").TourAppointment[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();
  // Lead panel shows full tour history including archived rows.
  const { data } = await supabase
    .from("tour_appointments")
    .select(TOUR_LIST_SELECT)
    .eq("venue_id", venue.id)
    .eq("lead_id", leadId)
    .order("scheduled_at");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data ?? []) as any[]).map(enrichAppointmentContact);
}

export type TourArchiveActionResult = { ok: true } | { ok: false; message: string };

/** Soft-archive / restore — only flips is_archived; never mutates status or relationships. */
export async function setTourAppointmentArchived(
  appointmentId: string,
  isArchived: boolean,
): Promise<TourArchiveActionResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Database is not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue session." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tour_appointments")
    .update({ is_archived: isArchived })
    .eq("id", appointmentId)
    .eq("venue_id", venue.id)
    .select("id")
    .maybeSingle();
  if (error) return { ok: false, message: error.message };
  if (!data) return { ok: false, message: "Tour not found." };
  return { ok: true };
}

export type TourDeleteActionResult = { ok: true } | { ok: false; message: string };

/**
 * Guarded hard delete. Server enforces disposable/orphan criteria.
 * Never deletes leads/clients/events — only the tour_appointments row
 * (task_reminders CASCADE; protection/merge pointers SET NULL).
 */
export async function deleteTourAppointment(
  appointmentId: string,
): Promise<TourDeleteActionResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Database is not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue session." };
  const supabase = await createClient();
  const { data: row, error: loadErr } = await supabase
    .from("tour_appointments")
    .select("id, lead_id, contact_email, contact_name")
    .eq("id", appointmentId)
    .eq("venue_id", venue.id)
    .maybeSingle();
  if (loadErr) return { ok: false, message: loadErr.message };
  if (!row) return { ok: false, message: "Tour not found." };

  const guard = canHardDeleteTourAppointment({
    leadId: row.lead_id,
    contactEmail: row.contact_email,
    contactName: row.contact_name,
  });
  if (!guard.allowed) return { ok: false, message: guard.reason };

  const { error } = await supabase
    .from("tour_appointments")
    .delete()
    .eq("id", appointmentId)
    .eq("venue_id", venue.id);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapAppointment(r: any): import("@/lib/tours/types").TourAppointment {
  return {
    id: r.id,
    venueId: r.venue_id,
    leadId: r.lead_id ?? null,
    scheduledAt: r.scheduled_at ?? null,
    actualOccurredAt: r.actual_occurred_at ?? null,
    origin: r.origin === "walk_in" ? "walk_in" : "scheduled",
    durationMinutes: r.duration_minutes,
    status: r.status,
    contactName: r.contact_name ?? null,
    contactEmail: r.contact_email ?? null,
    contactPhone: r.contact_phone ?? null,
    eventType: r.event_type ?? null,
    eventDate: r.event_date ?? null,
    guestCount: r.guest_count ?? null,
    notes: r.notes ?? null,
    assignedTo: r.assigned_to ?? null,
    confirmedAt: r.confirmed_at ?? null,
    completedAt: r.completed_at ?? null,
    followUpSentAt: r.follow_up_sent_at ?? null,
    outcome: r.outcome ?? null,
    cancellationReason: r.cancellation_reason ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at ?? null,
    confirmationRequestedAt: r.confirmation_requested_at ?? null,
    confirmationSource: r.confirmation_source ?? null,
    isArchived: Boolean(r.is_archived),
  };
}

// ── Coordinator Tour Scheduling — schedule/reschedule/cancel from a Lead -------
//
// Guiding principle: the Lead owns the scheduling workflow; the scheduling
// engine (business hours, conflict detection, tour_appointments) stays the
// single source of truth. These call the exact same conflict-checked RPCs
// the public widget's book_tour() uses (via a shared internal SQL
// function) — never a second implementation of "is this slot free."

export async function getCoordinatorTourSlots(
  startDate: string,
  endDate: string,
  excludeAppointmentId?: string | null,
): Promise<TourSlot[]> {
  if (!isSupabaseConfigured) return [];
  const supabase = await createClient();
  // Omit exclude when null/undefined so two-arg PostgREST callers (Schedule,
  // Settings preview) keep using the default null path after the migration
  // drops the old (date, date) overload in favor of a defaulted third arg.
  const baseArgs = { p_start_date: startDate, p_end_date: endDate };
  if (!excludeAppointmentId) {
    const { data } = await supabase.rpc("get_coordinator_tour_slots", baseArgs);
    if (!data || (data as Record<string, unknown>).error) return [];
    return ((data as Record<string, unknown>).slots ?? []) as TourSlot[];
  }

  const { data, error } = await supabase.rpc("get_coordinator_tour_slots", {
    ...baseArgs,
    p_exclude_appointment_id: excludeAppointmentId,
  });
  // Pre-migration Sandbox still exposes only (date, date). Fall back so the
  // Reschedule sheet remains usable until 20261427200000 is applied; self-
  // exclusion then becomes authoritative.
  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("Could not find the function") || error.code === "PGRST202") {
      const fallback = await supabase.rpc("get_coordinator_tour_slots", baseArgs);
      if (!fallback.data || (fallback.data as Record<string, unknown>).error) return [];
      return ((fallback.data as Record<string, unknown>).slots ?? []) as TourSlot[];
    }
    return [];
  }
  if (!data || (data as Record<string, unknown>).error) return [];
  return ((data as Record<string, unknown>).slots ?? []) as TourSlot[];
}

const TOUR_RPC_ERRORS: Record<string, string> = {
  unauthorized: "Session expired.",
  lead_not_found: "This lead could not be found.",
  not_found: "This tour could not be found.",
  slot_taken: "This slot was just booked. Please choose another time.",
  slot_too_soon: "Please choose a time further in advance.",
  slot_too_far: "This slot is too far in the future.",
  venue_closed: "The venue is closed that day — please choose another date.",
  not_reschedulable: "This tour can't be rescheduled — it's already cancelled, completed, or marked no-show.",
  invalid_status: "That's not a valid tour status.",
};

async function sendScheduledEmailForAppointment(
  appointmentId: string,
  leadId: string,
  relationshipId: string | null,
  venueId: string,
  venueName: string,
  primaryColor: string | null,
  scheduledAt: string,
  duration: number,
  contactEmail: string | null,
  contactName: string | null,
  timezone?: string | null,
  brand?: ReturnType<typeof emailBrandFromVenue>,
) {
  try {
    const supabase = await createClient();
    const { data: appt } = await supabase.from("tour_appointments")
      .select("confirm_token")
      .eq("id", appointmentId)
      .eq("venue_id", venueId)
      .maybeSingle<{ confirm_token: string }>();
    if (!appt?.confirm_token) {
      return { ok: false as const, message: "This tour has no confirmation link yet." };
    }
    return await sendTourScheduled({
      venueId, leadId, relationshipId, contactEmail, contactName, venueName, primaryColor,
      brand, scheduledAt, durationMinutes: duration, confirmToken: appt.confirm_token, timezone,
    });
  } catch (err) {
    console.error("sendTourScheduled failed:", err);
    return { ok: false as const, message: "The scheduled tour email was not sent." };
  }
}

export type TourSendPreviewResult =
  | { ok: true; preview: TourCustomerSendPreview }
  | { ok: false; error: string };

export async function previewScheduleTourEmail(leadId: string, slotStart: string): Promise<TourSendPreviewResult> {
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, error: "Session expired." };
  const supabase = await createClient();
  const { data: lead } = await supabase.from("leads")
    .select("first_name, last_name, email")
    .eq("id", leadId).eq("venue_id", venue.id)
    .maybeSingle<{ first_name: string; last_name: string; email: string | null }>();
  if (!lead) return { ok: false, error: "This lead could not be found." };
  const { data: settings } = await supabase.from("venues")
    .select("tour_duration_minutes")
    .eq("id", venue.id)
    .maybeSingle<{ tour_duration_minutes: number }>();
  const duration = settings?.tour_duration_minutes ?? 60;
  const contactName = `${lead.first_name} ${lead.last_name}`.trim();
  // Preview before an appointment exists — placeholder token is illustrative only.
  return {
    ok: true,
    preview: previewTourScheduled({
      venueId: venue.id,
      leadId,
      relationshipId: null,
      contactEmail: lead.email,
      contactName,
      venueName: venue.name,
      primaryColor: venue.primaryColor,
      brand: emailBrandFromVenue(venue),
      scheduledAt: slotStart,
      durationMinutes: duration,
      confirmToken: "preview",
      timezone: venue.timezone,
    }, "schedule"),
  };
}

export async function previewRescheduleTourEmail(appointmentId: string, slotStart: string): Promise<TourSendPreviewResult> {
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, error: "Session expired." };
  const supabase = await createClient();
  const { data: appt } = await supabase.from("tour_appointments")
    .select("lead_id, contact_name, contact_email, contact_phone, duration_minutes, status, confirm_token")
    .eq("id", appointmentId).eq("venue_id", venue.id)
    .maybeSingle<{ lead_id: string | null; contact_name: string | null; contact_email: string | null; contact_phone: string | null; duration_minutes: number; status: string; confirm_token: string }>();
  if (!appt) return { ok: false, error: "This tour could not be found." };
  if (appt.status === "cancelled" || appt.status === "completed" || appt.status === "no_show") {
    return { ok: false, error: "This tour can't be rescheduled — it's already cancelled, completed, or marked no-show." };
  }
  const recipient = await resolveTourRecipientFromAppt(supabase, appt);
  return {
    ok: true,
    preview: previewTourScheduled({
      venueId: venue.id,
      leadId: appt.lead_id ?? "",
      relationshipId: recipient.relationshipId,
      contactEmail: recipient.contactEmail,
      contactName: recipient.contactName,
      venueName: venue.name,
      primaryColor: venue.primaryColor,
      brand: emailBrandFromVenue(venue),
      scheduledAt: slotStart,
      durationMinutes: appt.duration_minutes,
      confirmToken: appt.confirm_token,
      timezone: venue.timezone,
    }, "reschedule"),
  };
}

export async function previewTourConfirmationRequestEmail(appointmentId: string): Promise<TourSendPreviewResult> {
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, error: "Session expired." };
  const supabase = await createClient();
  const { data: appt } = await supabase.from("tour_appointments")
    .select("status, lead_id, contact_name, contact_email, contact_phone, scheduled_at, duration_minutes, confirm_token")
    .eq("id", appointmentId).eq("venue_id", venue.id)
    .maybeSingle<{ status: string; lead_id: string | null; contact_name: string | null; contact_email: string | null; contact_phone: string | null; scheduled_at: string; duration_minutes: number; confirm_token: string }>();
  if (!appt) return { ok: false, error: "This tour could not be found." };
  if (appt.status !== "scheduled") return { ok: false, error: "Only a Scheduled tour can have a confirmation request sent." };
  const recipient = await resolveTourRecipientFromAppt(supabase, appt);
  return {
    ok: true,
    preview: previewTourConfirmationRequest({
      venueId: venue.id,
      relationshipId: recipient.relationshipId,
      contactEmail: recipient.contactEmail,
      contactName: recipient.contactName,
      venueName: venue.name,
      primaryColor: venue.primaryColor,
      brand: emailBrandFromVenue(venue),
      scheduledAt: appt.scheduled_at,
      durationMinutes: appt.duration_minutes,
      confirmToken: appt.confirm_token,
      timezone: venue.timezone,
    }),
  };
}

export async function scheduleTourForLead(leadId: string, slotStart: string, notes?: string): Promise<CoordinatorTourResult> {
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, error: "Session expired." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("book_tour_for_lead", { p_lead_id: leadId, p_slot_start: slotStart, p_notes: notes ?? null });
  if (error) {
    const fail = tourCapacityFailureFromUnknown(error);
    return { ok: false, error: fail ? TOUR_RPC_ERRORS.slot_taken : error.message };
  }
  const d = data as Record<string, unknown>;
  if (!d?.ok) return { ok: false, error: TOUR_RPC_ERRORS[d?.error as string] ?? "Could not schedule this tour." };

  const result = {
    ok: true as const,
    appointmentId: d.appointmentId as string,
    leadId: d.leadId as string,
    relationshipId: (d.relationshipId as string | null) ?? null,
    scheduledAt: d.scheduledAt as string,
    venueName: d.venueName as string,
    venueId: d.venueId as string,
    duration: d.duration as number,
    contactName: (d.contactName as string | null) ?? null,
    contactEmail: (d.contactEmail as string | null) ?? null,
    contactPhone: (d.contactPhone as string | null) ?? null,
  };

  const confirmationEmail = await sendScheduledEmailForAppointment(
    result.appointmentId, result.leadId, result.relationshipId, result.venueId, result.venueName,
    venue.primaryColor, result.scheduledAt, result.duration, result.contactEmail, result.contactName, venue.timezone,
    emailBrandFromVenue(venue),
  );

  // Tour Scheduled is a real Sales Pipeline stage. Forward-only — never
  // regresses Booked/Lost or stages already past tour_scheduled.
  await advanceLeadSalesStageIfForward(leadId, "tour_scheduled")
    .catch((err) => console.error("Lead stage advance on tour scheduling failed:", err));
  await repairLeadTourScheduledColumnForCurrentVenue(leadId)
    .catch((err) => console.error("Lead board column repair on tour scheduling failed:", err));

  // Opt-in automations (e.g. Tour Requested nurture) stop when a tour is booked,
  // even if sales_stage was already tour_scheduled / pipeline column unchanged.
  if (result.relationshipId) {
    try {
      const { exitOptInEnrollmentsOnStageChange } = await import("@/lib/message-sequences/repository");
      await exitOptInEnrollmentsOnStageChange(supabase, result.venueId, result.relationshipId);
    } catch (err) {
      console.error("Series exit on tour schedule (exit_on_stage_change) failed:", err);
    }
  }

  const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
  void enqueueGoogleCalendarSync(result.venueId, "tour", result.appointmentId, "upsert");

  // Public booking already schedules these. A tour booked by staff needs the same day-before reminders.
  await scheduleTourRemindersForAppointment(supabase, {
    venueId: result.venueId,
    appointmentId: result.appointmentId,
    scheduledAt: result.scheduledAt,
    contactEmail: result.contactEmail,
  }).catch((err) => console.error("Tour reminder schedule failed:", err));

  return { ...result, confirmationEmail };
}

/** Staff-generated, venue-bound public scheduler for an existing Lead. */
export async function getLeadPublicTourSchedulingUrl(leadId: string): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  const supabase = await createClient();
  const { data: lead } = await supabase
    .from("leads")
    .select("id, sales_stage")
    .eq("id", leadId)
    .eq("venue_id", venue.id)
    .maybeSingle<{ id: string; sales_stage: string | null }>();
  if (!lead || !isOpenLeadLifecycle(lead.sales_stage)) return null;
  const { data: settings } = await supabase
    .from("venues")
    .select("tour_embed_key, tour_scheduling_enabled")
    .eq("id", venue.id)
    .maybeSingle<{ tour_embed_key: string | null; tour_scheduling_enabled: boolean }>();
  if (!settings?.tour_scheduling_enabled || !settings.tour_embed_key) return null;
  const secret = requireTourOriginSigningSecret();
  const token = createTourOriginToken({ venueId: venue.id, leadId: lead.id }, secret);
  return publicTourSchedulingPathForLead(settings.tour_embed_key, token);
}

export async function rescheduleTour(appointmentId: string, newSlotStart: string): Promise<CoordinatorTourResult> {
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, error: "Session expired." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("reschedule_tour", { p_appointment_id: appointmentId, p_new_slot_start: newSlotStart });
  if (error) {
    const fail = tourCapacityFailureFromUnknown(error);
    return { ok: false, error: fail ? TOUR_RPC_ERRORS.slot_taken : error.message };
  }
  const d = data as Record<string, unknown>;
  if (!d?.ok) return { ok: false, error: TOUR_RPC_ERRORS[d?.error as string] ?? "Could not reschedule this tour." };

  const result = {
    ok: true as const,
    appointmentId,
    leadId: d.leadId as string,
    relationshipId: null as string | null,
    scheduledAt: d.scheduledAt as string,
    oldScheduledAt: d.oldScheduledAt as string,
    venueName: d.venueName as string,
    venueId: d.venueId as string,
    duration: d.duration as number,
    contactName: (d.contactName as string | null) ?? null,
    contactEmail: (d.contactEmail as string | null) ?? null,
    contactPhone: (d.contactPhone as string | null) ?? null,
  };

  // Relationship id isn't returned by reschedule_tour (the row already
  // exists) — resolve it the same way the Lead page already does.
  if (result.leadId) {
    const { data: leadRow } = await supabase.from("leads").select("relationship_id").eq("id", result.leadId).maybeSingle<{ relationship_id: string | null }>();
    result.relationshipId = leadRow?.relationship_id ?? null;
  }

  const confirmationEmail = await sendScheduledEmailForAppointment(
    result.appointmentId, result.leadId, result.relationshipId, result.venueId, result.venueName,
    venue.primaryColor, result.scheduledAt, result.duration, result.contactEmail, result.contactName, venue.timezone,
    emailBrandFromVenue(venue),
  );

  const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
  void enqueueGoogleCalendarSync(result.venueId, "tour", result.appointmentId, "upsert");

  // The old day-before reminder belongs to the previous time.
  await replaceTourReminders(supabase, {
    venueId: result.venueId,
    appointmentId: result.appointmentId,
    scheduledAt: result.scheduledAt,
    contactEmail: result.contactEmail,
  }).catch((err) => console.error("Tour reminder reschedule failed:", err));

  if (result.leadId) {
    await retireStaleTourAlerts(supabase, result.venueId, result.leadId, "rescheduled");
    await supabase.rpc("create_venue_notification", {
      p_venue_id: result.venueId,
      p_event_id: null,
      p_type: "tour_scheduled",
      p_title: "Tour scheduled",
      p_body: `${result.contactName ?? "A prospect"} rescheduled their tour.`,
      p_link: `/leads/${result.leadId}`,
      p_emoji: "🗓️",
    });
  }

  return { ...result, confirmationEmail };
}

async function retireStaleTourAlerts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  leadId: string,
  reason: "cancelled" | "rescheduled",
): Promise<void> {
  const body = reason === "cancelled"
    ? "This tour was cancelled."
    : "This tour was rescheduled. The earlier confirmation no longer matches the live time.";
  await supabase
    .from("venue_notifications")
    .update({ body, title: reason === "cancelled" ? "Tour cancelled" : "Tour rescheduled" })
    .eq("venue_id", venueId)
    .eq("link", `/leads/${leadId}`)
    .in("type", ["tour_confirmed", "tour_scheduled"]);
}

async function releaseLeadIfNoLiveTour(
  supabase: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  leadId: string,
): Promise<void> {
  await releaseLeadAfterCancelledTour(supabase, venueId, leadId);
}

const STATUS_TO_SIGNAL: Record<string, string> = {
  completed: "tour_attended",
  cancelled: "tour_cancelled",
  no_show:   "tour_cancelled",
};
const POST_TOUR_STATUSES = new Set(["completed", "no_show", "cancelled"]);

/**
 * Confirm / Complete / No-show / Cancel — one implementation, two callers:
 * PATCH /api/tours/status (the Tours page's own dropdown, already built)
 * and the new "Reschedule / Cancel" actions on the Lead page. Previously
 * this logic lived only inside the route handler; extracted here so a
 * second entry point doesn't mean a second implementation of what
 * completing, no-showing, or cancelling a tour actually does — including
 * the real side effects (post-tour automation, signal tracking, clearing
 * pending reminders) that already existed and must not be dropped or
 * duplicated by a naive rewrite.
 */
export type UpdateTourStatusOptions = {
  /**
   * Venue-local actual occurrence (YYYY-MM-DD + HH:MM). Optional.
   * Never inferred from click time. When omitted, actual_occurred_at is left unchanged.
   */
  actualDate?: string;
  actualTime?: string;
  /** Optional staff-facing outcome note (stored on tour_appointments.notes). */
  notes?: string | null;
  /**
   * Staff correction of an existing outcome (Edit outcome / Undo).
   * Updates status + notes without customer emails, post-tour enrollment,
   * or duplicate automation side effects.
   */
  staffCorrection?: boolean;
};

export async function updateTourStatus(
  appointmentId: string,
  status: "scheduled" | "confirmed" | "completed" | "cancelled" | "no_show",
  reason?: string,
  options?: UpdateTourStatusOptions,
): Promise<SimpleTourResult> {
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, error: "Session expired." };
  const supabase = await createClient();
  const staffCorrection = Boolean(options?.staffCorrection);

  const { data: appt } = await supabase.from("tour_appointments")
    .select("status, lead_id, contact_name, contact_email, contact_phone, scheduled_at, duration_minutes, actual_occurred_at, notes, cancellation_reason")
    .eq("id", appointmentId).eq("venue_id", venue.id)
    .maybeSingle<{
      status: string;
      lead_id: string | null;
      contact_name: string | null;
      contact_email: string | null;
      contact_phone: string | null;
      scheduled_at: string | null;
      duration_minutes: number;
      actual_occurred_at: string | null;
      notes: string | null;
      cancellation_reason: string | null;
    }>();
  if (!appt) return { ok: false, error: "This tour could not be found." };

  const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
  const noteText = options?.notes !== undefined
    ? (options.notes?.trim() || null)
    : (reason !== undefined && status !== "cancelled" ? (reason.trim() || null) : undefined);
  if (noteText !== undefined) patch.notes = noteText;

  // Leaving a terminal outcome must clear stale active metadata. scheduled_at
  // is never rewritten. Historical lead_activities / audit rows stay as-is.
  if (appt.status === "completed" && status !== "completed") {
    patch.completed_at = null;
    patch.actual_occurred_at = null;
  }
  if (appt.status === "cancelled" && status !== "cancelled") {
    patch.cancellation_reason = null;
  }

  if (status === "cancelled") {
    const cancelNote = reason?.trim() || (options?.notes?.trim() || null);
    patch.cancellation_reason = cancelNote;
    if (options?.notes !== undefined || reason !== undefined) {
      patch.notes = cancelNote;
    }
  }
  if (status === "completed") {
    if (appt.status !== "completed") {
      patch.completed_at = new Date().toISOString();
    }
    // Explicit actual only — never invent from now(), never rewrite scheduled_at.
    const actualDate = options?.actualDate?.trim();
    const actualTime = options?.actualTime?.trim().slice(0, 5);
    if (actualDate && actualTime) {
      const actualOccurredAt = venueLocalToUtcIso(actualDate, actualTime, venue.timezone);
      if (actualOccurrenceIsFuture(actualOccurredAt)) {
        return { ok: false, error: FUTURE_ACTUAL_OCCURRENCE_MESSAGE };
      }
      patch.actual_occurred_at = actualOccurredAt;
    }
  }
  // Manual confirm is the only place confirmation_source becomes 'manual'.
  // The other path, 'prospect_link', is set only by confirm_tour_by_token().
  // When the tour newly becomes confirmed, send the confirmed-language
  // customer email (Add to Calendar) — same content as the prospect-link path.
  const becameConfirmed = status === "confirmed" && appt.status !== "confirmed";
  if (becameConfirmed) {
    patch.confirmed_at = new Date().toISOString();
    patch.confirmation_source = "manual";
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: saved, error } = await (supabase.from("tour_appointments") as any)
    .update(patch)
    .eq("id", appointmentId)
    .eq("venue_id", venue.id)
    .select("id, status, scheduled_at, actual_occurred_at, completed_at, notes, cancellation_reason")
    .maybeSingle();
  if (error) {
    const fail = tourCapacityFailureFromUnknown(error);
    return { ok: false, error: fail ? TOUR_RPC_ERRORS.slot_taken : error.message };
  }
  if (!saved || saved.status !== status) {
    return { ok: false, error: "This tour could not be updated." };
  }

  if (staffCorrection && appt.lead_id && appt.status !== status) {
    void supabase.from("lead_activities").insert({
      venue_id: venue.id,
      lead_id: appt.lead_id,
      type: "tour_outcome_corrected",
      title: "Tour outcome updated",
      description: `Tour outcome changed from ${appt.status} to ${status}.`,
    }).then(null, () => {});
  }

  if (becameConfirmed && !staffCorrection) {
    const recipient = await resolveTourRecipientFromAppt(supabase, appt);
    await persistEmptyTourContactFromLead(supabase, venue.id, appointmentId, appt, recipient);
    if (appt.lead_id) {
      void supabase.from("lead_activities").insert({
        venue_id: venue.id, lead_id: appt.lead_id, type: "tour_confirmed", title: "Tour confirmed",
        description: `Tour for ${recipient.contactName ?? appt.contact_name ?? "the prospect"} marked confirmed manually.`,
      }).then(null, () => {});
    }
    // Confirmation email needs a booked slot. Walk-ins have null scheduled_at
    // and are recorded completed, not confirmed — so this path is scheduled-only.
    const scheduledAt = appt.scheduled_at;
    if (scheduledAt) {
      void (async () => {
        await sendTourConfirmation({
          venueId: venue.id,
          leadId: appt.lead_id ?? "",
          relationshipId: recipient.relationshipId,
          contactEmail: recipient.contactEmail,
          contactName: recipient.contactName,
          venueName: venue.name,
          primaryColor: venue.primaryColor,
          brand: emailBrandFromVenue(venue),
          scheduledAt,
          durationMinutes: appt.duration_minutes,
          timezone: venue.timezone,
        });
      })().catch((err) => console.error("sendTourConfirmation failed:", err));
    }
  }

  if (status === "cancelled" || status === "no_show" || status === "completed") {
    await cancelPendingTourReminders(supabase, appointmentId);
  }

  if (status === "cancelled" && !staffCorrection && appt.status !== "cancelled") {
    const recipient = await resolveTourRecipientFromAppt(supabase, appt);
    if (appt.scheduled_at && recipient.contactEmail) {
      void sendTourCancelled({
        venueId: venue.id,
        relationshipId: recipient.relationshipId,
        contactEmail: recipient.contactEmail,
        contactName: recipient.contactName,
        venueName: venue.name,
        scheduledAt: appt.scheduled_at,
        timezone: venue.timezone,
        brand: emailBrandFromVenue(venue),
      }).catch((err) => console.error("sendTourCancelled failed:", err));
    }
    if (appt.lead_id) {
      await retireStaleTourAlerts(supabase, venue.id, appt.lead_id, "cancelled");
      await releaseLeadIfNoLiveTour(supabase, venue.id, appt.lead_id);
    }
  }

  if (
    (status === "scheduled" || status === "confirmed")
    && POST_TOUR_STATUSES.has(appt.status)
    && saved.scheduled_at
  ) {
    await restoreTourRemindersIfNeeded(supabase, {
      venueId: venue.id,
      appointmentId,
      scheduledAt: saved.scheduled_at,
      contactEmail: appt.contact_email,
    }).catch((err) => console.error("Tour reminder restore failed:", err));
  }

  if (!staffCorrection && POST_TOUR_STATUSES.has(status) && appt.status !== status) {
    const { runPostTourAutomation } = await import("@/lib/tours/post-tour");
    void runPostTourAutomation(
      { supabase, appointmentId, venueId: venue.id, leadId: appt.lead_id, contactName: appt.contact_name, scheduledAt: appt.scheduled_at, cancelledByStaff: status === "cancelled" },
      status,
    ).catch((err) => console.error("[post-tour]", err));

    const signalType = STATUS_TO_SIGNAL[status];
    if (signalType && appt.lead_id) {
      void supabase.from("lead_signal_events").insert({
        venue_id: venue.id, lead_id: appt.lead_id, signal_type: signalType,
        signal_strength: status === "completed" ? 3 : 1,
        metadata: { appointment_id: appointmentId, status },
      }).then(null, () => {});
    }

    // Tour Completed is its own lead stage. Forward-only — never pulls a lead
    // back from Proposal Sent, Booked, or Lost.
    if (status === "completed" && appt.lead_id) {
      await advanceLeadSalesStageIfForward(appt.lead_id, "tour_completed")
        .catch((err) => console.error("Lead stage advance on tour completion failed:", err));
    }

    // Tour Completed Automation trigger — same path as lead_created / lead_stage_changed.
    if (status === "completed" && appt.lead_id) {
      void (async () => {
        const { data: lead } = await supabase.from("leads").select("relationship_id")
          .eq("id", appt.lead_id!).maybeSingle<{ relationship_id: string | null }>();
        if (!lead?.relationship_id) return;
        const { triggerSequencesForRelationship } = await import("@/lib/message-sequences/service");
        await triggerSequencesForRelationship(
          supabase, venue.id, lead.relationship_id, "tour_completed",
        );
      })().catch((e) => console.error("Series enrollment (tour_completed) failed:", e));
    }
  }

  const { enqueueGoogleCalendarSync } = await import("@/lib/google-calendar/queue");
  const gcalOp = status === "cancelled" || status === "no_show" ? "delete" : "upsert";
  void enqueueGoogleCalendarSync(venue.id, "tour", appointmentId, gcalOp);

  return {
    ok: true,
    status: saved.status,
    scheduledAt: saved.scheduled_at ?? null,
    actualOccurredAt: saved.actual_occurred_at ?? null,
    completedAt: saved.completed_at ?? null,
  };
}

/**
 * Send Confirmation Request — a distinct, explicit action from Mark as
 * Confirmed. This never changes status; it only records that a request went
 * out (confirmation_requested_at) and sends the email. Status only becomes
 * Confirmed when the prospect clicks their link (confirm_tour_by_token) or
 * a staff member explicitly marks it (updateTourStatus, above).
 */
export async function requestTourConfirmation(appointmentId: string): Promise<SimpleTourResult> {
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, error: "Session expired." };
  const supabase = await createClient();

  const { data: appt } = await supabase.from("tour_appointments")
    .select("status, lead_id, contact_name, contact_email, contact_phone, scheduled_at, duration_minutes, confirm_token")
    .eq("id", appointmentId).eq("venue_id", venue.id)
    .maybeSingle<{ status: string; lead_id: string | null; contact_name: string | null; contact_email: string | null; contact_phone: string | null; scheduled_at: string; duration_minutes: number; confirm_token: string }>();
  if (!appt) return { ok: false, error: "This tour could not be found." };
  if (appt.status !== "scheduled") return { ok: false, error: "Only a Scheduled tour can have a confirmation request sent." };

  const recipient = await resolveTourRecipientFromAppt(supabase, appt);
  await persistEmptyTourContactFromLead(supabase, venue.id, appointmentId, appt, recipient);

  const sendResult = await sendTourConfirmationRequest({
    venueId: venue.id, relationshipId: recipient.relationshipId, contactEmail: recipient.contactEmail, contactName: recipient.contactName,
    venueName: venue.name, primaryColor: venue.primaryColor, brand: emailBrandFromVenue(venue),
    scheduledAt: appt.scheduled_at,
    durationMinutes: appt.duration_minutes, confirmToken: appt.confirm_token, timezone: venue.timezone,
  });
  if (!sendResult.ok) return { ok: false, error: sendResult.message ?? "Could not send the confirmation request." };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (supabase.from("tour_appointments") as any)
    .update({ confirmation_requested_at: new Date().toISOString() })
    .eq("id", appointmentId).eq("venue_id", venue.id);

  if (appt.lead_id) {
    void supabase.from("lead_activities").insert({
      venue_id: venue.id, lead_id: appt.lead_id, type: "tour_confirmation_requested", title: "Confirmation request sent",
      description: `Sent a tour confirmation request to ${appt.contact_name ?? "the prospect"}.`,
    }).then(null, () => {});
  }

  return { ok: true };
}

// ── Public confirmation link (no auth) ----------------------------------------

export type PublicTourByToken = {
  status: "scheduled" | "confirmed" | "completed" | "cancelled" | "no_show";
  scheduledAt: string;
  durationMinutes: number;
  contactName: string | null;
  venueName: string;
  primaryColor: string;
  logoUrl: string | null;
  timezone: string | null;
};

export async function getTourByConfirmToken(token: string): Promise<PublicTourByToken | null> {
  if (!isSupabaseConfigured) return null;
  const supabase = await createClient();
  const { data } = await supabase.rpc("get_tour_by_confirm_token", { p_token: token });
  if (!data || (data as Record<string, unknown>).error) return null;
  const d = data as Record<string, unknown>;
  return {
    status: d.status as PublicTourByToken["status"],
    scheduledAt: d.scheduledAt as string,
    durationMinutes: d.durationMinutes as number,
    contactName: (d.contactName as string | null) ?? null,
    venueName: d.venueName as string,
    primaryColor: d.primaryColor as string,
    logoUrl: (d.logoUrl as string | null) ?? null,
    timezone: (d.timezone as string | null) ?? null,
  };
}

export async function confirmTourByToken(token: string): Promise<{ ok: boolean; error?: string; alreadyConfirmed?: boolean }> {
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };
  const { venueClosedForConfirmToken } = await import("@/lib/venue/closed-client-surface");
  const { CLOSED_TOUR_CONFIRM_TITLE } = await import("@/lib/venue/closed-public-intake");
  if (await venueClosedForConfirmToken(token)) {
    return { ok: false, error: CLOSED_TOUR_CONFIRM_TITLE };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("confirm_tour_by_token", { p_token: token });
  if (error) return { ok: false, error: error.message };
  const d = data as Record<string, unknown>;
  if (!d?.ok) {
    return { ok: false, error: d?.error === "not_confirmable" ? "This tour is no longer available to confirm." : "This confirmation link isn't valid." };
  }
  const alreadyConfirmed = Boolean(d.alreadyConfirmed);
  // Fresh confirmation only — never re-send on alreadyConfirmed.
  if (!alreadyConfirmed) {
    void (async () => {
      const admin = createAdminClient();
      const { data: appt } = await admin.from("tour_appointments")
        .select("id, venue_id, lead_id, contact_email, contact_name, scheduled_at, duration_minutes, venues(name, primary_color, timezone, logo_url, email_signature, email, phone, email_footer_show_signature, email_footer_show_email, email_footer_show_phone)")
        .eq("confirm_token", token)
        .maybeSingle<{
          id: string; venue_id: string; lead_id: string | null;
          contact_email: string | null; contact_name: string | null;
          scheduled_at: string; duration_minutes: number;
          venues: {
            name: string;
            primary_color: string | null;
            timezone: string | null;
            logo_url: string | null;
            email_signature: string | null;
            email: string | null;
            phone: string | null;
          } | null;
        }>();
      if (!appt) return;
      const recipient = await resolveTourRecipientFromAppt(admin, appt);
      await persistEmptyTourContactFromLead(admin, appt.venue_id, appt.id, appt, recipient);
      await sendTourConfirmation({
        venueId: appt.venue_id,
        leadId: appt.lead_id ?? "",
        relationshipId: recipient.relationshipId,
        contactEmail: recipient.contactEmail,
        contactName: recipient.contactName,
        venueName: appt.venues?.name ?? "Venue",
        primaryColor: appt.venues?.primary_color ?? null,
        brand: emailBrandFromVenue(appt.venues),
        scheduledAt: appt.scheduled_at,
        durationMinutes: appt.duration_minutes,
        timezone: appt.venues?.timezone ?? null,
      });
    })().catch((err) => console.error("sendTourConfirmation failed:", err));
  }
  return { ok: true, alreadyConfirmed };
}

export async function updateTourOutcome(
  appointmentId: string,
  patch: { outcome?: string | null; notes?: string | null; followUpSentAt?: string | null },
): Promise<{ ok: boolean }> {
  if (!isSupabaseConfigured) return { ok: false };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false };
  const supabase = await createClient();
  const dbPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.outcome !== undefined) dbPatch.outcome = patch.outcome;
  if (patch.notes !== undefined) dbPatch.notes = patch.notes;
  if (patch.followUpSentAt !== undefined) dbPatch.follow_up_sent_at = patch.followUpSentAt;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from("tour_appointments") as any).update(dbPatch).eq("id", appointmentId).eq("venue_id", venue.id);
  return { ok: !error };
}

/** Occupying scheduled/confirmed tours still on this lead's calendar. */
export async function getOccupyingToursForLead(
  leadId: string,
): Promise<{ ok: true; tours: OccupyingTourForDrag[] } | { ok: false; message: string }> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Session expired." };
  const supabase = await createClient();
  const { data: lead } = await supabase
    .from("leads")
    .select("id")
    .eq("id", leadId)
    .eq("venue_id", venue.id)
    .maybeSingle<{ id: string }>();
  if (!lead) return { ok: false, message: "Lead not found." };

  const [{ data, error }, timezone] = await Promise.all([
    supabase
      .from("tour_appointments")
      .select("id, status, scheduled_at")
      .eq("venue_id", venue.id)
      .eq("lead_id", leadId)
      .in("status", ["scheduled", "confirmed"])
      .not("scheduled_at", "is", null)
      .order("scheduled_at", { ascending: true }),
    getVenueTimezone(supabase, venue.id),
  ]);
  if (error) return { ok: false, message: "Could not check this lead's tours." };

  const now = Date.now();
  const tours: OccupyingTourForDrag[] = [];
  for (const row of (data ?? []) as { id: string; status: string; scheduled_at: string | null }[]) {
    if ((row.status !== "scheduled" && row.status !== "confirmed") || !row.scheduled_at) continue;
    const display = formatVenueLocalTourDisplay(row.scheduled_at, timezone);
    tours.push({
      id: row.id,
      status: row.status,
      scheduledAt: row.scheduled_at,
      dateLabel: display.dateLabel,
      timeLabel: display.timeLabel,
      stillAhead: new Date(row.scheduled_at).getTime() > now,
    });
  }
  return { ok: true, tours };
}
