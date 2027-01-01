/**
 * Leads data access layer.
 * The ONLY place that talks to leads/lead_notes/lead_tasks tables.
 * Maps snake_case rows to camelCase domain types. Server-only.
 */
import { createClient } from "@/integrations/supabase/server";
import { normalizeEventType } from "@/lib/event-types/canonical";
import { normalizeVenuePhoneInput } from "@/lib/sms/phone";
import { identityRpcFields } from "@/lib/identity/decision";
import { LeadTourWriteError, resolveLeadTourWrite } from "@/lib/leads/relationship-tour";
import type { ExistingLeadTour } from "@/lib/leads/relationship-tour";
import { TourCapacityWriteError, tourCapacityFailureFromUnknown } from "@/lib/tours/occupancy";
import { actualOccurrenceIsFuture, FUTURE_ACTUAL_OCCURRENCE_MESSAGE } from "@/lib/tours/occurrence-clock";
import { getVenueTimezone, utcToVenueLocalParts, venueLocalToUtcIso } from "@/lib/venue/timezone";
import type {
  Lead,
  LeadActivity,
  LeadInput,
  LeadNote,
  LeadStatus,
  LeadTask,
  LeadWithDetails,
  RelationshipInput,
  TaskInput,
} from "@/lib/leads/types";
import { isSalesStage, migrateLegacyStatusToSalesStage, type SalesStage } from "@/lib/leads/sales-stages";
import { leadImportFingerprint } from "@/lib/import/venue-controlled-match";
import {
  LEADS_LIST_COUNTS_RPC,
  LEADS_LIST_PAGE_RPC,
  LEADS_LIST_ROWS_RPC,
} from "@/lib/leads/list-page-query";
import {
  LEADS_PAGE_SIZE,
  type LeadsListAttention,
  type LeadsListPageResult,
  type LeadsListParams,
  type LeadsListSort,
} from "@/lib/leads/list-query";

type DbClient = Awaited<ReturnType<typeof createClient>>;

// ---- tour appointments (canonical source — Program 2 Phase 1a) --------------
//
// tour_appointments is the single source of truth for "does this lead have a
// tour scheduled," regardless of whether it was booked through the public
// widget or scheduled manually by a coordinator. leads.tour_date/tour_time/
// tour_completed/tour_notes no longer exist (dropped in
// 20260718000000_program2_phase1a_canonical_tour_scheduling.sql) — every
// reader and writer goes through the functions below instead.

export type LeadTourInfo = {
  tourDate: string | null;
  tourTime: string | null;
  tourCompleted: boolean;
  tourNotes: string | null;
  tourScheduledDate: string | null;
  tourScheduledTime: string | null;
  tourActualDate: string | null;
  tourActualTime: string | null;
  tourCompletedAt: string | null;
};

export const EMPTY_TOUR: LeadTourInfo = {
  tourDate: null,
  tourTime: null,
  tourCompleted: false,
  tourNotes: null,
  tourScheduledDate: null,
  tourScheduledTime: null,
  tourActualDate: null,
  tourActualTime: null,
  tourCompletedAt: null,
};

type TourAppointmentRow = {
  id?: string;
  lead_id?: string | null;
  scheduled_at: string | null;
  actual_occurred_at?: string | null;
  completed_at?: string | null;
  origin?: string | null;
  status: string;
  notes: string | null;
};

function tourInfoFromAppointment(row: TourAppointmentRow | null | undefined, timezone: string | null): LeadTourInfo {
  if (!row) return EMPTY_TOUR;
  const scheduledParts = row.scheduled_at ? utcToVenueLocalParts(row.scheduled_at, timezone) : null;
  const actualParts = row.actual_occurred_at ? utcToVenueLocalParts(row.actual_occurred_at, timezone) : null;
  const clockIso =
    row.origin === "walk_in" || !row.scheduled_at || (row.status === "completed" && row.actual_occurred_at)
      ? row.actual_occurred_at
      : row.scheduled_at;
  const displayParts = clockIso ? utcToVenueLocalParts(clockIso, timezone) : null;
  return {
    tourDate: displayParts?.date ?? null,
    tourTime: displayParts?.time ?? null,
    tourCompleted: row.status === "completed",
    tourNotes: row.notes,
    tourScheduledDate: scheduledParts?.date ?? null,
    tourScheduledTime: scheduledParts?.time ?? null,
    tourActualDate: actualParts?.date ?? null,
    tourActualTime: actualParts?.time ?? null,
    tourCompletedAt: row.completed_at ?? null,
  };
}

type LeadTourRow = TourAppointmentRow & { id: string };

/** Prefer occupying upcoming/confirmed over completed; then latest clock. */
function pickCurrentTourRow(rows: LeadTourRow[]): LeadTourRow | null {
  if (rows.length === 0) return null;
  const occupying = rows.filter((r) => r.status === "scheduled" || r.status === "confirmed");
  const pool = occupying.length > 0 ? occupying : rows;
  const clock = (r: LeadTourRow) => r.scheduled_at ?? r.actual_occurred_at ?? "";
  return [...pool].sort((a, b) => clock(b).localeCompare(clock(a)))[0] ?? null;
}

/** The most relevant non-cancelled tour appointment for a single lead. */
export async function getCurrentTourForLead(client: DbClient, venueId: string, leadId: string): Promise<LeadTourInfo> {
  const [{ data }, timezone] = await Promise.all([
    client.from("tour_appointments")
      .select("id, scheduled_at, actual_occurred_at, completed_at, origin, status, notes")
      .eq("venue_id", venueId).eq("lead_id", leadId)
      .neq("status", "cancelled"),
    getVenueTimezone(client, venueId),
  ]);
  const row = pickCurrentTourRow((data ?? []) as LeadTourRow[]);
  return tourInfoFromAppointment(row, timezone);
}

/** Batch version for list views — one query for many leads instead of N+1. */
export async function getCurrentToursForLeads(client: DbClient, venueId: string, leadIds: string[]): Promise<Map<string, LeadTourInfo>> {
  const map = new Map<string, LeadTourInfo>();
  if (leadIds.length === 0) return map;
  const [{ data }, timezone] = await Promise.all([
    client.from("tour_appointments")
      .select("id, lead_id, scheduled_at, actual_occurred_at, completed_at, origin, status, notes")
      .eq("venue_id", venueId).in("lead_id", leadIds)
      .neq("status", "cancelled"),
    getVenueTimezone(client, venueId),
  ]);
  const byLead = new Map<string, LeadTourRow[]>();
  for (const row of (data ?? []) as LeadTourRow[]) {
    if (!row.lead_id) continue;
    const list = byLead.get(row.lead_id) ?? [];
    list.push(row);
    byLead.set(row.lead_id, list);
  }
  for (const [leadId, rows] of byLead) {
    map.set(leadId, tourInfoFromAppointment(pickCurrentTourRow(rows), timezone));
  }
  return map;
}

async function loadExistingLeadTour(
  client: DbClient,
  venueId: string,
  leadId: string,
): Promise<ExistingLeadTour | null> {
  const { data } = await client.from("tour_appointments")
    .select("id, scheduled_at, actual_occurred_at, completed_at, origin, status")
    .eq("venue_id", venueId).eq("lead_id", leadId)
    .neq("status", "cancelled");
  const row = pickCurrentTourRow((data ?? []) as LeadTourRow[]);
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    scheduledAt: row.scheduled_at,
    origin: row.origin ?? "scheduled",
  };
}

async function venueTourDurationMinutes(client: DbClient, venueId: string): Promise<{ timezone: string | null; durationMinutes: number }> {
  const { data: venueRow } = await client.from("venues")
    .select("timezone, tour_duration_minutes")
    .eq("id", venueId)
    .maybeSingle<{ timezone: string | null; tour_duration_minutes: number | null }>();
  const durationMinutes = Number(venueRow?.tour_duration_minutes);
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    throw new Error("This venue does not have a tour duration configured.");
  }
  return { timezone: venueRow?.timezone ?? null, durationMinutes };
}

/** Contact snapshot copied onto tour_appointments when scheduling from a Lead. */
async function leadTourContactSnapshot(
  client: DbClient,
  venueId: string,
  leadId: string,
): Promise<{ contact_name: string; contact_email: string | null; contact_phone: string | null }> {
  const { data: lead } = await client
    .from("leads")
    .select("first_name, last_name, partner_first_name, partner_last_name, email, phone")
    .eq("id", leadId)
    .eq("venue_id", venueId)
    .maybeSingle<{
      first_name: string;
      last_name: string;
      partner_first_name: string | null;
      partner_last_name: string | null;
      email: string | null;
      phone: string | null;
    }>();
  const { tourContactNameFromLeadIdentity } = await import("@/lib/tours/contact-display");
  const contact_name = lead
    ? tourContactNameFromLeadIdentity({
        firstName: lead.first_name,
        lastName: lead.last_name,
        partnerFirstName: lead.partner_first_name,
        partnerLastName: lead.partner_last_name,
      })
    : "";
  return {
    contact_name,
    contact_email: lead?.email?.trim() || null,
    contact_phone: lead?.phone?.trim() || null,
  };
}

/** Fill only null/blank tour contact columns from the linked Lead — never overwrite. */
async function backfillEmptyTourContact(
  client: DbClient,
  venueId: string,
  appointmentId: string,
  contact: { contact_name: string; contact_email: string | null; contact_phone: string | null },
): Promise<void> {
  const { data: row } = await client
    .from("tour_appointments")
    .select("contact_name, contact_email, contact_phone")
    .eq("id", appointmentId)
    .eq("venue_id", venueId)
    .maybeSingle<{
      contact_name: string | null;
      contact_email: string | null;
      contact_phone: string | null;
    }>();
  if (!row) return;
  const patch: {
    contact_name?: string;
    contact_email?: string | null;
    contact_phone?: string | null;
  } = {};
  if (!row.contact_name?.trim() && contact.contact_name) patch.contact_name = contact.contact_name;
  if (!row.contact_email?.trim() && contact.contact_email) patch.contact_email = contact.contact_email;
  if (!row.contact_phone?.trim() && contact.contact_phone) patch.contact_phone = contact.contact_phone;
  if (Object.keys(patch).length === 0) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("tour_appointments") as any)
    .update(patch)
    .eq("id", appointmentId)
    .eq("venue_id", venueId);
  if (error) throw error;
}

export type LeadTourApplyResult =
  | { ok: true }
  | { ok: false; kind: "reject"; message: string }
  | { ok: false; kind: "capacity"; message: string };

/**
 * Apply a Relationship-card tour intent. Does not write follow-up fields.
 * Future-schedule is the only path that enforces capacity.
 */
export async function applyLeadTourWrite(
  client: DbClient,
  venueId: string,
  leadId: string,
  input: {
    tourDate: string;
    tourTime: string;
    tourCompleted: boolean;
    tourNotes: string;
    tourActualDate?: string;
    tourActualTime?: string;
  },
): Promise<LeadTourApplyResult> {
  const existing = await loadExistingLeadTour(client, venueId, leadId);
  // First pass without timezone handles reject / clear / complete / walk-in.
  // future_schedule is re-resolved with venueTimezone so an unchanged slot
  // becomes noop (preserves confirmed) instead of rewriting status.
  let decision = resolveLeadTourWrite({ ...input, existing });

  if (decision.action === "reject") {
    return { ok: false, kind: "reject", message: decision.message };
  }
  if (decision.action === "noop") return { ok: true };

  if (decision.action === "clear") {
    if (existing && (existing.status === "scheduled" || existing.status === "confirmed")) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (client.from("tour_appointments") as any).update({ status: "cancelled" }).eq("id", existing.id);
    }
    return { ok: true };
  }

  const { timezone, durationMinutes } = await venueTourDurationMinutes(client, venueId);

  if (decision.action === "future_schedule") {
    decision = resolveLeadTourWrite({ ...input, existing, venueTimezone: timezone });
    if (decision.action === "noop") return { ok: true };
    if (decision.action !== "future_schedule") {
      // Same-slot path only flips to noop; other actions are unexpected here.
      return { ok: true };
    }
  }

  if (decision.action === "future_schedule") {
    const scheduledAt = venueLocalToUtcIso(decision.tourDate, decision.tourTime, timezone);
    const contact = await leadTourContactSnapshot(client, venueId, leadId);
    if (existing && (existing.status === "scheduled" || existing.status === "confirmed")) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (client.from("tour_appointments") as any).update({
        scheduled_at: scheduledAt,
        duration_minutes: durationMinutes,
        status: "scheduled",
        notes: decision.notes || null,
        origin: "scheduled",
        completed_at: null,
      }).eq("id", existing.id);
      if (error) {
        const fail = tourCapacityFailureFromUnknown(error);
        if (fail) return { ok: false, kind: "capacity", message: fail.message };
        throw error;
      }
      await backfillEmptyTourContact(client, venueId, existing.id, contact);
      return { ok: true };
    }
    const { error } = await client.from("tour_appointments").insert({
      venue_id: venueId,
      lead_id: leadId,
      scheduled_at: scheduledAt,
      duration_minutes: durationMinutes,
      status: "scheduled",
      notes: decision.notes || null,
      origin: "scheduled",
      contact_name: contact.contact_name || null,
      contact_email: contact.contact_email,
      contact_phone: contact.contact_phone,
    });
    if (error) {
      const fail = tourCapacityFailureFromUnknown(error);
      if (fail) return { ok: false, kind: "capacity", message: fail.message };
      throw error;
    }
    return { ok: true };
  }

  if (decision.action === "complete_without_actual") {
    // Administrative completion. Do not copy scheduled_at into actual_occurred_at.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (client.from("tour_appointments") as any).update({
      status: "completed",
      completed_at: new Date().toISOString(),
      notes: decision.notes || null,
    }).eq("id", decision.appointmentId);
    if (error) throw error;
    return { ok: true };
  }

  if (decision.action === "notes_only") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (client.from("tour_appointments") as any).update({
      notes: decision.notes || null,
    }).eq("id", decision.appointmentId);
    if (error) throw error;
    return { ok: true };
  }

  if (decision.action === "complete_scheduled") {
    // Completion-state + actual clock. Never rewrite scheduled_at.
    // No capacity check. Writes actual_occurred_at so recency cannot
    // fall back to a future booked slot (Oct 4 / -69h).
    const actualOccurredAt = venueLocalToUtcIso(decision.actualDate, decision.actualTime, timezone);
    if (actualOccurrenceIsFuture(actualOccurredAt)) {
      return { ok: false, kind: "reject", message: FUTURE_ACTUAL_OCCURRENCE_MESSAGE };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (client.from("tour_appointments") as any).update({
      status: "completed",
      completed_at: new Date().toISOString(),
      actual_occurred_at: actualOccurredAt,
      notes: decision.notes || null,
    }).eq("id", decision.appointmentId);
    if (error) throw error;
    return { ok: true };
  }

  if (decision.action === "actual_only") {
    const actualOccurredAt = venueLocalToUtcIso(decision.actualDate, decision.actualTime, timezone);
    if (actualOccurrenceIsFuture(actualOccurredAt)) {
      return { ok: false, kind: "reject", message: FUTURE_ACTUAL_OCCURRENCE_MESSAGE };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (client.from("tour_appointments") as any).update({
      actual_occurred_at: actualOccurredAt,
      notes: decision.notes || null,
    }).eq("id", decision.appointmentId);
    if (error) throw error;
    return { ok: true };
  }

  if (decision.action === "walk_in") {
    const actualOccurredAt = venueLocalToUtcIso(decision.actualDate, decision.actualTime, timezone);
    if (actualOccurrenceIsFuture(actualOccurredAt)) {
      return { ok: false, kind: "reject", message: FUTURE_ACTUAL_OCCURRENCE_MESSAGE };
    }
    const contact = await leadTourContactSnapshot(client, venueId, leadId);
    // Walk-in MUST create a NEW row and never update an existing scheduled/confirmed appointment.
    const { error } = await client.from("tour_appointments").insert({
      venue_id: venueId,
      lead_id: leadId,
      scheduled_at: null,
      actual_occurred_at: actualOccurredAt,
      duration_minutes: durationMinutes,
      status: "completed",
      completed_at: new Date().toISOString(),
      notes: decision.notes || null,
      origin: "walk_in",
      contact_name: contact.contact_name || null,
      contact_email: contact.contact_email,
      contact_phone: contact.contact_phone,
    });
    if (error) throw error;
    return { ok: true };
  }

  return { ok: true };
}

/**
 * Thin wrapper for older call sites — prefer applyLeadTourWrite.
 */
export async function upsertLeadTour(
  client: DbClient,
  venueId: string,
  leadId: string,
  input: {
    tourDate: string;
    tourTime: string;
    tourCompleted: boolean;
    tourNotes: string;
    tourActualDate?: string;
    tourActualTime?: string;
  },
): Promise<void> {
  const result = await applyLeadTourWrite(client, venueId, leadId, input);
  if (!result.ok) {
    if (result.kind === "reject") throw new LeadTourWriteError(result.message);
    throw new TourCapacityWriteError("tour_at_capacity", result.message);
  }
}

// ---- row mappers ------------------------------------------------------------

type LeadRow = {
  id: string;
  venue_id: string;
  sales_stage: string | null;
  status: string | null;
  pipeline_stage_id: string | null;
  source: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  preferred_communication_channels: string[] | null;
  partner_first_name: string | null;
  partner_last_name: string | null;
  partner_email: string | null;
  event_type: string | null;
  event_date: string | null;
  planned_event_space_id?: string | null;
  end_date: string | null;
  guest_count: number | null;
  estimated_budget: number | null;
  inquiry_message: string | null;
  inquiry_message_origin?: string | null;
  inquiry_date: string;
  // Sprint 6 relationship fields
  next_action_text: string | null;
  next_action_due: string | null;
  follow_up_date: string | null;
  last_contacted_at: string | null;
  commitment_score: number;
  responsiveness_score: number;
  interest_score: number;
  scores_updated_at: string | null;
  source_data: Record<string, unknown> | null;
  relationship_id: string | null;
  intake_confidence: number | null;
  exclude_from_business_reporting?: boolean;
  lost_reason?: string | null;
  lost_reason_detail?: string | null;
  lost_at?: string | null;
  first_booked_at?: string | null;
  venue_seen_at?: string | null;
  assigned_staff_id?: string | null;
  merged_into_lead_id?: string | null;
  merged_at?: string | null;
  created_at: string;
  updated_at: string;
};

type ActivityRow = {
  id: string; venue_id: string; lead_id: string;
  type: string; title: string; description: string | null; created_at: string;
};

type NoteRow = {
  id: string; venue_id: string; lead_id: string;
  body: string; created_at: string; updated_at: string;
};

type TaskRow = {
  id: string; venue_id: string; lead_id: string;
  title: string; due_date: string | null;
  completed: boolean; completed_at: string | null; created_at: string;
  assigned_to_staff_id?: string | null;
  assignee?: { full_name: string } | null | { full_name: string }[];
};

function resolveSalesStage(r: LeadRow): SalesStage {
  // Cancelled is terminal and outside the seven sales columns. Preserve it
  // so a legacy status (won/cancelled) cannot paint the lead back as Booked.
  if (r.sales_stage === "cancelled") return "cancelled" as SalesStage;
  if (r.sales_stage && isSalesStage(r.sales_stage)) return r.sales_stage;
  if (r.status) return migrateLegacyStatusToSalesStage(r.status, false);
  return "new_inquiry";
}

function mapLead(r: LeadRow, tour: LeadTourInfo = EMPTY_TOUR): Lead {
  const salesStage = resolveSalesStage(r);
  const prefs = Array.isArray(r.preferred_communication_channels)
    ? r.preferred_communication_channels.filter((c): c is "email" | "sms" | "phone_call" =>
      c === "email" || c === "sms" || c === "phone_call")
    : [];
  return {
    id: r.id, venueId: r.venue_id, salesStage, status: salesStage, source: r.source,
    pipelineStageId: r.pipeline_stage_id ?? null,
    firstName: r.first_name, lastName: r.last_name, email: r.email, phone: r.phone,
    preferredCommunicationChannels: prefs,
    partnerFirstName: r.partner_first_name, partnerLastName: r.partner_last_name,
    partnerEmail: r.partner_email, eventType: r.event_type, eventDate: r.event_date,
    plannedEventSpaceId: r.planned_event_space_id ?? null,
    endDate: r.end_date, guestCount: r.guest_count, estimatedBudget: r.estimated_budget,
    inquiryMessage: r.inquiry_message,
    inquiryMessageOrigin: (r.inquiry_message_origin === "customer" || r.inquiry_message_origin === "venue" || r.inquiry_message_origin === "unknown")
      ? r.inquiry_message_origin
      : "unknown",
    inquiryDate: r.inquiry_date,
    nextActionText: r.next_action_text, nextActionDue: r.next_action_due,
    followUpDate: r.follow_up_date, lastContactedAt: r.last_contacted_at,
    tourDate: tour.tourDate, tourTime: tour.tourTime,
    tourCompleted: tour.tourCompleted, tourNotes: tour.tourNotes,
    tourScheduledDate: tour.tourScheduledDate, tourScheduledTime: tour.tourScheduledTime,
    tourActualDate: tour.tourActualDate, tourActualTime: tour.tourActualTime,
    tourCompletedAt: tour.tourCompletedAt,
    commitmentScore: r.commitment_score ?? 0,
    responsivenessScore: r.responsiveness_score ?? 0,
    interestScore: r.interest_score ?? 0,
    scoresUpdatedAt: r.scores_updated_at ?? null,
    sourceData: r.source_data ?? null,
    relationshipId: r.relationship_id ?? null,
    intakeConfidence: r.intake_confidence ?? null,
    excludeFromBusinessReporting: r.exclude_from_business_reporting ?? false,
    lostReason: r.lost_reason ?? null,
    lostReasonDetail: r.lost_reason_detail ?? null,
    lostAt: r.lost_at ?? null,
    firstBookedAt: r.first_booked_at ?? null,
    venueSeenAt: r.venue_seen_at ?? null,
    assignedStaffId: r.assigned_staff_id ?? null,
    mergedIntoLeadId: r.merged_into_lead_id ?? null,
    mergedAt: r.merged_at ?? null,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

function mapActivity(r: ActivityRow): LeadActivity {
  return {
    id: r.id, venueId: r.venue_id, leadId: r.lead_id,
    type: r.type, title: r.title, description: r.description, createdAt: r.created_at,
  };
}

function mapNote(r: NoteRow): LeadNote {
  return { id: r.id, venueId: r.venue_id, leadId: r.lead_id,
    body: r.body, createdAt: r.created_at, updatedAt: r.updated_at };
}

function mapTask(r: TaskRow): LeadTask {
  const assigneeRaw = r.assignee;
  const assignee = Array.isArray(assigneeRaw) ? assigneeRaw[0] : assigneeRaw;
  return {
    id: r.id, venueId: r.venue_id, leadId: r.lead_id,
    title: r.title, dueDate: r.due_date, completed: r.completed,
    completedAt: r.completed_at, createdAt: r.created_at,
    assignedToStaffId: r.assigned_to_staff_id ?? null,
    assigneeName: assignee?.full_name ?? null,
  };
}

// ---- list / single ----------------------------------------------------------

/**
 * Lean column set for the Leads index / list page.
 * Omits inquiry_message + source_data (large blobs unused by the table) and
 * skips tour hydration — list UI does not read tour fields.
 */
export const LEAD_LIST_SELECT = [
  "id",
  "venue_id",
  "sales_stage",
  "status",
  "source",
  "pipeline_stage_id",
  "first_name",
  "last_name",
  "email",
  "phone",
  "preferred_communication_channels",
  "partner_first_name",
  "partner_last_name",
  "partner_email",
  "event_type",
  "event_date",
  "planned_event_space_id",
  "end_date",
  "guest_count",
  "estimated_budget",
  "inquiry_date",
  "next_action_text",
  "next_action_due",
  "follow_up_date",
  "last_contacted_at",
  "commitment_score",
  "responsiveness_score",
  "interest_score",
  "scores_updated_at",
  "relationship_id",
  "intake_confidence",
  "exclude_from_business_reporting",
  "lost_reason",
  "lost_reason_detail",
  "lost_at",
  "first_booked_at",
  "venue_seen_at",
  "assigned_staff_id",
  "merged_into_lead_id",
  "merged_at",
  "created_at",
  "updated_at",
].join(",");

/**
 * PostgREST/Supabase default max rows per request is typically 1000.
 * Page the lean index so larger venues are not silently truncated.
 */
export const LEADS_LIST_INDEX_CHUNK = 1000;
/** Safety ceiling — never present a capped slice as a complete global index. */
export const LEADS_LIST_INDEX_HARD_CAP = 20_000;

export const LEADS_LIST_INDEX_TRUNCATED_MESSAGE =
  "This venue has more leads than the list can load safely. Refresh and try again, or contact support if this continues.";

export type LeadsListIndexResult = {
  leads: Lead[];
  /**
   * True only when a row beyond HARD_CAP exists (exact-cap venues are NOT
   * truncated). Callers must not treat capped rows as complete counts/search.
   */
  truncated: boolean;
};

/**
 * Leads list index — every eligible row, lean columns, no tour join.
 * Callers filter/sort server-side then render a progressive display window.
 */
export async function getLeadsListIndex(
  client: DbClient,
  venueId: string,
  filters?: { includeArchived?: boolean },
): Promise<LeadsListIndexResult> {
  let archivedIds: string[] = [];
  if (!filters?.includeArchived) {
    const { data: archived } = await client
      .from("venue_customer_relationships")
      .select("id")
      .eq("venue_id", venueId)
      .not("archived_at", "is", null);
    archivedIds = ((archived ?? []) as Array<{ id: string }>).map((r) => r.id);
  }

  const rows: LeadRow[] = [];
  for (let from = 0; from < LEADS_LIST_INDEX_HARD_CAP; from += LEADS_LIST_INDEX_CHUNK) {
    const to = Math.min(from + LEADS_LIST_INDEX_CHUNK - 1, LEADS_LIST_INDEX_HARD_CAP - 1);
    let q = client
      .from("leads")
      .select(LEAD_LIST_SELECT)
      .eq("venue_id", venueId)
      .is("merged_into_lead_id", null);
    if (archivedIds.length > 0) {
      q = q.not("relationship_id", "in", `(${archivedIds.join(",")})`);
    }
    const { data, error } = await q
      .order("inquiry_date", { ascending: false })
      .order("created_at", { ascending: false })
      .range(from, to);
    if (error) throw error;
    const chunk = (data ?? []) as unknown as LeadRow[];
    rows.push(...chunk);
    if (chunk.length < LEADS_LIST_INDEX_CHUNK) {
      return {
        leads: rows.map((r) => mapLead(r, EMPTY_TOUR)),
        truncated: false,
      };
    }
    if (rows.length >= LEADS_LIST_INDEX_HARD_CAP) break;
  }

  // Exact HARD_CAP is complete only when no 20,001st eligible row exists.
  const capped = rows.slice(0, LEADS_LIST_INDEX_HARD_CAP);
  let probeQ = client
    .from("leads")
    .select("id")
    .eq("venue_id", venueId)
    .is("merged_into_lead_id", null);
  if (archivedIds.length > 0) {
    probeQ = probeQ.not("relationship_id", "in", `(${archivedIds.join(",")})`);
  }
  const { data: probe, error: probeError } = await probeQ
    .order("inquiry_date", { ascending: false })
    .order("created_at", { ascending: false })
    .range(LEADS_LIST_INDEX_HARD_CAP, LEADS_LIST_INDEX_HARD_CAP);
  if (probeError) throw probeError;
  const truncated = ((probe ?? []) as Array<{ id: string }>).length > 0;

  if (truncated) {
    // Never hand callers a partial index to label as complete global counts.
    return { leads: [], truncated: true };
  }

  return {
    leads: capped.map((r) => mapLead(r, EMPTY_TOUR)),
    truncated: false,
  };
}

type LeadsListPageRpcPayload = {
  leads?: LeadRow[];
  total_leads?: number;
  total_matching?: number;
  offset?: number;
  page_size?: number;
  has_more?: boolean;
  status_counts?: Record<string, number>;
  event_type_counts?: unknown;
};

function leadsListCountPairs(value: unknown): Array<[string, number]> {
  if (!Array.isArray(value)) return [];
  const pairs: Array<[string, number]> = [];
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const key = String(entry[0] ?? "");
    if (!key) continue;
    pairs.push([key, Number(entry[1] ?? 0)]);
  }
  return pairs;
}

/**
 * Phase 1 candidate paged read (legacy combined RPC).
 * Not used by the live Leads page — recovery restored Wave 1 index path.
 */
export async function queryLeadsListPage(
  client: DbClient,
  venueId: string,
  params: LeadsListParams = {},
  now: Date = new Date(),
): Promise<LeadsListPageResult> {
  const pageSize = params.pageSize ?? LEADS_PAGE_SIZE;
  const outcome = params.outcome ?? "active";
  const status = params.status ?? (outcome === "lost" ? "lost" : "all");
  const attention = (params.attention ?? "all") as LeadsListAttention;
  const eventType = params.eventType ?? "all";
  const sort = (params.sort ?? "newest") as LeadsListSort;
  const q = params.q ?? "";
  const offset =
    params.excludeIds && params.excludeIds.length > 0
      ? 0
      : params.offset != null
        ? params.offset
        : params.page != null
          ? Math.max(0, (params.page - 1) * pageSize)
          : 0;

  const { data, error } = await client.rpc(LEADS_LIST_PAGE_RPC, {
    p_venue_id: venueId,
    p_outcome: outcome,
    p_status: status,
    p_event_type: eventType,
    p_attention: attention,
    p_q: q,
    p_sort: sort,
    p_offset: offset,
    p_limit: pageSize,
    p_exclude_ids: [...(params.excludeIds ?? [])],
    p_unattended_ids: [...(params.unattendedInquiryLeadIds ?? [])],
    p_now: now.toISOString(),
  });
  if (error) throw error;

  const payload = (data ?? {}) as LeadsListPageRpcPayload;
  const leads = (payload.leads ?? []).map((row) => mapLead(row, EMPTY_TOUR));
  const reportedOffset = Number(payload.offset ?? offset);
  const reportedSize = Number(payload.page_size ?? pageSize);
  const totalMatching = Number(payload.total_matching ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalMatching / reportedSize) || 1);
  const statusCounts: Record<string, number> = {};
  for (const [key, value] of Object.entries(payload.status_counts ?? {})) {
    statusCounts[key] = Number(value ?? 0);
  }
  statusCounts.booked = params.currentBookedCount ?? 0;

  return {
    leads,
    totalLeads: Number(payload.total_leads ?? 0),
    totalMatching,
    offset: reportedOffset,
    pageSize: reportedSize,
    hasMore: Boolean(payload.has_more),
    page: Math.floor(reportedOffset / reportedSize) + 1,
    totalPages,
    statusCounts,
    eventTypeCounts: leadsListCountPairs(payload.event_type_counts),
    indexTruncated: false,
    indexError: null,
    params: {
      q,
      status,
      eventType,
      sort,
      attention,
      outcome,
      offset: reportedOffset,
    },
  };
}

/**
 * Live hot path: page rows + counts in parallel.
 * Wired from getLeadsListPage after dual gates PASS (correctness + speed).
 */
export async function queryLeadsListPageHotPath(
  client: DbClient,
  venueId: string,
  params: LeadsListParams = {},
  now: Date = new Date(),
): Promise<LeadsListPageResult> {
  const pageSize = params.pageSize ?? LEADS_PAGE_SIZE;
  const outcome = params.outcome ?? "active";
  const status = params.status ?? (outcome === "lost" ? "lost" : "all");
  const attention = (params.attention ?? "all") as LeadsListAttention;
  const eventType = params.eventType ?? "all";
  const sort = (params.sort ?? "newest") as LeadsListSort;
  const q = params.q ?? "";
  const offset =
    params.excludeIds && params.excludeIds.length > 0
      ? 0
      : params.offset != null
        ? params.offset
        : params.page != null
          ? Math.max(0, (params.page - 1) * pageSize)
          : 0;

  const rowArgs = {
    p_venue_id: venueId,
    p_outcome: outcome,
    p_status: status,
    p_event_type: eventType,
    p_attention: attention,
    p_q: q,
    p_sort: sort,
    p_offset: offset,
    p_limit: pageSize,
    p_exclude_ids: [...(params.excludeIds ?? [])],
    p_unattended_ids: [...(params.unattendedInquiryLeadIds ?? [])],
    p_now: now.toISOString(),
  };

  const [rowsRes, countsRes] = await Promise.all([
    client.rpc(LEADS_LIST_ROWS_RPC, rowArgs),
    client.rpc(LEADS_LIST_COUNTS_RPC, { p_venue_id: venueId }),
  ]);
  if (rowsRes.error) throw rowsRes.error;
  if (countsRes.error) throw countsRes.error;

  const rows = (rowsRes.data ?? {}) as LeadsListPageRpcPayload;
  const counts = (countsRes.data ?? {}) as LeadsListPageRpcPayload;
  const leads = (rows.leads ?? []).map((row) => mapLead(row, EMPTY_TOUR));
  const reportedOffset = Number(rows.offset ?? offset);
  const reportedSize = Number(rows.page_size ?? pageSize);
  const totalMatching = Number(rows.total_matching ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalMatching / reportedSize) || 1);
  const statusCounts: Record<string, number> = {};
  for (const [key, value] of Object.entries(counts.status_counts ?? {})) {
    statusCounts[key] = Number(value ?? 0);
  }
  statusCounts.booked = params.currentBookedCount ?? 0;

  return {
    leads,
    totalLeads: Number(counts.total_leads ?? 0),
    totalMatching,
    offset: reportedOffset,
    pageSize: reportedSize,
    hasMore: Boolean(rows.has_more),
    page: Math.floor(reportedOffset / reportedSize) + 1,
    totalPages,
    statusCounts,
    eventTypeCounts: leadsListCountPairs(counts.event_type_counts),
    indexTruncated: false,
    indexError: null,
    params: {
      q,
      status,
      eventType,
      sort,
      attention,
      outcome,
      offset: reportedOffset,
    },
  };
}

export async function getLeads(
  client: DbClient,
  venueId: string,
  filters?: { q?: string; status?: string; includeArchived?: boolean },
): Promise<Lead[]> {
  let q = client.from("leads").select("*").eq("venue_id", venueId).is("merged_into_lead_id", null);
  if (filters?.status) q = q.eq("sales_stage", filters.status);
  if (filters?.q) {
    const term = `%${filters.q}%`;
    q = q.or(`first_name.ilike.${term},last_name.ilike.${term},email.ilike.${term},partner_first_name.ilike.${term},partner_last_name.ilike.${term}`);
  }
  // Active surfaces exclude archived relationships (relationship-level Archive).
  if (!filters?.includeArchived) {
    const { data: archived } = await client
      .from("venue_customer_relationships")
      .select("id")
      .eq("venue_id", venueId)
      .not("archived_at", "is", null);
    const archivedIds = ((archived ?? []) as Array<{ id: string }>).map((r) => r.id);
    if (archivedIds.length > 0) {
      q = q.not("relationship_id", "in", `(${archivedIds.join(",")})`);
    }
  }
  const { data, error } = await q.order("inquiry_date", { ascending: false }).order("created_at", { ascending: false });
  if (error) throw error;
  const rows = data as LeadRow[];
  const tours = await getCurrentToursForLeads(client, venueId, rows.map((r) => r.id));
  return rows.map((r) => mapLead(r, tours.get(r.id) ?? EMPTY_TOUR));
}

export async function getLead(
  client: DbClient,
  venueId: string,
  leadId: string,
): Promise<LeadWithDetails | null> {
  const [leadRes, notesRes, tasksRes, activitiesRes, clientRes] = await Promise.all([
    client.from("leads").select("*").eq("id", leadId).eq("venue_id", venueId).maybeSingle<LeadRow>(),
    client.from("lead_notes").select("*").eq("lead_id", leadId).order("created_at", { ascending: false }),
    client.from("lead_tasks").select("*, assignee:assigned_to_staff_id ( full_name )").eq("lead_id", leadId)
      .order("completed", { ascending: true })
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: true }),
    client.from("lead_activities").select("*").eq("lead_id", leadId).eq("venue_id", venueId)
      .order("created_at", { ascending: false }),
    // Check whether this lead has already been converted to a client.
    client.from("clients").select("id").eq("lead_id", leadId).eq("venue_id", venueId)
      .maybeSingle<{ id: string }>(),
  ]);
  if (leadRes.error) throw leadRes.error;
  if (notesRes.error) throw notesRes.error;
  if (tasksRes.error) throw tasksRes.error;
  if (activitiesRes.error) throw activitiesRes.error;
  if (!leadRes.data) return null;
  const tour = await getCurrentTourForLead(client, venueId, leadId);

  // Once converted, check whether that client has gone on to book an
  // Event — Commitment Alignment Sprint item C needs this to know whether
  // guest_count/event_type/event_date are still this Lead's to edit.
  let linkedEventId: string | null = null;
  if (clientRes.data?.id) {
    const { data: eventRow } = await client.from("events").select("id")
      .eq("client_id", clientRes.data.id).eq("venue_id", venueId)
      .or("booked_at.not.is.null,status.neq.draft")
      .limit(1)
      .maybeSingle<{ id: string }>();
    linkedEventId = eventRow?.id ?? null;
  }

  let otherLeadsOnRelationship = 0;
  if (leadRes.data.relationship_id) {
    const { count } = await client.from("leads")
      .select("id", { count: "exact", head: true })
      .eq("relationship_id", leadRes.data.relationship_id)
      .neq("id", leadId);
    otherLeadsOnRelationship = count ?? 0;
  }

  return {
    ...mapLead(leadRes.data, tour),
    notes: (notesRes.data as NoteRow[]).map(mapNote),
    tasks: (tasksRes.data as TaskRow[]).map(mapTask),
    activities: (activitiesRes.data as ActivityRow[]).map(mapActivity),
    linkedClientId: clientRes.data?.id ?? null,
    linkedEventId,
    otherLeadsOnRelationship,
  };
}

// ---- create / update --------------------------------------------------------

export async function insertLead(
  client: DbClient,
  venueId: string,
  input: LeadInput,
  historicalImport = false,
): Promise<string> {
  // Relationship resolution and the Lead insert used to be two separate
  // network calls from here — if the second one failed for any reason, the
  // first had already committed, leaving an orphaned customer identity with
  // no visible Lead to show for it (confirmed directly in production data).
  // `create_lead_atomic` does both inside one function, so they succeed or
  // fail together. This is also the manual-create AND CSV-import path
  // (importLeadsAction calls createLead per row), so one call here covers
  // both, per Engineering Standard #2 (an invariant enforced on one entry
  // point must be enforced on every entry point). For a normal venue
  // session, `venueId` isn't actually used by the RPC — it resolves itself
  // via `current_user_venue_id()`. p_venue_id_override is always passed
  // through too (White-Glove, Hospitality Success Platform §2.2a) — safe
  // for every caller, honored only for a genuine service_role caller
  // (20261151000000_white_glove_lead_venue_override.sql).
  const { data, error } = await client.rpc("create_lead_atomic", {
    p_venue_id_override: venueId,
    payload: {
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
      email: input.email.trim(),
      phone: normalizeVenuePhoneInput(input.phone),
      partnerFirstName: input.partnerFirstName.trim(),
      partnerLastName: input.partnerLastName.trim(),
      partnerEmail: input.partnerEmail.trim(),
      eventType: normalizeEventType(input.eventType) ?? (input.eventType.trim() || null),
      eventDate: input.eventDate,
      endDate: input.endDate,
      guestCount: input.guestCount,
      estimatedBudget: input.estimatedBudget,
      source: input.source.trim() || null,
      inquiryMessage: input.inquiryMessage.trim(),
      inquiryMessageOrigin: input.inquiryMessageOrigin ?? "unknown",
      inquiryDate: input.inquiryDate,
      // Lead Intake architecture: leads.source is now a real, enforced
      // vocabulary — a CSV row's free-text source that didn't match one is
      // remapped to "other" upstream, with the original text preserved here
      // rather than silently dropped.
      sourceData: (() => {
        const sourceData: Record<string, unknown> = {
          ...(input.originalSourceLabel ? { original_source_label: input.originalSourceLabel } : {}),
          ...(input.dateFlexibility?.trim() ? { date_flexibility: input.dateFlexibility.trim() } : {}),
          ...(input.sourceRecordId?.trim() ? { source_record_id: input.sourceRecordId.trim() } : {}),
          import_fingerprint: leadImportFingerprint(input),
        };
        return Object.keys(sourceData).length > 0 ? sourceData : undefined;
      })(),
      // Migration Center — Historical Import Mode. Read inside ingest_lead()
      // (called by create_lead_atomic) to set leads.is_historical_import,
      // which the notify_new_lead trigger checks to suppress the venue's
      // "New inquiry" notification for backfilled data.
      isHistoricalImport: historicalImport,
      ...identityRpcFields(input.identityDecision),
    },
  });
  if (error) throw error;
  return data as string;
}

// Lead Pipeline — Release Readiness, Release Blocker #1. find_or_create_
// relationship already dedupes the enduring Relationship by email; it never
// touches whether a *Lead* (Opportunity) row already exists — so bulk
// import had no duplicate check at all. Scoped deliberately narrow: only
// still-active leads count as a duplicate (won/lost/cancelled leads are a
// real, deliberately out-of-scope repeat-business question, per
// docs/lead-identity-architectural-exploration.md §8 — this is not that
// decision, only a guard against accidentally re-importing the same
// still-open pipeline). Falls back to an exact first+last name match only
// when no email is given, since email is the only field the platform's own
// dedup already trusts.
export async function findActiveDuplicate(
  client: DbClient, venueId: string, email: string, firstName: string, lastName: string,
): Promise<{ id: string } | null> {
  let q = client.from("leads").select("id")
    .eq("venue_id", venueId)
    .not("sales_stage", "in", "(booked,lost,cancelled)");
  const trimmedEmail = email.trim();
  q = trimmedEmail
    ? q.ilike("email", trimmedEmail)
    : q.ilike("first_name", firstName.trim()).ilike("last_name", lastName.trim());
  const { data, error } = await q.limit(1).maybeSingle<{ id: string }>();
  if (error) throw error;
  return data ?? null;
}

export type ActiveLeadMatchRow = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  eventDate: string | null;
};

export type ActiveLeadInquiryRow = ActiveLeadMatchRow & {
  eventType: string | null;
  guestCount: number | null;
  source: string | null;
  inquiryMessage: string | null;
  partnerFirstName: string | null;
  partnerLastName: string | null;
  followUpDate: string | null;
  nextActionText: string | null;
  salesStage: string | null;
  sourceData: Record<string, unknown> | null;
};

function mapLeadMatchRow(row: {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  event_date?: string | null;
}): ActiveLeadMatchRow {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    eventDate: row.event_date ?? null,
  };
}

export async function findActiveLeadByEmail(
  client: DbClient, venueId: string, email: string,
): Promise<ActiveLeadMatchRow | null> {
  const trimmed = email.trim();
  if (!trimmed) return null;
  const { data, error } = await client.from("leads").select("id, first_name, last_name, email, event_date")
    .eq("venue_id", venueId)
    .not("sales_stage", "in", "(booked,lost,cancelled)")
    .ilike("email", trimmed)
    .limit(1)
    .maybeSingle<{ id: string; first_name: string; last_name: string; email: string | null; event_date: string | null }>();
  if (error) throw error;
  return data ? mapLeadMatchRow(data) : null;
}

export async function findActiveLeadByName(
  client: DbClient, venueId: string, firstName: string, lastName: string,
): Promise<ActiveLeadMatchRow | null> {
  const first = firstName.trim();
  const last = lastName.trim();
  if (!first || !last) return null;
  const { data, error } = await client.from("leads").select("id, first_name, last_name, email, event_date")
    .eq("venue_id", venueId)
    .not("sales_stage", "in", "(booked,lost,cancelled)")
    .ilike("first_name", first)
    .ilike("last_name", last)
    .limit(1)
    .maybeSingle<{ id: string; first_name: string; last_name: string; email: string | null; event_date: string | null }>();
  if (error) throw error;
  return data ? mapLeadMatchRow(data) : null;
}

const ACTIVE_INQUIRY_SELECT =
  "id, first_name, last_name, email, event_date, event_type, guest_count, source, inquiry_message, partner_first_name, partner_last_name, follow_up_date, next_action_text, sales_stage, source_data";

type ActiveInquiryDbRow = {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  event_date: string | null;
  event_type: string | null;
  guest_count: number | null;
  source: string | null;
  inquiry_message: string | null;
  partner_first_name: string | null;
  partner_last_name: string | null;
  follow_up_date: string | null;
  next_action_text: string | null;
  sales_stage: string | null;
  source_data: Record<string, unknown> | null;
};

function mapLeadInquiryRow(row: ActiveInquiryDbRow): ActiveLeadInquiryRow {
  return {
    ...mapLeadMatchRow(row),
    eventType: row.event_type,
    guestCount: row.guest_count,
    source: row.source,
    inquiryMessage: row.inquiry_message,
    partnerFirstName: row.partner_first_name,
    partnerLastName: row.partner_last_name,
    followUpDate: row.follow_up_date,
    nextActionText: row.next_action_text,
    salesStage: row.sales_stage,
    sourceData: row.source_data,
  };
}

/** Active (not booked/lost/cancelled) inquiries for one email — import retry matching. */
export async function listActiveLeadsByEmail(
  client: DbClient, venueId: string, email: string,
): Promise<ActiveLeadInquiryRow[]> {
  const trimmed = email.trim();
  if (!trimmed) return [];
  const { data, error } = await client.from("leads").select(ACTIVE_INQUIRY_SELECT)
    .eq("venue_id", venueId)
    .not("sales_stage", "in", "(booked,lost,cancelled)")
    .ilike("email", trimmed)
    .returns<ActiveInquiryDbRow[]>();
  if (error) throw error;
  return (data ?? []).map(mapLeadInquiryRow);
}

const IMPORT_MATCH_SELECT =
  "id, relationship_id, first_name, last_name, email, phone, partner_first_name, partner_last_name, partner_email, inquiry_message, event_date, event_type, sales_stage, guest_count, source, follow_up_date, next_action_text, estimated_budget, source_data";

export type ImportMatchLeadRow = {
  id: string;
  relationshipId: string | null;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  partnerFirstName: string | null;
  partnerLastName: string | null;
  partnerEmail: string | null;
  inquiryMessage: string | null;
  eventDate: string | null;
  eventType: string | null;
  salesStage: string | null;
  guestCount: number | null;
  source: string | null;
  followUpDate: string | null;
  nextActionText: string | null;
  estimatedBudget: number | null;
  sourceData: Record<string, unknown> | null;
};

/** All current Leads at a venue for import review — includes booked. Soft-merged secondaries excluded. */
export async function listImportMatchLeads(
  client: DbClient, venueId: string,
): Promise<ImportMatchLeadRow[]> {
  const { data, error } = await client.from("leads").select(IMPORT_MATCH_SELECT)
    .eq("venue_id", venueId)
    .is("merged_into_lead_id", null)
    .returns<{
      id: string;
      relationship_id: string | null;
      first_name: string;
      last_name: string;
      email: string | null;
      phone: string | null;
      partner_first_name: string | null;
      partner_last_name: string | null;
      partner_email: string | null;
      inquiry_message: string | null;
      event_date: string | null;
      event_type: string | null;
      sales_stage: string | null;
      guest_count: number | null;
      source: string | null;
      follow_up_date: string | null;
      next_action_text: string | null;
      estimated_budget: number | null;
      source_data: Record<string, unknown> | null;
    }[]>();
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    relationshipId: row.relationship_id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    partnerFirstName: row.partner_first_name,
    partnerLastName: row.partner_last_name,
    partnerEmail: row.partner_email,
    inquiryMessage: row.inquiry_message,
    eventDate: row.event_date,
    eventType: row.event_type,
    salesStage: row.sales_stage,
    guestCount: row.guest_count,
    source: row.source,
    followUpDate: row.follow_up_date,
    nextActionText: row.next_action_text,
    estimatedBudget: row.estimated_budget,
    sourceData: row.source_data,
  }));
}

export async function updateLeadSalesStage(
  client: DbClient,
  venueId: string,
  leadId: string,
  salesStage: SalesStage,
  pipelineStageId?: string | null,
  lost?: { reason: string; detail: string | null } | null,
): Promise<void> {
  const patch: Record<string, unknown> = {
    sales_stage: salesStage,
  };
  if (pipelineStageId !== undefined) {
    patch.pipeline_stage_id = pipelineStageId;
  }
  if (salesStage === "lost") {
    if (lost) {
      patch.lost_reason = lost.reason;
      patch.lost_reason_detail = lost.detail;
      patch.lost_at = new Date().toISOString();
    }
  } else {
    // Leaving Lost clears the reason so a later re-open is clean.
    patch.lost_reason = null;
    patch.lost_reason_detail = null;
    patch.lost_at = null;
  }
  const { error } = await client
    .from("leads")
    .update(patch)
    .eq("id", leadId)
    .eq("venue_id", venueId);
  if (error) throw error;
}

/** @deprecated Use updateLeadSalesStage */
export async function updateLeadStatus(
  client: DbClient,
  venueId: string,
  leadId: string,
  status: LeadStatus,
): Promise<void> {
  await updateLeadSalesStage(client, venueId, leadId, status);
}

// ---- notes ------------------------------------------------------------------

export async function insertNote(
  client: DbClient,
  venueId: string,
  leadId: string,
  body: string,
): Promise<LeadNote> {
  const { data, error } = await client
    .from("lead_notes")
    .insert({ venue_id: venueId, lead_id: leadId, body: body.trim() })
    .select()
    .single<NoteRow>();
  if (error) throw error;
  return mapNote(data);
}

export async function deleteNote(
  client: DbClient,
  venueId: string,
  noteId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data, error } = await client
    .from("lead_notes")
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

// ---- tasks ------------------------------------------------------------------

export async function insertTask(
  client: DbClient,
  venueId: string,
  leadId: string,
  input: TaskInput,
): Promise<LeadTask> {
  const { data, error } = await client
    .from("lead_tasks")
    .insert({
      venue_id: venueId,
      lead_id: leadId,
      title: input.title.trim(),
      due_date: input.dueDate || null,
      assigned_to_staff_id: input.assignedToStaffId?.trim() || null,
    })
    .select("*, assignee:assigned_to_staff_id ( full_name )")
    .single<TaskRow>();
  if (error) throw error;
  return mapTask(data);
}

export async function setTaskCompleted(
  client: DbClient,
  venueId: string,
  taskId: string,
  completed: boolean,
): Promise<void> {
  const { error } = await client
    .from("lead_tasks")
    .update({
      completed,
      completed_at: completed ? new Date().toISOString() : null,
    })
    .eq("id", taskId)
    .eq("venue_id", venueId);
  if (error) throw error;
}

export async function deleteTask(
  client: DbClient,
  venueId: string,
  taskId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data, error } = await client
    .from("lead_tasks")
    .delete()
    .eq("id", taskId)
    .eq("venue_id", venueId)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    return { ok: false, message: "Could not delete this task." };
  }
  return { ok: true };
}

// ---- Sprint 6: edit + relationship + activities ------------------------------

/** Update the core inquiry data fields on an existing lead. */
export async function updateLeadInfo(
  client: DbClient,
  venueId: string,
  leadId: string,
  input: LeadInput,
): Promise<void> {
  const row: Record<string, unknown> = {
    first_name: input.firstName.trim(),
    last_name: input.lastName.trim(),
    email: input.email.trim() || null,
    phone: normalizeVenuePhoneInput(input.phone) || null,
    partner_first_name: input.partnerFirstName.trim() || null,
    partner_last_name: input.partnerLastName.trim() || null,
    partner_email: input.partnerEmail.trim() || null,
    event_type: normalizeEventType(input.eventType) ?? (input.eventType.trim() || null),
    event_date: input.eventDate || null,
    end_date: input.endDate || null,
    guest_count: input.guestCount.trim() ? parseInt(input.guestCount, 10) : null,
    estimated_budget: input.estimatedBudget.trim()
      ? parseFloat(input.estimatedBudget.replace(/[$,]/g, ""))
      : null,
    source: input.source || null,
    inquiry_message: input.inquiryMessage.trim() || null,
    inquiry_message_origin: input.inquiryMessageOrigin ?? "unknown",
    inquiry_date: input.inquiryDate || null,
  };

  // Commitment Alignment Sprint (docs/commitment-lifecycle-architecture.md
  // §9, Booking Financial item C) — once the converted client has gone on
  // to book an Event, it becomes the sole canonical writer for
  // guest_count/event_type/event_date. Defense-in-depth against a stale
  // form bypassing the read-only UI, same guard as updateClientInfo.
  const { data: convertedClient } = await client.from("clients").select("id, relationship_id")
    .eq("lead_id", leadId).eq("venue_id", venueId).maybeSingle<{ id: string; relationship_id: string | null }>();
  if (convertedClient) {
    const { data: linkedEvent } = await client.from("events").select("id")
      .eq("client_id", convertedClient.id).eq("venue_id", venueId).maybeSingle<{ id: string }>();
    if (linkedEvent) {
      delete row.event_type;
      delete row.event_date;
      delete row.guest_count;
    }
  }

  const { data: beforeLead } = await client
    .from("leads")
    .select("email")
    .eq("id", leadId)
    .eq("venue_id", venueId)
    .maybeSingle<{ email: string | null }>();
  const previousEmail = beforeLead?.email?.trim() || null;

  const { error } = await client
    .from("leads")
    .update(row)
    .eq("id", leadId)
    .eq("venue_id", venueId);
  if (error) throw error;

  // Same customer after convert/ensure: keep the linked clients row on the
  // current identity. Do not insert a second client. Event fields stay on
  // the Event once one exists.
  if (convertedClient) {
    const { linkedClientIdentityPatch } = await import("@/lib/clients/contact-edit");
    const { error: clientError } = await client
      .from("clients")
      .update(linkedClientIdentityPatch({
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email,
        phone: input.phone,
        partnerFirstName: input.partnerFirstName,
        partnerLastName: input.partnerLastName,
        partnerEmail: input.partnerEmail,
      }))
      .eq("id", convertedClient.id)
      .eq("venue_id", venueId);
    if (clientError) throw clientError;
  }

  // Keep the enduring relationship contact in sync. Scheduled sends read
  // venue_customer_relationships.email at delivery. A new conversation
  // message uses the newest client, lead, or relationship email. After a
  // quiet commercial ensure the relationship may live on the client while
  // the lead.relationship_id is still null — use either, and heal the lead link.
  const { data: leadRel } = await client
    .from("leads")
    .select("relationship_id")
    .eq("id", leadId)
    .eq("venue_id", venueId)
    .maybeSingle<{ relationship_id: string | null }>();
  const relationshipId = leadRel?.relationship_id ?? convertedClient?.relationship_id ?? null;
  if (relationshipId) {
    const { relationshipContactPatch } = await import("@/lib/clients/contact-edit");
    const { error: relError } = await client
      .from("venue_customer_relationships")
      .update(relationshipContactPatch({
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email,
      }))
      .eq("id", relationshipId)
      .eq("venue_id", venueId);
    if (relError) throw relError;
    if (!leadRel?.relationship_id) {
      const { error: healError } = await client
        .from("leads")
        .update({ relationship_id: relationshipId })
        .eq("id", leadId)
        .eq("venue_id", venueId);
      if (healError) throw healError;
    }

    // Other client rows on this relationship can still hold the address
    // that was just replaced. Update those copies only. A different primary
    // email, including a partner stored separately, stays put.
    const nextEmail = input.email.trim();
    if (
      previousEmail
      && nextEmail
      && previousEmail.toLowerCase() !== nextEmail.toLowerCase()
    ) {
      const { data: siblings } = await client
        .from("clients")
        .select("id, email")
        .eq("relationship_id", relationshipId)
        .eq("venue_id", venueId);
      const staleIds = (siblings ?? [])
        .filter((row) => {
          const email = (row as { email: string | null }).email?.trim().toLowerCase();
          return email === previousEmail.toLowerCase() && (row as { id: string }).id !== convertedClient?.id;
        })
        .map((row) => (row as { id: string }).id);
      if (staleIds.length > 0) {
        const { linkedClientIdentityPatch: siblingPatch } = await import("@/lib/clients/contact-edit");
        const { error: siblingError } = await client
          .from("clients")
          .update(siblingPatch({
            firstName: input.firstName,
            lastName: input.lastName,
            email: input.email,
            phone: input.phone,
            partnerFirstName: input.partnerFirstName,
            partnerLastName: input.partnerLastName,
            partnerEmail: input.partnerEmail,
          }))
          .in("id", staleIds)
          .eq("venue_id", venueId);
        if (siblingError) throw siblingError;
      }
    }
  }

  // Keep attached tour snapshots on the same identity as the Lead. Reminders
  // read tour_appointments.contact_email at send time; the column must follow
  // the saved lead email. Already-sent messages are not rewritten.
  const { tourContactNameFromLeadIdentity } = await import("@/lib/tours/contact-display");
  const tourContactName = tourContactNameFromLeadIdentity({
    firstName: input.firstName,
    lastName: input.lastName,
    partnerFirstName: input.partnerFirstName,
    partnerLastName: input.partnerLastName,
  });
  const { error: tourNameError } = await client
    .from("tour_appointments")
    .update({
      contact_name: tourContactName,
      contact_email: input.email.trim() || null,
    })
    .eq("lead_id", leadId)
    .eq("venue_id", venueId);
  if (tourNameError) throw tourNameError;
}

/** Persist the inquiry's planned Event Space. Does not create an Event. */
export async function setPlannedEventSpace(
  client: DbClient,
  venueId: string,
  leadId: string,
  spaceId: string | null,
): Promise<void> {
  const { error } = await client
    .from("leads")
    .update({ planned_event_space_id: spaceId })
    .eq("id", leadId)
    .eq("venue_id", venueId);
  if (error) throw error;
}

/**
 * Update the relationship-management fields (next action, follow-up, tour,
 * etc.). Follow-up fields always persist when valid. Tour scheduling is a
 * separate intent: capacity failure returns a structured tour conflict and
 * does not roll back the follow-up write. Date-only remains a tour reject
 * before either write.
 */
export async function updateRelationshipFields(
  client: DbClient,
  venueId: string,
  leadId: string,
  input: RelationshipInput,
): Promise<{ tourConflict?: { message: string } }> {
  // Date-only is a tour rejection — refuse before any write (locked E5).
  // Preview omits venueTimezone: reject/clear detection does not need it.
  // Same-slot → noop is enforced inside the tour apply that follows the lead UPDATE.
  const previewExisting = await loadExistingLeadTour(client, venueId, leadId);
  const preview = resolveLeadTourWrite({
    tourDate: input.tourDate,
    tourTime: input.tourTime,
    tourCompleted: input.tourCompleted,
    tourNotes: input.tourNotes,
    tourActualDate: input.tourActualDate,
    tourActualTime: input.tourActualTime,
    existing: previewExisting,
  });
  if (preview.action === "reject") {
    throw new LeadTourWriteError(preview.message);
  }

  const { error } = await client
    .from("leads")
    .update({
      next_action_text: input.nextActionText.trim() || null,
      next_action_due: input.nextActionDue || null,
      follow_up_date: input.followUpDate || null,
      last_contacted_at: input.lastContactedAt || null,
    })
    .eq("id", leadId)
    .eq("venue_id", venueId);
  if (error) throw error;

  const tourResult = await applyLeadTourWrite(client, venueId, leadId, {
    tourDate: input.tourDate,
    tourTime: input.tourTime,
    tourCompleted: input.tourCompleted,
    tourNotes: input.tourNotes,
    tourActualDate: input.tourActualDate,
    tourActualTime: input.tourActualTime,
  });
  if (!tourResult.ok) {
    if (tourResult.kind === "reject") {
      throw new LeadTourWriteError(tourResult.message);
    }
    return { tourConflict: { message: tourResult.message } };
  }
  return {};
}

/** Outstanding relationship action only — does not touch tour or last contacted. */
export async function getOutstandingFollowUp(
  client: DbClient,
  venueId: string,
  leadId: string,
): Promise<{ nextActionText: string | null; followUpDate: string | null } | null> {
  const { data, error } = await client
    .from("leads")
    .select("next_action_text, follow_up_date")
    .eq("id", leadId)
    .eq("venue_id", venueId)
    .maybeSingle<{ next_action_text: string | null; follow_up_date: string | null }>();
  if (error) throw error;
  if (!data) return null;
  return { nextActionText: data.next_action_text, followUpDate: data.follow_up_date };
}

export async function updateOutstandingFollowUp(
  client: DbClient,
  venueId: string,
  leadId: string,
  input: { nextActionText: string | null; followUpDate: string | null },
): Promise<void> {
  const { error } = await client
    .from("leads")
    .update({
      next_action_text: input.nextActionText,
      follow_up_date: input.followUpDate,
    })
    .eq("id", leadId)
    .eq("venue_id", venueId);
  if (error) throw error;
}

/** Edit an existing note's body. */
export async function updateNote(
  client: DbClient,
  venueId: string,
  noteId: string,
  body: string,
): Promise<void> {
  const { error } = await client
    .from("lead_notes")
    .update({ body: body.trim() })
    .eq("id", noteId)
    .eq("venue_id", venueId);
  if (error) throw error;
}

/** Edit an existing task's title, due date, and/or assignee. */
export async function updateTask(
  client: DbClient,
  venueId: string,
  taskId: string,
  input: { title: string; dueDate: string; assignedToStaffId?: string | null },
): Promise<void> {
  const patch: Record<string, unknown> = {
    title: input.title.trim(),
    due_date: input.dueDate || null,
  };
  if (input.assignedToStaffId !== undefined) {
    patch.assigned_to_staff_id = input.assignedToStaffId?.trim() || null;
  }
  const { error } = await client
    .from("lead_tasks")
    .update(patch)
    .eq("id", taskId)
    .eq("venue_id", venueId);
  if (error) throw error;
}

/**
 * Move open one-off venue lead tasks onto an event as canonical event_tasks,
 * preserving ids so Task Center / workspace views stay one record.
 */
export async function migrateLeadTasksToEvent(
  client: DbClient,
  venueId: string,
  leadId: string,
  eventId: string,
  eventDate: string,
): Promise<number> {
  const { data: rows, error } = await client
    .from("lead_tasks")
    .select("id, title, due_date, completed, completed_at, assigned_to_staff_id")
    .eq("venue_id", venueId)
    .eq("lead_id", leadId);
  if (error) throw error;
  if (!rows?.length) return 0;

  let moved = 0;
  for (const row of rows as {
    id: string;
    title: string;
    due_date: string | null;
    completed: boolean;
    completed_at: string | null;
    assigned_to_staff_id: string | null;
  }[]) {
    const dueDate = row.due_date || eventDate || new Date().toISOString().slice(0, 10);
    const { error: insertError } = await client.from("event_tasks").insert({
      id: row.id,
      venue_id: venueId,
      event_id: eventId,
      title: row.title,
      description: null,
      owner_type: "coordinator",
      visibility: "coordinator_only",
      due_date: dueDate,
      days_offset: 0,
      due_date_locked: true,
      category: "custom",
      is_required: true,
      status: row.completed ? "complete" : "pending",
      completed_at: row.completed_at,
      assigned_to_staff_id: row.assigned_to_staff_id,
      sort_order: 0,
    });
    if (insertError) {
      // Id collision or schema drift — skip rather than fail conversion.
      console.error("migrateLeadTasksToEvent insert failed:", insertError.message);
      continue;
    }
    const { error: deleteError } = await client
      .from("lead_tasks")
      .delete()
      .eq("id", row.id)
      .eq("venue_id", venueId);
    if (deleteError) {
      console.error("migrateLeadTasksToEvent delete failed:", deleteError.message);
      // Roll back the event_task copy so we do not duplicate.
      await client.from("event_tasks").delete().eq("id", row.id).eq("venue_id", venueId);
      continue;
    }
    moved += 1;
  }
  return moved;
}

/** Log an activity record from the service layer (notes, tasks, relationship events). */
export async function insertActivity(
  client: DbClient,
  venueId: string,
  leadId: string,
  type: string,
  title: string,
  description?: string,
): Promise<void> {
  const { error } = await client
    .from("lead_activities")
    .insert({ venue_id: venueId, lead_id: leadId, type, title, description: description ?? null });
  if (error) throw error;
}
