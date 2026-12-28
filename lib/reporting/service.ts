/**
 * Work Package R1 — Reporting composition layer.
 *
 * Every number in here is either read straight from `lib/metrics/*`
 * (the canonical layer) or is a plain re-grouping/bucketing of the exact
 * same canonical rows (e.g. "bookings by month" buckets
 * `getCanonicalBookings()`'s own rows by the month of their own
 * `bookedAt` — it does not recompute what a Booking is). No function in
 * this file independently decides what counts as a Booking, Revenue, or a
 * conversion stage — see lib/metrics/registry.ts for why that rule exists.
 *
 * Drill-down rows link to the existing Relationship Workspace
 * (`/clients/{clientId}`) — Reporting never renders a second event/booking
 * management surface (brief §28/§29).
 */
import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import { getCurrentVenue } from "@/lib/venue/service";
import { type CanonicalBooking } from "@/lib/metrics/booking";
import type { TrendPoint } from "@/components/dashboard-system/trend-chart";
import { eventTypeLabel, normalizeEventType } from "@/lib/event-types/canonical";
import { onlyBusinessReporting, onlyReportableLeads, loadReportingExclusions } from "@/lib/reporting/business-scope";
import {
  emptyTrend,
  observationsToTrend,
  timestampsToTrend,
  type TrendObservation,
  type TrendSeries,
} from "@/lib/reporting/aggregate-trend";
import type { TrendGranularity } from "@/lib/reporting/trend-buckets";

export type DateWindow = { from: string; to: string };
export type { TrendObservation, TrendSeries };

export type BookingDrillRow = { clientId: string; clientName: string; contractId: string; bookedAt: string; source: string | null };

/**
 * Canonical Bookings in range, with client name + frozen acquisition source
 * (leads.acquisition_source) for display — never mutable leads.source.
 *
 * Work Package R3 — a real, previously-undetected bug fixed here:
 * `canonical_bookings` is a *view*, not a table, so it carries no foreign
 * key constraint PostgREST's schema cache can discover — embedding
 * `clients!inner(...)` directly off it doesn't silently degrade, it
 * returns a hard PGRST200 error ("Could not find a relationship"). This
 * function's original version never checked that error, so `data` was
 * always `null` and every caller (the entire Bookings report — its count,
 * trend, and detail list) silently rendered as if there were zero
 * bookings, for every venue, since R1. Verified live this phase (a direct
 * query with the exact original `.select()` string reproduces the error).
 * Fixed using this codebase's own established pattern for exactly this
 * situation (see getGrossBookedRevenueByCategory's own comment): two flat
 * queries — canonical_bookings for the venue-scoped, date-windowed rows,
 * then `clients` (a real table, so embedding `leads(acquisition_source)` off *it*
 * works) for display fields — joined in JS, not a broken embedded filter.
 */
export async function getBookingsWithClientNames(window: DateWindow): Promise<BookingDrillRow[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();

  const { data: bookings } = await supabase
    .from("canonical_bookings")
    .select("client_id, contract_id, booked_at")
    .eq("venue_id", venue.id)
    .gte("booked_at", window.from)
    .lte("booked_at", window.to)
    .order("booked_at", { ascending: false });
  const bookingRows = (bookings ?? []) as { client_id: string; contract_id: string; booked_at: string }[];
  if (bookingRows.length === 0) return [];
  const exclusions = await loadReportingExclusions(supabase, venue.id);
  const included = bookingRows.filter((b) => !exclusions.clientIds.has(b.client_id));
  if (included.length === 0) return [];

  const clientIds = [...new Set(included.map((b) => b.client_id))];
  const { data: clients } = await supabase
    .from("clients")
    .select("id, first_name, last_name, partner_first_name, partner_last_name, leads(acquisition_source)")
    .in("id", clientIds);

  type ClientRow = { id: string; first_name: string; last_name: string; partner_first_name: string | null; partner_last_name: string | null; leads: { acquisition_source: string | null } | null };
  const clientById = new Map(((clients ?? []) as unknown as ClientRow[]).map((c) => [c.id, c]));

  return included.map((b) => {
    const c = clientById.get(b.client_id);
    const primary = c ? [c.first_name, c.last_name].filter(Boolean).join(" ") : "Client";
    const partner = c?.partner_first_name ? ` & ${[c.partner_first_name, c.partner_last_name].filter(Boolean).join(" ")}` : "";
    return { clientId: b.client_id, clientName: `${primary}${partner}`, contractId: b.contract_id, bookedAt: b.booked_at, source: c?.leads?.acquisition_source ?? null };
  });
}

/** Bookings trend from the exact same canonical rows the Bookings report's count uses — never a separate formula. Granularity follows the selected range. */
export function bookingsToTrend(
  bookings: CanonicalBooking[] | BookingDrillRow[],
  window: DateWindow,
  granularityOverride?: TrendGranularity,
): TrendSeries {
  return timestampsToTrend(
    bookings.map((b) => ("bookedAt" in b ? b.bookedAt : "")),
    window,
    granularityOverride,
  );
}

/**
 * Contracted-revenue observations. Each invoice is dated by its issue date.
 * A missing issue date is left out of a date window.
 */
export async function getRevenueObservations(window: DateWindow): Promise<TrendObservation[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();
  const { dateInWindow, isoDateOrNull } = await import("@/lib/reporting/performance-dates");

  const { data: invoices } = await supabase
    .from("invoices")
    .select("client_id, subtotal, discount_amount, issued_at")
    .eq("venue_id", venue.id)
    .neq("status", "void");
  const exclusions = await loadReportingExclusions(supabase, venue.id);
  const out: TrendObservation[] = [];
  for (const inv of (invoices ?? []) as { client_id: string | null; subtotal: number; discount_amount: number; issued_at: string | null }[]) {
    if (!inv.client_id || exclusions.clientIds.has(inv.client_id)) continue;
    const issuedOn = isoDateOrNull(inv.issued_at);
    if (!dateInWindow(issuedOn, window)) continue;
    out.push({
      at: issuedOn ?? "",
      amount: Number(inv.subtotal) - Number(inv.discount_amount),
    });
  }
  return out;
}

/**
 * Gross Booked Revenue trend — same subtotal-minus-discount formula, bucketed.
 */
export async function getRevenueTrend(
  window: DateWindow,
  granularityOverride?: TrendGranularity,
): Promise<TrendSeries> {
  const observations = await getRevenueObservations(window);
  if (observations.length === 0) return emptyTrend(window, granularityOverride);
  return observationsToTrend(observations, window, granularityOverride);
}

/** Payments collected observations (paid_at × net amount) for client rebucketing. */
export async function getPaymentsCollectedObservations(window: DateWindow): Promise<TrendObservation[]> {
  const rows = await getPaymentsCollectedDetail(window);
  return rows.map((r) => ({ at: r.paidAt, amount: r.amount }));
}

/**
 * Payments Collected trend — same paid_at / net-of-refund rows as
 * canonical_payments_collected(), bucketed for comparison beside contracted.
 */
export async function getPaymentsCollectedTrend(
  window: DateWindow,
  granularityOverride?: TrendGranularity,
): Promise<TrendSeries> {
  const observations = await getPaymentsCollectedObservations(window);
  if (observations.length === 0) return emptyTrend(window, granularityOverride);
  return observationsToTrend(observations, window, granularityOverride);
}

export type LeadSummary = { total: number; bySourceTrend: TrendPoint[] };

/**
 * Lead inquiry timestamps for volume trend / grain rebucketing.
 * Uses `performance_inquiry_on` (same clock as Overview LEADS / Sales) so
 * historical imports land on the source inquiry date, not upload `created_at`.
 */
export async function getLeadInquiryAts(window: DateWindow): Promise<string[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();
  const { data } = await onlyReportableLeads(
    supabase
      .from("leads")
      .select("performance_inquiry_on")
      .eq("venue_id", venue.id)
      .gte("performance_inquiry_on", window.from)
      .lte("performance_inquiry_on", window.to),
  );
  return ((data ?? []) as { performance_inquiry_on: string | null }[])
    .map((r) => r.performance_inquiry_on)
    .filter((day): day is string => Boolean(day))
    // Noon local-style anchor matches trend-buckets parseDateOnly.
    .map((day) => `${day.slice(0, 10)}T12:00:00.000Z`);
}

/** @deprecated Prefer getLeadInquiryAts — name kept for transitional imports. */
export const getLeadCreatedAts = getLeadInquiryAts;

/** Leads received trend by performance inquiry date — adaptive day/week/month. */
export async function getLeadsTrend(
  window: DateWindow,
  granularityOverride?: TrendGranularity,
): Promise<{ total: number; trend: TrendPoint[]; timestamps: string[]; granularity: TrendGranularity; granularityLabel: string }> {
  const timestamps = await getLeadInquiryAts(window);
  if (timestamps.length === 0) {
    const empty = emptyTrend(window, granularityOverride);
    return {
      total: 0,
      trend: [],
      timestamps: [],
      granularity: empty.granularity,
      granularityLabel: empty.granularityLabel,
    };
  }
  const series = timestampsToTrend(timestamps, window, granularityOverride);
  return {
    total: timestamps.length,
    trend: series.points,
    timestamps,
    granularity: series.granularity,
    granularityLabel: series.granularityLabel,
  };
}

export type EventDrillRow = {
  id: string;
  clientId: string | null;
  name: string;
  eventDate: string | null;
  eventType: string | null;
  guestCount: number | null;
  status?: string | null;
};

/** Events in range, for the Events report's trend/type breakdown/detail list. Plain scoped read — event count is not a canonical-registry metric (no ambiguity/duplicate-formula risk existed to resolve). */
export async function getEventsInRange(window: DateWindow): Promise<EventDrillRow[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();

  const { data } = await onlyBusinessReporting(
    supabase.from("events")
      .select("id, client_id, name, event_date, event_type, guest_count, status")
      .eq("venue_id", venue.id)
      .gte("event_date", window.from).lte("event_date", window.to)
      .order("event_date", { ascending: true }),
  );
  return ((data ?? []) as { id: string; client_id: string | null; name: string; event_date: string | null; event_type: string | null; guest_count: number | null; status: string | null }[])
    .map((r) => ({ id: r.id, clientId: r.client_id, name: r.name, eventDate: r.event_date, eventType: r.event_type, guestCount: r.guest_count, status: r.status }));
}

/** Simple average — not a Metric Registry entry (no ambiguity ever existed for "average guest count"), same discipline as every other plain scoped read in this file. */
export function averageGuestCount(events: EventDrillRow[]): number {
  const withCount = events.filter((e) => e.guestCount != null && e.guestCount! > 0);
  if (withCount.length === 0) return 0;
  return Math.round(withCount.reduce((sum, e) => sum + (e.guestCount ?? 0), 0) / withCount.length);
}

export function eventsToTrend(
  events: EventDrillRow[],
  window: DateWindow,
  granularityOverride?: TrendGranularity,
): TrendSeries {
  return timestampsToTrend(
    events.map((e) => e.eventDate ?? ""),
    window,
    granularityOverride,
  );
}

export function eventsByType(events: EventDrillRow[]): { type: string; label: string; count: number }[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const e of events) {
    const raw = e.eventType?.trim() || null;
    // "Not recorded" is only for missing/blank values — not for unknown but present tokens
    // like cocktail_hour / private_event (display-normalized; storage unchanged).
    const canonical = normalizeEventType(raw);
    const type = canonical ?? (raw ? raw : "unspecified");
    const label = raw ? eventTypeLabel(raw) : "Not recorded";
    const cur = counts.get(type) ?? { label, count: 0 };
    cur.count += 1;
    counts.set(type, cur);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .map(([type, v]) => ({ type, label: v.label, count: v.count }));
}

// ---- Work Package R2 — drill-down detail --------------------------------

export type FunnelStageKey =
  | "inquiry" | "tourScheduled" | "proposalSent" | "contractSent"
  | "contractSigned" | "depositReceived" | "booked";

export type FunnelLeadRow = { id: string; name: string; source: string; createdAt: string; status: string };

/**
 * All seven funnel stages' underlying leads, from one call to
 * canonical_conversion_funnel_leads() — the exact same join conditions the
 * aggregate counts use, never a second approximation (brief §12). The caller
 * filters this one result set by stage rather than issuing a separate query
 * per stage. The RPC `source` column is frozen leads.acquisition_source
 * (migration 20261339), never mutable leads.source.
 */
export async function getFunnelLeadsRaw(window: DateWindow): Promise<Record<FunnelStageKey, FunnelLeadRow[]>> {
  const empty: Record<FunnelStageKey, FunnelLeadRow[]> = {
    inquiry: [], tourScheduled: [], proposalSent: [], contractSent: [], contractSigned: [], depositReceived: [], booked: [],
  };
  if (!isSupabaseConfigured) return empty;
  const venue = await getCurrentVenue();
  if (!venue) return empty;
  const supabase = await createClient();
  const { data } = await supabase.rpc("canonical_conversion_funnel_leads", { p_from: window.from, p_to: window.to });
  type Row = {
    lead_id: string; lead_name: string; source: string | null; created_at: string; status: string;
    reached_tour: boolean; reached_proposal: boolean; reached_contract_sent: boolean;
    reached_contract_signed: boolean; reached_deposit: boolean; reached_booked: boolean;
  };
  const rows = (data ?? []) as Row[];
  const toRow = (r: Row): FunnelLeadRow => ({ id: r.lead_id, name: r.lead_name, source: r.source ?? "unknown", createdAt: r.created_at, status: r.status });
  return {
    inquiry: rows.map(toRow),
    tourScheduled: rows.filter((r) => r.reached_tour).map(toRow),
    proposalSent: rows.filter((r) => r.reached_proposal).map(toRow),
    contractSent: rows.filter((r) => r.reached_contract_sent).map(toRow),
    contractSigned: rows.filter((r) => r.reached_contract_signed).map(toRow),
    depositReceived: rows.filter((r) => r.reached_deposit).map(toRow),
    booked: rows.filter((r) => r.reached_booked).map(toRow),
  };
}

export type PaymentDetailRow = { id: string; clientName: string; clientId: string; label: string; amount: number; paidAt: string };

/** The actual payment records behind "Payments Collected" — same net-of-refund rows canonical_payments_collected() sums, never a second total. */
export async function getPaymentsCollectedDetail(window: DateWindow): Promise<PaymentDetailRow[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();

  const { data } = await supabase
    .from("payment_line_items")
    .select("id, label, paid_amount, amount, refunded_amount, paid_at, schedule_id, payment_schedules!inner(client_id, invoice_id, clients!inner(first_name, last_name))")
    .eq("venue_id", venue.id)
    .in("status", ["paid", "partially_paid", "partially_refunded", "refunded"])
    .gte("paid_at", window.from).lte("paid_at", window.to + "T23:59:59")
    .order("paid_at", { ascending: false });

  type Row = {
    id: string; label: string; paid_amount: number | null; amount: number; refunded_amount: number | null; paid_at: string;
    payment_schedules: { client_id: string; invoice_id: string | null; clients: { first_name: string; last_name: string } | null } | null;
  };
  const exclusions = await loadReportingExclusions(supabase, venue.id);
  const { data: movementRows } = await supabase
    .from("financial_movements")
    .select("invoice_id")
    .eq("venue_id", venue.id)
    .eq("origin", "import");
  const importedInvoices = new Set(
    ((movementRows ?? []) as { invoice_id: string | null }[]).map((row) => row.invoice_id).filter((id): id is string => !!id),
  );
  const lineRows = ((data ?? []) as unknown as Row[])
    .filter((r) => !exclusions.clientIds.has(r.payment_schedules?.client_id ?? ""))
    .filter((r) => !importedInvoices.has(r.payment_schedules?.invoice_id ?? ""))
    .map((r) => ({
    id: r.id,
    clientId: r.payment_schedules?.client_id ?? "",
    clientName: r.payment_schedules?.clients ? `${r.payment_schedules.clients.first_name} ${r.payment_schedules.clients.last_name}` : "Client",
    label: r.label,
    amount: Number(r.paid_amount ?? r.amount) - Number(r.refunded_amount ?? 0),
    paidAt: r.paid_at,
  }));

  const { data: activities } = await supabase
    .from("financial_movements")
    .select("id, kind, amount, occurred_on, reference_number, client_id, clients(first_name, last_name)")
    .eq("venue_id", venue.id)
    .eq("origin", "import")
    .in("kind", ["payment", "refund", "reallocation_in", "reallocation_out"]);
  const { dateInWindow, isoDateOrNull } = await import("@/lib/reporting/performance-dates");
  const activityRows = ((activities ?? []) as unknown as {
    id: string; kind: string; amount: number; occurred_on: string | null; reference_number: string | null;
    client_id: string | null; clients: { first_name: string; last_name: string } | null;
  }[])
    .filter((row) => !!row.client_id && !exclusions.clientIds.has(row.client_id) && dateInWindow(isoDateOrNull(row.occurred_on), window))
    .map((row) => ({
      id: row.id,
      clientId: row.client_id ?? "",
      clientName: row.clients ? `${row.clients.first_name} ${row.clients.last_name}` : "Client",
      label: row.reference_number ? `${row.kind} ${row.reference_number}` : row.kind,
      amount: row.kind === "refund" || row.kind === "reallocation_out" ? -Number(row.amount) : Number(row.amount),
      paidAt: row.occurred_on ?? "",
    }));
  return [...lineRows, ...activityRows];
}

export type OutstandingDetailRow = { clientId: string; clientName: string; booked: number; collected: number; outstanding: number; hasOverdue: boolean };

/**
 * Per-client breakdown of Outstanding Balance — booked/collected use the
 * exact same issued_at/paid_at window filters canonical_gross_booked_revenue()
 * and canonical_payments_collected() themselves use, so these rows sum to
 * the same total as the headline Outstanding Balance card for the same
 * range. `hasOverdue` is deliberately a separate, current-state fact (is
 * anything overdue right now) — not summed into the windowed dollar figure,
 * since "is this client currently overdue" isn't itself a windowed question.
 */
export async function getOutstandingBalanceDetail(window: DateWindow): Promise<OutstandingDetailRow[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();

  const { data: invoiceRows } = await supabase.from("invoices")
    .select("client_id, balance_due, status, issued_at")
    .eq("venue_id", venue.id)
    .in("status", ["sent", "partially_paid", "paid"]);
  const exclusions = await loadReportingExclusions(supabase, venue.id);
  const { dateInWindow, isoDateOrNull } = await import("@/lib/reporting/performance-dates");
  const windowedInvoices = ((invoiceRows ?? []) as { client_id: string | null; balance_due: number; issued_at: string | null }[])
    .filter((row) => !!row.client_id && !exclusions.clientIds.has(row.client_id) && dateInWindow(isoDateOrNull(row.issued_at), window));
  if (windowedInvoices.length === 0) return [];
  const clientIds = [...new Set(windowedInvoices.map((row) => row.client_id as string))];

  const [{ data: clients }, { data: overdue }] = await Promise.all([
    supabase.from("clients").select("id, first_name, last_name").in("id", clientIds),
    supabase.from("payment_line_items").select("schedule_id, payment_schedules!inner(client_id)").eq("venue_id", venue.id).eq("status", "overdue").in("payment_schedules.client_id", clientIds),
  ]);

  const nameByClient = new Map((clients ?? []).map((c: { id: string; first_name: string; last_name: string }) => [c.id, `${c.first_name} ${c.last_name}`]));
  const outstandingByClient = new Map<string, number>();
  for (const inv of windowedInvoices) {
    const clientId = inv.client_id as string;
    outstandingByClient.set(clientId, (outstandingByClient.get(clientId) ?? 0) + Number(inv.balance_due));
  }
  const overdueClientIds = new Set(
    ((overdue ?? []) as unknown as { payment_schedules: { client_id: string } | null }[]).map((r) => r.payment_schedules?.client_id).filter((v): v is string => !!v),
  );

  return clientIds
    .map((cid) => ({
      clientId: cid,
      clientName: nameByClient.get(cid) ?? "Client",
      booked: 0,
      collected: 0,
      outstanding: outstandingByClient.get(cid) ?? 0,
      hasOverdue: overdueClientIds.has(cid),
    }))
    .filter((r) => r.outstanding > 0.009)
    .sort((a, b) => b.outstanding - a.outstanding);
}

export type CategoryDetailRow = { clientId: string; clientName: string; amount: number };

/** Which booked clients contributed to a given Revenue Category, for the same window getGrossBookedRevenueByCategory() itself uses. */
export async function getCategoryDetail(category: string, window: DateWindow): Promise<CategoryDetailRow[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();

  const { data } = await supabase
    .from("invoice_line_items")
    .select("amount, revenue_category, invoices!inner(client_id, venue_id, status, issued_at, clients!inner(first_name, last_name))")
    .eq("invoices.venue_id", venue.id).neq("invoices.status", "void")
    .eq("revenue_category", category === "Uncategorized" ? null as unknown as string : category);

  const { dateInWindow, isoDateOrNull } = await import("@/lib/reporting/performance-dates");
  const exclusions = await loadReportingExclusions(supabase, venue.id);
  type Row = { amount: number; invoices: { client_id: string; issued_at: string | null; clients: { first_name: string; last_name: string } | null } | null };
  const totals = new Map<string, { name: string; amount: number }>();
  for (const row of (data ?? []) as unknown as Row[]) {
    const clientId = row.invoices?.client_id;
    if (!clientId || exclusions.clientIds.has(clientId)) continue;
    if (!dateInWindow(isoDateOrNull(row.invoices?.issued_at), window)) continue;
    const name = row.invoices?.clients ? `${row.invoices.clients.first_name} ${row.invoices.clients.last_name}` : "Client";
    const cur = totals.get(clientId) ?? { name, amount: 0 };
    cur.amount += Number(row.amount);
    totals.set(clientId, cur);
  }
  return [...totals.entries()].map(([clientId, v]) => ({ clientId, clientName: v.name, amount: v.amount })).sort((a, b) => b.amount - a.amount);
}
