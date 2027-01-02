/**
 * Clients application service. Server-only.
 */
import { cache } from "react";
import { isPastEventDate } from "@/lib/migration/historical-record";
import { occupancyFailureFromUnknown, calendarBlockFailureFromUnknown } from "@/lib/availability/event-occupancy";
import {
  coveringCalendarBlockTitle,
  eventCoverageInterval,
  mapCalendarBlockRow,
} from "@/lib/availability/calendar-block-coverage";
import { createClient } from "@/integrations/supabase/server";
import { createAdminClient } from "@/integrations/supabase/admin";
import { isSupabaseConfigured } from "@/lib/env";
import * as repo from "@/lib/clients/repository";
import { enqueueQuickBooksSync } from "@/lib/quickbooks/queue";
import { requireAdminUser } from "@/lib/hq/crm-service";
import type {
  Client,
  ClientActionResult,
  ClientInput,
  ClientStatus,
  ClientWithDetails,
  CreateClientResult,
} from "@/lib/clients/types";
import {
  validateClientInput,
  validateClientStatus,
} from "@/lib/clients/validation";
import { clientDisplayName } from "@/lib/clients/constants";
import {
  countClientListFilters,
  comingUpHorizonEnd,
  type ClientListFilterKey,
} from "@/lib/clients/list-filters";
import { getCanonicallyBookedClientIds } from "@/lib/booking-journey/canonical-booked";
import { getEventIdForClient } from "@/lib/events/repository";
import { venueToday } from "@/lib/venue/timezone";
import type { Lead } from "@/lib/leads/types";
import { getCurrentVenue } from "@/lib/venue/service";
import { exitEnrollmentsForBooking } from "@/lib/message-sequences/service";

function datedEventFromClient(
  input: Pick<ClientInput, "firstName" | "lastName" | "partnerFirstName" | "partnerLastName" | "eventType" | "eventDate" | "endDate" | "guestCount" | "ceremonyTime" | "receptionTime" | "setupTime" | "teardownTime" | "spaceId">,
  asHistoricalRecord = false,
): repo.DatedEventWrite {
  const coupleName = clientDisplayName(input.firstName, input.lastName, input.partnerFirstName, input.partnerLastName);
  const typeLabel = input.eventType?.replace(/_/g, " ") || "Event";
  return {
    name: `${coupleName} — ${typeLabel}`,
    eventType: input.eventType,
    eventDate: input.eventDate,
    eventEndDate: input.endDate,
    startTime: input.ceremonyTime,
    endTime: input.receptionTime,
    setupTime: input.setupTime,
    teardownTime: input.teardownTime,
    guestCount: input.guestCount,
    spaceId: input.spaceId,
    status: asHistoricalRecord ? "complete" : null,
  };
}

function occupancyClientFailure(err: unknown): CreateClientResult | null {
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

async function coveringClientEventBlockTitle(
  supabase: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  input: { eventDate: string; endDate?: string | null; ceremonyTime?: string | null },
): Promise<string | null> {
  const interval = eventCoverageInterval({
    eventDate: input.eventDate,
    eventEndDate: input.endDate,
    startTime: input.ceremonyTime,
  });
  const { data: blocks } = await supabase.from("calendar_blocks")
    .select("title, type, start_date, end_date, is_all_day, start_time, end_time, recurrence_rule, recurrence_interval, recurrence_ends_on, recurrence_count, blocks_availability")
    .eq("venue_id", venueId)
    .lte("start_date", interval.rangeEnd);
  return coveringCalendarBlockTitle(
    ((blocks ?? []) as Parameters<typeof mapCalendarBlockRow>[0][]).map(mapCalendarBlockRow),
    interval,
  );
}

async function withVenue<T>(
  fn: (supabase: Awaited<ReturnType<typeof createClient>>, venueId: string) => Promise<T>,
): Promise<T | ClientActionResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Session expired." };
  return fn(supabase, venue.id);
}

// ---- read -------------------------------------------------------------------

export async function getClients(filters?: { q?: string; status?: string }): Promise<Client[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getClients(await createClient(), venue.id, filters);
}

/**
 * Contract Builder picker — eligible operational customers only.
 * Does not replace getClients() for the Clients CRM list.
 */
export async function getSelectableContractClients(): Promise<Client[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getSelectableContractClients(await createClient(), venue.id);
}

/** Deep-link / selection preselect: keep that client in the picker unless cancelled. */
export async function ensureContractPickerClient(
  clients: Client[],
  clientId: string | null | undefined,
): Promise<Client[]> {
  if (!clientId || clients.some((c) => c.id === clientId)) return clients;
  const one = await getClient(clientId);
  if (!one || one.status === "cancelled") return clients;
  return [...clients, one];
}

/**
 * Needs Attention client ids: past-due payment, past-due required task,
 * or a conversation that still needs a response. Not unread, and not an
 * unsigned contract by itself.
 */
export async function getClientAttentionFlags(): Promise<Set<string>> {
  if (!isSupabaseConfigured) return new Set();
  const venue = await getCurrentVenue();
  if (!venue) return new Set();
  return repo.getClientAttentionFlags(await createClient(), venue.id, venueToday(venue.timezone));
}

/** Primary attention reason (+ extra count) per client for the Clients list. */
export async function getClientAttentionSummaries(): Promise<
  Map<string, import("@/lib/clients/attention").ClientAttentionSummary>
> {
  if (!isSupabaseConfigured) return new Map();
  const venue = await getCurrentVenue();
  if (!venue) return new Map();
  return repo.getClientAttentionSummaries(
    await createClient(),
    venue.id,
    venueToday(venue.timezone),
  );
}

type OperationalClientListCounts = Record<Exclude<ClientListFilterKey, "portal_activation">, number>;

const EMPTY_CLIENT_LIST_COUNTS: OperationalClientListCounts = {
  all: 0,
  coming_up: 0,
  needs_attention: 0,
  cancelled: 0,
  past: 0,
};

/**
 * Server-side counts for the Clients operational views. Dashboard tiles that
 * navigate to those views must use this — not a second, dashboard-only query.
 * portal_activation is a Luv deep-link only and is not counted here.
 */
export async function getClientListFilterCounts(): Promise<OperationalClientListCounts> {
  if (!isSupabaseConfigured) return EMPTY_CLIENT_LIST_COUNTS;
  const venue = await getCurrentVenue();
  if (!venue) return EMPTY_CLIENT_LIST_COUNTS;
  const supabase = await createClient();
  const today = venueToday(venue.timezone);
  const [clients, attentionClientIds, bookedIds] = await Promise.all([
    repo.getClients(supabase, venue.id),
    repo.getClientAttentionFlags(supabase, venue.id, today),
    getCanonicallyBookedClientIds(),
  ]);
  const bookedOrCancelled = clients.filter(
    (client) => client.status === "cancelled" || bookedIds.has(client.id),
  );
  return countClientListFilters(bookedOrCancelled, {
    today,
    comingUpOut: comingUpHorizonEnd(today),
    attentionClientIds,
    bookedClientIds: bookedIds,
  });
}

/**
 * Request-scoped `cache()` — generateMetadata + page both call getClient(id)
 * on the same render. Same pattern as getCurrentVenue: never cross-request,
 * never changes auth/venue isolation (still resolves via getCurrentVenue).
 */
export const getClient = cache(async (clientId: string): Promise<ClientWithDetails | null> => {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  return repo.getClient(await createClient(), venue.id, clientId);
});

// ---- create -----------------------------------------------------------------

/** Migration Center — mirrors lib/leads/service.ts's findActiveDuplicateLead(). */
export async function matchIncomingClient(incoming: {
  firstName: string;
  lastName: string;
  email?: string | null;
  partnerFirstName?: string | null;
  partnerLastName?: string | null;
}) {
  const { classifyPersonMatch } = await import("@/lib/import/match-policy");
  const venue = await getCurrentVenue();
  if (!venue) {
    return classifyPersonMatch(incoming, null, null);
  }
  const supabase = await createClient();
  const byEmail = await repo.findActiveClientByEmail(supabase, venue.id, incoming.email ?? "");
  const byName = await repo.findActiveClientByName(supabase, venue.id, incoming.firstName, incoming.lastName);
  return classifyPersonMatch(incoming, byEmail, byName);
}

/** White-Glove match — same classifyPersonMatch policy as self-service. */
export async function matchIncomingClientForVenue(
  venueId: string,
  incoming: {
    firstName: string;
    lastName: string;
    email?: string | null;
    partnerFirstName?: string | null;
    partnerLastName?: string | null;
  },
) {
  const { classifyPersonMatch } = await import("@/lib/import/match-policy");
  const actor = await requireAdminUser();
  if (!actor) return classifyPersonMatch(incoming, null, null);
  const admin = createAdminClient();
  const byEmail = await repo.findActiveClientByEmail(admin, venueId, incoming.email ?? "");
  const byName = await repo.findActiveClientByName(admin, venueId, incoming.firstName, incoming.lastName);
  return classifyPersonMatch(incoming, byEmail, byName);
}

export async function listImportClientEventRecords() {
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return listImportClientEventRecordsWithClient(await createClient(), venue.id);
}

export async function listImportClientEventRecordsForVenue(venueId: string) {
  const actor = await requireAdminUser();
  if (!actor) return [];
  return listImportClientEventRecordsWithClient(createAdminClient(), venueId);
}

async function listImportClientEventRecordsWithClient(
  supabase: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
) {
  const { sourceClientIdFromData, sourceEventIdFromData, importFingerprintFromData } = await import(
    "@/lib/import/client-event-match"
  );
  const { data: events, error } = await supabase
    .from("events")
    .select("id, client_id, event_date, event_type, guest_count, source_data, clients!inner(id, first_name, last_name, email, phone, partner_first_name, partner_last_name, internal_notes, relationship_id, source_data, status)")
    .eq("venue_id", venueId)
    .neq("status", "cancelled");
  if (error) {
    const fallback = await supabase
      .from("events")
      .select("id, client_id, event_date, event_type, guest_count, clients!inner(id, first_name, last_name, email, phone, partner_first_name, partner_last_name, internal_notes, relationship_id, status)")
      .eq("venue_id", venueId)
      .neq("status", "cancelled");
    if (fallback.error) throw fallback.error;
    return mapClientEventRows(fallback.data ?? [], sourceClientIdFromData, sourceEventIdFromData, importFingerprintFromData);
  }
  return mapClientEventRows(events ?? [], sourceClientIdFromData, sourceEventIdFromData, importFingerprintFromData);
}

function mapClientEventRows(
  rows: unknown[],
  sourceClientIdFromData: (data: Record<string, unknown> | null | undefined) => string | null,
  sourceEventIdFromData: (data: Record<string, unknown> | null | undefined) => string | null,
  importFingerprintFromData: (data: Record<string, unknown> | null | undefined) => string | null,
) {
  return (rows as Array<{
    id: string;
    client_id: string;
    event_date: string | null;
    event_type: string | null;
    guest_count: number | null;
    source_data?: Record<string, unknown> | null;
    clients: {
      id: string;
      first_name: string;
      last_name: string;
      email: string | null;
      phone: string | null;
      partner_first_name: string | null;
      partner_last_name: string | null;
      internal_notes: string | null;
      relationship_id: string | null;
      source_data?: Record<string, unknown> | null;
      status: string;
    } | Array<{
      id: string;
      first_name: string;
      last_name: string;
      email: string | null;
      phone: string | null;
      partner_first_name: string | null;
      partner_last_name: string | null;
      internal_notes: string | null;
      relationship_id: string | null;
      source_data?: Record<string, unknown> | null;
      status: string;
    }>;
  }>).flatMap((row) => {
    const client = Array.isArray(row.clients) ? row.clients[0] : row.clients;
    if (!client || client.status === "cancelled") return [];
    return [{
      clientId: client.id,
      eventId: row.id,
      relationshipId: client.relationship_id,
      firstName: client.first_name,
      lastName: client.last_name,
      email: client.email,
      phone: client.phone,
      partnerFirstName: client.partner_first_name,
      partnerLastName: client.partner_last_name,
      eventDate: row.event_date,
      eventType: row.event_type,
      guestCount: row.guest_count,
      internalNotes: client.internal_notes,
      sourceClientId: sourceClientIdFromData(client.source_data) ?? sourceClientIdFromData(row.source_data),
      sourceEventId: sourceEventIdFromData(row.source_data),
      clientFingerprint: importFingerprintFromData(client.source_data),
      eventFingerprint: importFingerprintFromData(row.source_data),
    }];
  });
}

export async function findActiveDuplicateClient(email: string, firstName: string, lastName: string): Promise<{ id: string } | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  const supabase = await createClient();
  return repo.findActiveDuplicateClient(supabase, venue.id, email, firstName, lastName);
}

/** White-Glove Migration (Hospitality Success Platform §2.2a step 4) — see createClientForVenue's doc comment for the pattern this mirrors. */
export async function findActiveDuplicateClientForVenue(venueId: string, email: string, firstName: string, lastName: string): Promise<{ id: string } | null> {
  if (!isSupabaseConfigured) return null;
  const actor = await requireAdminUser();
  if (!actor) return null;
  return repo.findActiveDuplicateClient(createAdminClient(), venueId, email, firstName, lastName);
}

/**
 * The real create-a-client logic, independent of how `venueId` was
 * resolved (a venue's own session vs. an HQ admin acting on their behalf).
 * Extracted so White-Glove imports (`createClientForVenue`, Hospitality
 * Success Platform §2.2a) run through the exact same engine self-service
 * does — calendar-block check, QuickBooks sync, stop-on-booking, auto-event
 * creation — rather than a second, drifting implementation.
 * Client invitation is sent at Client Planning release, not at create.
 */
async function createClientCore(
  supabase: Awaited<ReturnType<typeof createClient>>, venueId: string, input: ClientInput,
  historicalImport = false,
  importAsHistoricalRecord = false,
  lifecycleOpts?: {
    markAsAlreadyBooked?: boolean;
    lifecycleBookedAt?: string | null;
    actorUserId?: string | null;
  },
): Promise<CreateClientResult> {
  if (!historicalImport && !importAsHistoricalRecord && !input.skipIdentityReview) {
    const { findPossibleDuplicateMatches } = await import("@/lib/leads/duplicate-detection");
    const { requireIdentityDecision } = await import("@/lib/identity/decision");
    const matches = await findPossibleDuplicateMatches(supabase, venueId, {
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email,
      phone: input.phone,
      partnerFirstName: input.partnerFirstName,
      partnerLastName: input.partnerLastName,
      partnerEmail: input.partnerEmail,
    });
    const decided = requireIdentityDecision(matches, input.identityDecision);
    if (!decided.ok) {
      return {
        ok: false,
        code: "identity_review_required",
        matches: decided.matches,
        message: "We may already have this customer.",
      };
    }
  }

  const asHistorical = importAsHistoricalRecord && isPastEventDate(input.eventDate);
  if (importAsHistoricalRecord && input.eventDate && !asHistorical) {
    return { ok: false, message: "Only past Events can be imported as historical records. Future bookings still follow availability." };
  }
  let clientId: string;
  let eventId: string | null;
  if (asHistorical && input.eventDate) {
    try {
      const row = await repo.insertClientWithDatedEvent(
        supabase, venueId, input, datedEventFromClient(input, true), undefined, historicalImport,
      );
      clientId = row.clientId;
      eventId = row.eventId;
    } catch (err) {
      const fail = occupancyClientFailure(err);
      if (fail) return fail;
      throw err;
    }
  } else if (!historicalImport && !importAsHistoricalRecord && !lifecycleOpts?.markAsAlreadyBooked) {
    if (!input.eventDate?.trim()) {
      return {
        ok: false,
        message: "A booked client needs an event date.",
        errors: { eventDate: "Event date is required." },
      };
    }
    clientId = await repo.insertClient(supabase, venueId, input, undefined, historicalImport);
    const dated = datedEventFromClient(input);
    const { bookClient } = await import("@/lib/booking-journey/book-client");
    const booked = await bookClient(supabase, {
      venueId,
      clientId,
      source: "manual",
      spaceId: input.spaceId,
      lifecycleOrigin: "direct",
      event: {
        name: dated.name,
        eventType: input.eventType,
        eventDate: input.eventDate,
        eventEndDate: input.endDate,
        startTime: input.ceremonyTime,
        endTime: input.receptionTime,
        setupTime: input.setupTime,
        teardownTime: input.teardownTime,
        guestCount: input.guestCount,
      },
    });
    if (!booked.ok) {
      await repo.abandonUnbookedImportedClient(supabase, venueId, clientId);
      return { ok: false, message: booked.message };
    }
    eventId = booked.eventId;
  } else {
    clientId = await repo.insertClient(supabase, venueId, input, undefined, historicalImport);
    eventId = null;
    if (lifecycleOpts?.markAsAlreadyBooked && input.eventDate) {
      try {
        const { insertImportedBookedEvent } = await import("@/lib/booking-journey/import-booked-event");
        eventId = await insertImportedBookedEvent(supabase, {
          venueId,
          clientId,
          input,
          kind: "upcoming",
          eventDate: input.eventDate,
        });
      } catch (err) {
        await repo.abandonUnbookedImportedClient(supabase, venueId, clientId);
        const fail = occupancyClientFailure(err);
        if (fail) return fail;
        const blocked = calendarBlockFailureFromUnknown(err);
        if (blocked) return { ok: false, message: blocked.message };
        throw err;
      }
      const { error: statusError } = await supabase.from("clients")
        .update({ status: "confirmed" })
        .eq("id", clientId)
        .eq("venue_id", venueId);
      if (statusError) console.error("Imported client confirmed status failed:", statusError.message);
    }
  }
  if (asHistorical && eventId) {
    const { stampOriginalBookingDate } = await import("@/lib/events/repository");
    const { knownOriginalBookingDate } = await import("@/lib/booking-journey/import-booked-event");
    await stampOriginalBookingDate(
      supabase,
      venueId,
      eventId,
      knownOriginalBookingDate(input.originalBookedOn),
    );
  }

  if (!historicalImport && !importAsHistoricalRecord) {
    void enqueueQuickBooksSync(venueId, "customer", clientId, {
      firstName: input.firstName, lastName: input.lastName,
      partnerFirstName: input.partnerFirstName, partnerLastName: input.partnerLastName,
      email: input.email, phone: input.phone,
    });
  }

  // Stop sales sequences only when the venue has actually booked
  // (historical import or an explicit already-booked import). Preparing a
  // client does not book, so it must not exit enrollments.
  if (asHistorical || lifecycleOpts?.markAsAlreadyBooked) {
    const { data: newClient } = await supabase.from("clients").select("relationship_id")
      .eq("id", clientId).maybeSingle<{ relationship_id: string | null }>();
    if (newClient?.relationship_id) {
      void exitEnrollmentsForBooking(supabase, venueId, newClient.relationship_id)
        .catch((e) => console.error("Series exit-on-booking failed:", e));
    }
  }

  // Lifecycle Booking (distinct from events.booked_at payment timing):
  // - Live Direct Add with a dated Event → origin=direct, date = now
  // - Historical / brought-in booked client → origin=import; date only if known
  // - Never infer from contract/payment alone
  const { recordLifecycleBooking } = await import("@/lib/lifecycle-bookings/service");
  const knownImportDate = lifecycleOpts?.lifecycleBookedAt?.trim() || null;
  if (historicalImport || asHistorical || lifecycleOpts?.markAsAlreadyBooked) {
    if (eventId || lifecycleOpts?.markAsAlreadyBooked || knownImportDate) {
      const recorded = await recordLifecycleBooking(supabase, {
        venueId,
        clientId,
        origin: "import",
        occurredAt: knownImportDate,
        actorUserId: lifecycleOpts?.actorUserId ?? null,
        metadata: { source: "historical_client_import", dateKnown: !!knownImportDate },
      });
      if (!recorded.ok) console.error("Import lifecycle booking failed:", recorded.message);
    }
  } else if (eventId && (historicalImport || importAsHistoricalRecord || lifecycleOpts?.markAsAlreadyBooked)) {
    const { data: { user } } = await supabase.auth.getUser();
    const recorded = await recordLifecycleBooking(supabase, {
      venueId,
      clientId,
      origin: "direct",
      actorUserId: user?.id ?? lifecycleOpts?.actorUserId ?? null,
      metadata: { source: "direct_add" },
    });
    if (!recorded.ok) console.error("Direct lifecycle booking failed:", recorded.message);
  }

  // Invitation is sent when Client Planning is explicitly released, not at
  // create. Historical imports still skip live side effects at insert-time
  // via insertClient(..., historicalImport).
  return { ok: true, clientId, eventId, invitationSent: false };
}

export async function createClient_(
  input: ClientInput,
  historicalImport = false,
  importAsHistoricalRecord = false,
  lifecycleOpts?: { markAsAlreadyBooked?: boolean; lifecycleBookedAt?: string | null },
): Promise<CreateClientResult> {
  const errors = validateClientInput(input);
  if (!historicalImport && !importAsHistoricalRecord && !input.eventDate.trim()) {
    errors.eventDate = "Event date is required.";
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const result = await withVenue(async (supabase, venueId) => {
    const { data: { user } } = await supabase.auth.getUser();
    return createClientCore(supabase, venueId, input, historicalImport, importAsHistoricalRecord, {
      ...lifecycleOpts,
      actorUserId: user?.id ?? null,
    });
  });
  return result as CreateClientResult;
}

/**
 * White-Glove Migration (Hospitality Success Platform §2.2a step 4) — an
 * HQ admin importing on a venue's behalf. Requires an explicit venueId (no
 * session-derived venue exists for an HQ admin) and runs via
 * createAdminClient() (service_role), the only role create_client_atomic's
 * p_venue_id_override honors. Every write is otherwise identical to
 * self-service — same validation, same core function, same side effects.
 */
export async function createClientForVenue(
  venueId: string,
  input: ClientInput,
  historicalImport = true,
  importAsHistoricalRecord = false,
  lifecycleOpts?: { markAsAlreadyBooked?: boolean; lifecycleBookedAt?: string | null },
): Promise<CreateClientResult> {
  const actor = await requireAdminUser();
  if (!actor) return { ok: false, message: "Not signed in as an HQ admin." };
  const errors = validateClientInput(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const admin = createAdminClient();
  return createClientCore(admin, venueId, input, historicalImport, importAsHistoricalRecord, {
    ...lifecycleOpts,
    actorUserId: actor.userId,
  });
}

/** Workspace exists; Planning and pipeline Booked wait for commercial Booked. */
async function markConvertedClientAsBookingFile(
  supabase: Parameters<typeof repo.insertClient>[0],
  venueId: string,
  clientId: string,
): Promise<void> {
  const { error } = await supabase.from("clients")
    .update({ status: "booking" })
    .eq("id", clientId)
    .eq("venue_id", venueId)
    .eq("status", "planning")
    .is("lifecycle_booked_at", null);
  if (error) {
    console.error("Could not set booking-file client status:", error.message);
  }
}

export async function convertLeadToClient(
  lead: Lead,
  opts?: { spaceId?: string; commercialOnly?: boolean },
): Promise<CreateClientResult> {
  void opts?.commercialOnly;
  const spaceId = opts?.spaceId?.trim() || "";
  // Preparing a client does not create an occupying Event. The Booked
  // transition creates that Event from the client's preferred date.
  const input: ClientInput = {
    firstName: lead.firstName,
    lastName: lead.lastName,
    email: lead.email ?? "",
    phone: lead.phone ?? "",
    partnerFirstName: lead.partnerFirstName ?? "",
    partnerLastName: lead.partnerLastName ?? "",
    partnerEmail: lead.partnerEmail ?? "",
    eventType: lead.eventType ?? "",
    eventDate: lead.eventDate ?? "",
    endDate: lead.endDate ?? "",
    guestCount: lead.guestCount != null ? String(lead.guestCount) : "",
    ceremonyTime: "",
    receptionTime: "",
    setupTime: "",
    teardownTime: "",
    rehearsalDate: "",
    internalNotes: "",
    spaceId,
  };
  const result = await withVenue(async (supabase, venueId) => {
    // Preparing the client does not occupy a date, so calendar coverage is
    // not a reason to refuse conversion. Booked is the occupancy decision.
    // Lead Pipeline — Release Readiness, Release Blocker #2. clients.lead_id
    // is now uniquely constrained (a double-click or a race between two
    // tabs could otherwise create two Clients for one Lead) — this
    // pre-check gives a friendly message in the common case; the
    // try/catch below is the actual guarantee, for the race itself.
    const { data: existingClient } = await supabase.from("clients")
      .select("id").eq("lead_id", lead.id).eq("venue_id", venueId).maybeSingle<{ id: string }>();
    if (existingClient) {
      const eventId = await getEventIdForClient(supabase, venueId, existingClient.id);
      // Start booking file / quiet ensure create the workspace only.
      // bookClient is the only pipeline-Booked write. Start booking file must not call it.
      await markConvertedClientAsBookingFile(supabase, venueId, existingClient.id);
      if (lead.relationshipId) {
        const { setVenueCoupleInboxOwner } = await import(
          "@/lib/conversations/inbox-ownership-write"
        );
        await setVenueCoupleInboxOwner(supabase, {
          venueId,
          relationshipId: lead.relationshipId,
          ownerKind: "lead",
          leadId: lead.id,
        });
      }
      if (eventId) {
        const eventDate = lead.eventDate || new Date().toISOString().slice(0, 10);
        try {
          const { migrateLeadTasksToEvent } = await import("@/lib/leads/repository");
          await migrateLeadTasksToEvent(supabase, venueId, lead.id, eventId, eventDate);
        } catch (err) {
          console.error("Could not migrate lead venue tasks to event:", err);
        }
      }
      return { ok: true, clientId: existingClient.id, eventId, invitationSent: false } as CreateClientResult;
    }
    let clientId: string;
    const eventId: string | null = null;
    try {
      clientId = await repo.insertClient(supabase, venueId, input, lead.id);
    } catch (err) {
      const occupancy = occupancyClientFailure(err);
      if (occupancy) return occupancy;
      // The true race: two near-simultaneous conversions both passed the
      // pre-check above before either had committed. clients_lead_id_unique
      // is the actual guarantee — Postgres unique_violation is 23505.
      if (err && typeof err === "object" && "code" in err && (err as { code: string }).code === "23505") {
        const { data: raceClient } = await supabase.from("clients")
          .select("id").eq("lead_id", lead.id).eq("venue_id", venueId).maybeSingle<{ id: string }>();
        if (raceClient) {
          const raceEventId = await getEventIdForClient(supabase, venueId, raceClient.id);
          await markConvertedClientAsBookingFile(supabase, venueId, raceClient.id);
          if (lead.relationshipId) {
            const { setVenueCoupleInboxOwner } = await import(
              "@/lib/conversations/inbox-ownership-write"
            );
            await setVenueCoupleInboxOwner(supabase, {
              venueId,
              relationshipId: lead.relationshipId,
              ownerKind: "lead",
              leadId: lead.id,
            });
          }
          return { ok: true, clientId: raceClient.id, eventId: raceEventId, invitationSent: false } as CreateClientResult;
        }
      }
      throw err;
    }
    await repo.insertClientActivity(supabase, venueId, clientId, "note_added",
      "Welcome note", `Converted from lead inquiry — ${lead.firstName} ${lead.lastName}`);
    // Date holds stay active until book_relationship (Booked). Client ≠ Booked.

    // Series exit and pipeline Booked happen only at commercial Booked.

    // Sales → Booking Journey walkthrough — a document uploaded to the Lead
    // (a signed proposal, inspiration photos, anything) kept lead_id
    // forever and never gained a client_id/event_id, so it silently
    // vanished from the Client Workspace's Documents tab the moment the
    // lead converted — the couple's own file, missing its own proposal.
    // The document still belongs to this couple; it just needs the same
    // tag a document uploaded here today would get — documents_one_entity
    // means exactly one of lead_id/client_id/event_id/vendor_id, never two,
    // so lead_id must actually clear, not just gain a second tag alongside it.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase.from("documents") as any)
      .update(eventId ? { lead_id: null, event_id: eventId } : { lead_id: null, client_id: clientId })
      .eq("lead_id", lead.id).eq("venue_id", venueId);

    await markConvertedClientAsBookingFile(supabase, venueId, clientId);

    // Starting the booking workspace does not make this person a Client.
    // The conversation stays with the Lead until the relationship is booked.
    if (lead.relationshipId) {
      const { setVenueCoupleInboxOwner } = await import(
        "@/lib/conversations/inbox-ownership-write"
      );
      await setVenueCoupleInboxOwner(supabase, {
        venueId,
        relationshipId: lead.relationshipId,
        ownerKind: "lead",
        leadId: lead.id,
      });
    }

    if (eventId) {
      const eventDate = lead.eventDate || new Date().toISOString().slice(0, 10);
      try {
        const { migrateLeadTasksToEvent } = await import("@/lib/leads/repository");
        await migrateLeadTasksToEvent(supabase, venueId, lead.id, eventId, eventDate);
      } catch (err) {
        console.error("Could not migrate lead venue tasks to event:", err);
      }
    }

    return { ok: true, clientId, eventId } as CreateClientResult;
  });
  const r = result as CreateClientResult;
  if (!r.ok) return r;
  // Invitation is sent when Client Planning is explicitly released, not at
  // Book This Lead. Keep invitationSent on the result shape so existing
  // callers stay typed; it is always false here.
  return { ok: true, clientId: r.clientId, eventId: r.eventId, invitationSent: false };
}

// ---- update -----------------------------------------------------------------

function isUniqueViolation(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && "code" in err && (err as { code: string }).code === "23505");
}

export async function updateClientInfo(clientId: string, input: ClientInput): Promise<ClientActionResult> {
  const errors = validateClientInput(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  try {
    const result = await withVenue(async (supabase, venueId) => {
      await repo.updateClientInfo(supabase, venueId, clientId, input);
      await repo.insertClientActivity(supabase, venueId, clientId, "lead_updated", "Client information updated");
      // A client's name/email changing after their QBO Customer was already
      // created should re-sync — the queue's payload_hash dedup handles
      // this safely (a no-op if nothing sync-relevant actually changed).
      void enqueueQuickBooksSync(venueId, "customer", clientId, {
        firstName: input.firstName, lastName: input.lastName,
        partnerFirstName: input.partnerFirstName, partnerLastName: input.partnerLastName,
        email: input.email, phone: input.phone,
      });
      return { ok: true } as ClientActionResult;
    });
    return result as ClientActionResult;
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { ok: false, message: "That email is already used by another relationship." };
    }
    throw err;
  }
}

export async function updateClientStatus_(clientId: string, status: string): Promise<ClientActionResult> {
  if (!validateClientStatus(status)) return { ok: false, message: `"${status}" is not a valid status.` };
  const result = await withVenue(async (supabase, venueId) => {
    await repo.updateClientStatus(supabase, venueId, clientId, status as ClientStatus);
    return { ok: true } as ClientActionResult;
  });
  return result as ClientActionResult;
}

// ---- notes ------------------------------------------------------------------

export async function addClientNote(clientId: string, body: string): Promise<ClientActionResult> {
  if (!body.trim()) return { ok: false, message: "Note cannot be empty." };
  const result = await withVenue(async (supabase, venueId) => {
    await repo.insertClientNote(supabase, venueId, clientId, body);
    await repo.insertClientActivity(supabase, venueId, clientId, "note_added", "Note added");
    return { ok: true } as ClientActionResult;
  });
  return result as ClientActionResult;
}

export async function updateClientNote_(noteId: string, clientId: string, body: string): Promise<ClientActionResult> {
  if (!body.trim()) return { ok: false, message: "Note cannot be empty." };
  const result = await withVenue(async (supabase, venueId) => {
    await repo.updateClientNote(supabase, venueId, noteId, body);
    await repo.insertClientActivity(supabase, venueId, clientId, "note_updated", "Note edited");
    return { ok: true } as ClientActionResult;
  });
  return result as ClientActionResult;
}

export async function deleteClientNote_(noteId: string): Promise<ClientActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const deleted = await repo.deleteClientNote(supabase, venueId, noteId);
    if (!deleted.ok) return { ok: false, message: deleted.message } as ClientActionResult;
    return { ok: true } as ClientActionResult;
  });
  return result as ClientActionResult;
}

