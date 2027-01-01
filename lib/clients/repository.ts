/**
 * Clients data access layer. Server-only.
 */
import { occupancyFailureFromUnknown, OccupancyWriteError, calendarBlockFailureFromUnknown, CalendarBlockWriteError } from "@/lib/availability/event-occupancy";
import { createClient } from "@/integrations/supabase/server";
import { normalizeVenuePhoneInput } from "@/lib/sms/phone";
import {
  summarizeClientAttention,
  type ClientAttentionReason,
  type ClientAttentionSummary,
} from "@/lib/clients/attention";
import type {
  Client,
  ClientActivity,
  ClientInput,
  ClientNote,
  ClientStatus,
  ClientWithDetails,
} from "@/lib/clients/types";
import { relationshipContactPatch } from "@/lib/clients/contact-edit";
import { isSelectableForNewContract } from "@/lib/clients/contract-picker";
import { identityRpcFields } from "@/lib/identity/decision";

type DbClient = Awaited<ReturnType<typeof createClient>>;

// ---- row types --------------------------------------------------------------

type ClientRow = {
  id: string; venue_id: string; lead_id: string | null;
  status: ClientStatus;
  first_name: string; last_name: string; email: string | null; phone: string | null;
  partner_first_name: string | null; partner_last_name: string | null;
  partner_email: string | null; event_type: string | null;
  event_date: string | null; end_date: string | null;
  guest_count: number | null; ceremony_time: string | null;
  reception_time: string | null; rehearsal_date: string | null;
  internal_notes: string | null; relationship_id: string | null;
  exclude_from_business_reporting?: boolean;
  created_at: string; updated_at: string;
};
type NoteRow  = { id: string; venue_id: string; client_id: string; body: string; created_at: string; updated_at: string; };
type ActRow   = { id: string; venue_id: string; client_id: string; type: string; title: string; description: string | null; created_at: string; };

function mapClient(r: ClientRow): Client {
  return {
    id: r.id, venueId: r.venue_id, leadId: r.lead_id, status: r.status,
    firstName: r.first_name, lastName: r.last_name, email: r.email, phone: r.phone,
    partnerFirstName: r.partner_first_name, partnerLastName: r.partner_last_name,
    partnerEmail: r.partner_email, eventType: r.event_type, eventDate: r.event_date,
    endDate: r.end_date, guestCount: r.guest_count, ceremonyTime: r.ceremony_time,
    receptionTime: r.reception_time, rehearsalDate: r.rehearsal_date,
    internalNotes: r.internal_notes,     relationshipId: r.relationship_id ?? null,
    excludeFromBusinessReporting: r.exclude_from_business_reporting ?? false,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
const mapNote = (r: NoteRow): ClientNote => ({ id: r.id, venueId: r.venue_id, clientId: r.client_id, body: r.body, createdAt: r.created_at, updatedAt: r.updated_at });
const mapAct  = (r: ActRow):  ClientActivity => ({ id: r.id, venueId: r.venue_id, clientId: r.client_id, type: r.type, title: r.title, description: r.description, createdAt: r.created_at });

// ---- queries ----------------------------------------------------------------

export async function getClients(
  client: DbClient,
  venueId: string,
  filters?: { q?: string; status?: string; includeArchived?: boolean },
): Promise<Client[]> {
  let q = client.from("clients").select("*").eq("venue_id", venueId);
  if (filters?.status) q = q.eq("status", filters.status);
  if (filters?.q) {
    const term = `%${filters.q}%`;
    q = q.or(`first_name.ilike.${term},last_name.ilike.${term},email.ilike.${term},partner_first_name.ilike.${term},partner_last_name.ilike.${term}`);
  }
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
  const { data, error } = await q.order("event_date", { ascending: true, nullsFirst: false });
  if (error) throw error;
  return (data as ClientRow[]).map(mapClient);
}

/**
 * Clients eligible for a NEW contract. State/relationship filter only —
 * not a name-string hide. getClients() remains the unfiltered CRM list.
 */
export async function getSelectableContractClients(
  client: DbClient,
  venueId: string,
): Promise<Client[]> {
  const { data, error } = await client
    .from("clients")
    .select("*")
    .eq("venue_id", venueId)
    .order("event_date", { ascending: true, nullsFirst: false });
  if (error) throw error;
  const rows = (data as ClientRow[]).map(mapClient);
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const leadIds = [...new Set(rows.map((r) => r.leadId).filter((id): id is string => !!id))];

  const [leadsRes, eventsRes, contractsRes, plansRes] = await Promise.all([
    leadIds.length > 0
      ? client.from("leads").select("id, sales_stage").eq("venue_id", venueId).in("id", leadIds)
      : Promise.resolve({ data: [] as { id: string; sales_stage: string | null }[], error: null }),
    client.from("events").select("client_id").eq("venue_id", venueId).in("client_id", ids),
    client.from("contracts").select("client_id").eq("venue_id", venueId).in("client_id", ids),
    client.from("payment_schedules").select("client_id").eq("venue_id", venueId).in("client_id", ids),
  ]);
  if (leadsRes.error) throw leadsRes.error;
  if (eventsRes.error) throw eventsRes.error;
  if (contractsRes.error) throw contractsRes.error;
  if (plansRes.error) throw plansRes.error;

  const leadStage = new Map(
    ((leadsRes.data ?? []) as { id: string; sales_stage: string | null }[])
      .map((l) => [l.id, l.sales_stage]),
  );
  const withEvent = new Set(
    ((eventsRes.data ?? []) as { client_id: string | null }[])
      .map((e) => e.client_id)
      .filter((id): id is string => !!id),
  );
  const withContract = new Set(
    ((contractsRes.data ?? []) as { client_id: string | null }[])
      .map((c) => c.client_id)
      .filter((id): id is string => !!id),
  );
  const withPlan = new Set(
    ((plansRes.data ?? []) as { client_id: string | null }[])
      .map((p) => p.client_id)
      .filter((id): id is string => !!id),
  );

  return rows.filter((row) => isSelectableForNewContract({
    id: row.id,
    status: row.status,
    excludeFromBusinessReporting: row.excludeFromBusinessReporting,
    leadId: row.leadId,
    leadSalesStage: row.leadId ? (leadStage.get(row.leadId) ?? null) : null,
    hasEvent: withEvent.has(row.id),
    hasContract: withContract.has(row.id),
    hasPaymentSchedule: withPlan.has(row.id),
  }));
}

/**
 * Concrete unresolved actions for Needs Attention.
 * Not unread, and not an unsigned contract by itself.
 *
 * - past-due payment
 * - past-due required event task (incomplete)
 * - inbound message that still needs a response (`conversations.needs_response`)
 *
 * Opening a message does not clear `needs_response`. A reply or an explicit
 * "No response needed" does. A later qualifying inbound message sets it again.
 */
/**
 * Needs Attention summaries keyed by client id (primary reason + extra count).
 * Flags alone are derived via {@link getClientAttentionFlags}.
 */
export async function getClientAttentionSummaries(
  client: DbClient,
  venueId: string,
  today: string,
): Promise<Map<string, ClientAttentionSummary>> {
  const [overdue, overdueTasks, needsResponse] = await Promise.all([
    client.from("payment_line_items")
      .select("payment_schedules!inner(client_id, invoices!payment_schedules_invoice_id_fkey(status))")
      .eq("venue_id", venueId)
      .or(`status.eq.overdue,and(status.eq.pending,due_date.lt.${today})`),
    client.from("event_tasks")
      .select("event_id")
      .eq("venue_id", venueId)
      .eq("is_required", true)
      .lt("due_date", today)
      .is("completed_at", null)
      .not("status", "in", "(complete,waived)"),
    client.from("conversations")
      .select("relationship_id")
      .eq("venue_id", venueId)
      .eq("needs_response", true)
      .not("relationship_id", "is", null),
  ]);

  const byClient = new Map<string, Set<ClientAttentionReason>>();
  const add = (clientId: string, reason: ClientAttentionReason) => {
    const set = byClient.get(clientId) ?? new Set<ClientAttentionReason>();
    set.add(reason);
    byClient.set(clientId, set);
  };

  type InvoiceStatus = { status: string | null } | { status: string | null }[] | null;
  type OverdueRow = {
    payment_schedules:
      | { client_id: string | null; invoices: InvoiceStatus }
      | { client_id: string | null; invoices: InvoiceStatus }[]
      | null;
  };
  for (const row of (overdue.data ?? []) as unknown as OverdueRow[]) {
    const schedule = Array.isArray(row.payment_schedules) ? row.payment_schedules[0] : row.payment_schedules;
    const invoice = Array.isArray(schedule?.invoices) ? schedule.invoices[0] : schedule?.invoices;
    // Void and draft plans can keep overdue lines in storage. They are not money still owed.
    if (invoice?.status === "void" || invoice?.status === "draft") continue;
    if (schedule?.client_id) add(schedule.client_id, "past_due_payment");
  }

  const eventIds = [...new Set(
    ((overdueTasks.data ?? []) as { event_id: string | null }[])
      .map((row) => row.event_id)
      .filter((id): id is string => !!id),
  )];
  if (eventIds.length > 0) {
    const { data: events } = await client
      .from("events")
      .select("client_id")
      .eq("venue_id", venueId)
      .in("id", eventIds);
    for (const row of (events ?? []) as { client_id: string | null }[]) {
      if (row.client_id) add(row.client_id, "task_overdue");
    }
  }

  const relationshipIds = [...new Set(
    ((needsResponse.data ?? []) as { relationship_id: string | null }[])
      .map((row) => row.relationship_id)
      .filter((id): id is string => !!id),
  )];
  if (relationshipIds.length > 0) {
    const { data: clients } = await client
      .from("clients")
      .select("id")
      .eq("venue_id", venueId)
      .in("relationship_id", relationshipIds);
    for (const row of (clients ?? []) as { id: string }[]) add(row.id, "needs_reply");
  }

  const summaries = new Map<string, ClientAttentionSummary>();
  for (const [clientId, reasons] of byClient) {
    const summary = summarizeClientAttention(reasons);
    if (summary) summaries.set(clientId, summary);
  }
  return summaries;
}

export async function getClientAttentionFlags(
  client: DbClient,
  venueId: string,
  today: string,
): Promise<Set<string>> {
  const summaries = await getClientAttentionSummaries(client, venueId, today);
  return new Set(summaries.keys());
}

export async function getClient(client: DbClient, venueId: string, clientId: string): Promise<ClientWithDetails | null> {
  const [cRes, nRes, aRes, evRes] = await Promise.all([
    client.from("clients").select("*").eq("id", clientId).eq("venue_id", venueId).maybeSingle<ClientRow>(),
    client.from("client_notes").select("*").eq("client_id", clientId).order("created_at", { ascending: false }),
    client.from("client_activities").select("*").eq("client_id", clientId).eq("venue_id", venueId).order("created_at", { ascending: false }),
    // Booking workspace assumes one linked event. Multi-event clients still
    // open the workspace via the earliest event date; Inbox Documents routing
    // (I3) separately refuses to invent an event when eventCount !== 1.
    client
      .from("events")
      .select("id")
      .eq("client_id", clientId)
      .eq("venue_id", venueId)
      .or("booked_at.not.is.null,status.neq.draft")
      .order("event_date", { ascending: true })
      .limit(1)
      .maybeSingle<{ id: string }>(),
  ]);
  if (cRes.error) throw cRes.error;
  if (nRes.error) throw nRes.error;
  if (aRes.error) throw aRes.error;
  if (evRes.error) throw evRes.error;
  if (!cRes.data) return null;
  return {
    ...mapClient(cRes.data),
    notes: (nRes.data as NoteRow[]).map(mapNote),
    activities: (aRes.data as ActRow[]).map(mapAct),
    linkedEventId: evRes.data?.id ?? null,
  };
}

// ---- mutations --------------------------------------------------------------

function toClientRow(venueId: string, input: ClientInput, leadId?: string | null): Record<string, unknown> {
  return {
    venue_id: venueId,
    ...(leadId !== undefined ? { lead_id: leadId || null } : {}),
    first_name: input.firstName.trim(),
    last_name: input.lastName.trim(),
    email: input.email.trim() || null,
    phone: normalizeVenuePhoneInput(input.phone) || null,
    partner_first_name: input.partnerFirstName.trim() || null,
    partner_last_name: input.partnerLastName.trim() || null,
    partner_email: input.partnerEmail.trim() || null,
    event_type: input.eventType || null,
    event_date: input.eventDate || null,
    end_date: input.endDate || null,
    guest_count: input.guestCount.trim() ? parseInt(input.guestCount, 10) : null,
    ceremony_time: input.ceremonyTime || null,
    reception_time: input.receptionTime || null,
    rehearsal_date: input.rehearsalDate || null,
    internal_notes: input.internalNotes.trim() || null,
  };
}

/**
 * Migration Center (Hospitality Success Platform §2.1) — ports
 * lib/leads/repository.ts's findActiveDuplicate() to Clients. Scoped to
 * still-active clients (not 'cancelled'), email match with a first+last
 * name fallback when no email is given, exactly mirroring the Leads
 * precedent that shipped as a named release blocker.
 */
export async function findActiveDuplicateClient(
  client: DbClient, venueId: string, email: string, firstName: string, lastName: string,
): Promise<{ id: string } | null> {
  let q = client.from("clients").select("id")
    .eq("venue_id", venueId)
    .neq("status", "cancelled");
  const trimmedEmail = email.trim();
  q = trimmedEmail
    ? q.ilike("email", trimmedEmail)
    : q.ilike("first_name", firstName.trim()).ilike("last_name", lastName.trim());
  const { data, error } = await q.limit(1).maybeSingle<{ id: string }>();
  if (error) throw error;
  return data ?? null;
}

export type ActivePersonMatchRow = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
};

function mapPersonMatchRow(row: {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
}): ActivePersonMatchRow {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
  };
}

/** Email lookup only — callers classify name agreement separately. */
export async function findActiveClientByEmail(
  client: DbClient, venueId: string, email: string,
): Promise<ActivePersonMatchRow | null> {
  const trimmed = email.trim();
  if (!trimmed) return null;
  const { data, error } = await client.from("clients").select("id, first_name, last_name, email")
    .eq("venue_id", venueId)
    .neq("status", "cancelled")
    .ilike("email", trimmed)
    .limit(1)
    .maybeSingle<{ id: string; first_name: string; last_name: string; email: string | null }>();
  if (error) throw error;
  return data ? mapPersonMatchRow(data) : null;
}

/** Name lookup only — callers classify email agreement separately. */
export async function findActiveClientByName(
  client: DbClient, venueId: string, firstName: string, lastName: string,
): Promise<ActivePersonMatchRow | null> {
  const first = firstName.trim();
  const last = lastName.trim();
  if (!first || !last) return null;
  const { data, error } = await client.from("clients").select("id, first_name, last_name, email")
    .eq("venue_id", venueId)
    .neq("status", "cancelled")
    .ilike("first_name", first)
    .ilike("last_name", last)
    .limit(1)
    .maybeSingle<{ id: string; first_name: string; last_name: string; email: string | null }>();
  if (error) throw error;
  return data ? mapPersonMatchRow(data) : null;
}

function clientAtomicPayload(input: ClientInput, leadId?: string | null, historicalImport = false) {
  return {
    leadId: leadId || null,
    firstName: input.firstName.trim(),
    lastName: input.lastName.trim(),
    email: input.email.trim(),
    phone: normalizeVenuePhoneInput(input.phone),
    partnerFirstName: input.partnerFirstName.trim(),
    partnerLastName: input.partnerLastName.trim(),
    partnerEmail: input.partnerEmail.trim(),
    eventType: input.eventType,
    eventDate: input.eventDate,
    endDate: input.endDate,
    guestCount: input.guestCount,
    ceremonyTime: input.ceremonyTime,
    receptionTime: input.receptionTime,
    rehearsalDate: input.rehearsalDate,
    internalNotes: input.internalNotes.trim(),
    isHistoricalImport: historicalImport,
    ...identityRpcFields(input.identityDecision),
  };
}

export async function insertClient(
  client: DbClient, venueId: string, input: ClientInput, leadId?: string | null, historicalImport = false,
): Promise<string> {
  // Program 2 Phase 2B: every Client resolves a relationship_id at create
  // time, regardless of origin. Converted-from-a-Lead clients inherit the
  // Lead's already-resolved relationship (no extra round trip); directly
  // created clients (no Lead) resolve/create one via the same shared
  // logic every other entry point uses — this is the fix for the
  // "Client with no Lead has no Conversation" gap named in
  // docs/architecture-delta-phase-2a-backend.md.
  //
  // Relationship resolution and the Client insert used to be two separate
  // network calls — if the second failed, the first had already committed,
  // leaving an orphaned Relationship with no visible Client. Same bug
  // shape confirmed and fixed for Leads (create_lead_atomic); this is the
  // identical fix for Clients. For a normal venue session, venueId isn't
  // actually used by the RPC — it resolves itself via
  // current_user_venue_id(), the same RLS-backed source of truth every
  // policy on these tables uses. p_venue_id_override is always passed
  // through too (White-Glove, 2026-07-22): safe for every caller, since
  // the RPC itself only honors it for a genuine service_role caller
  // (20261141000000_white_glove_atomic_venue_override.sql) — this is what
  // lets a white-glove staff action call this exact same function, with
  // an admin client and this venueId, and land in the right venue.
  const { data, error } = await client.rpc("create_client_atomic", {
    payload: clientAtomicPayload(input, leadId, historicalImport),
    p_venue_id_override: venueId,
  });
  if (error) throw error;
  return data as string;
}

export type DatedEventWrite = {
  name: string;
  eventType?: string | null;
  eventDate: string;
  eventEndDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  setupTime?: string | null;
  teardownTime?: string | null;
  guestCount?: string | null;
  spaceId?: string | null;
  /** Reviewed historical record only — past Events with status complete. */
  status?: "complete" | null;
};

/** Client + dated Event in one Postgres transaction (occupancy trigger on insert). */
export async function insertClientWithDatedEvent(
  client: DbClient,
  venueId: string,
  input: ClientInput,
  event: DatedEventWrite,
  leadId?: string | null,
  historicalImport = false,
): Promise<{ clientId: string; eventId: string }> {
  const { data, error } = await client.rpc("create_client_and_event_with_availability", {
    payload: clientAtomicPayload(input, leadId, historicalImport),
    p_event: {
      name: event.name,
      eventType: event.eventType ?? "",
      eventDate: event.eventDate,
      eventEndDate: event.eventEndDate ?? "",
      startTime: event.startTime ?? "",
      endTime: event.endTime ?? "",
      setupTime: event.setupTime ?? "",
      teardownTime: event.teardownTime ?? "",
      guestCount: event.guestCount ?? "",
      spaceId: event.spaceId ?? "",
      status: event.status === "complete" ? "complete" : "",
    },
    p_venue_id_override: venueId,
  });
  if (error) {
    const fail = occupancyFailureFromUnknown(error);
    if (fail) throw new OccupancyWriteError(fail.code, fail.message);
    const blocked = calendarBlockFailureFromUnknown(error);
    if (blocked) throw new CalendarBlockWriteError(blocked.message);
    throw error;
  }
  const row = data as { ok?: boolean; client_id?: string; event_id?: string } | null;
  if (!row || row.ok !== true || !row.client_id || !row.event_id) {
    throw new Error("create_client_and_event_with_availability returned an unexpected payload.");
  }
  return { clientId: row.client_id, eventId: row.event_id };
}

/** Import rollback: delete a client only when no Event was established. */
export async function abandonUnbookedImportedClient(
  client: DbClient,
  venueId: string,
  clientId: string,
): Promise<void> {
  const { count } = await client.from("events")
    .select("id", { count: "exact", head: true })
    .eq("venue_id", venueId)
    .eq("client_id", clientId);
  if ((count ?? 0) > 0) return;
  await client.from("clients").delete().eq("id", clientId).eq("venue_id", venueId);
}

export async function updateClientInfo(client: DbClient, venueId: string, clientId: string, input: ClientInput): Promise<void> {
  const row = toClientRow(venueId, input);

  const { data: existing } = await client.from("clients")
    .select("relationship_id")
    .eq("id", clientId)
    .eq("venue_id", venueId)
    .maybeSingle<{ relationship_id: string | null }>();

  // Commitment Alignment Sprint (docs/commitment-lifecycle-architecture.md
  // §9, Booking Financial item C) — once an Event exists, it becomes the
  // sole canonical writer for guest_count/event_type/event_date. The edit
  // form already makes these read-only in that case; this is
  // defense-in-depth against a stale form bypassing that.
  const { data: linkedEvent } = await client.from("events").select("id")
    .eq("client_id", clientId).eq("venue_id", venueId)
    .limit(1)
    .maybeSingle<{ id: string }>();
  if (linkedEvent) {
    delete row.event_type;
    delete row.event_date;
    delete row.guest_count;
  }

  // Same relationship row. Do not insert a second one, and do not write
  // inquiry or source — those stay on the historical lead.
  if (existing?.relationship_id) {
    const { error: relError } = await client.from("venue_customer_relationships")
      .update(relationshipContactPatch(input))
      .eq("id", existing.relationship_id)
      .eq("venue_id", venueId);
    if (relError) throw relError;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("clients") as any).update(row).eq("id", clientId).eq("venue_id", venueId);
  if (error) throw error;
}

export async function updateClientStatus(client: DbClient, venueId: string, clientId: string, status: ClientStatus): Promise<void> {
  const { error } = await client.from("clients").update({ status }).eq("id", clientId).eq("venue_id", venueId);
  if (error) throw error;
}

export async function insertClientNote(client: DbClient, venueId: string, clientId: string, body: string): Promise<ClientNote> {
  const { data, error } = await client.from("client_notes")
    .insert({ venue_id: venueId, client_id: clientId, body: body.trim() })
    .select().single<NoteRow>();
  if (error) throw error;
  return mapNote(data);
}

export async function updateClientNote(client: DbClient, venueId: string, noteId: string, body: string): Promise<void> {
  const { error } = await client.from("client_notes").update({ body: body.trim() }).eq("id", noteId).eq("venue_id", venueId);
  if (error) throw error;
}

export async function deleteClientNote(
  client: DbClient,
  venueId: string,
  noteId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data, error } = await client
    .from("client_notes")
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


export async function insertClientActivity(client: DbClient, venueId: string, clientId: string, type: string, title: string, description?: string): Promise<void> {
  const { error } = await client.from("client_activities")
    .insert({ venue_id: venueId, client_id: clientId, type, title, description: description ?? null });
  if (error) throw error;
}
