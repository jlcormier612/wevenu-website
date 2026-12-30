import { createClient } from "@/integrations/supabase/server";
import { computeInvoiceTotals, deriveRevenueCategory, generateInvoiceNumber } from "@/lib/invoices/constants";
import {
  exclusiveTaxAmountFromRollup,
  percentDiscountAmountFromRollup,
  type TaxRollupLine,
} from "@/lib/invoices/exclusive-tax";
import { computeInvoiceBalanceDue } from "@/lib/payments/invoice-balance";
import type {
  AddLineItemResult,
  Invoice,
  InvoiceActivity,
  InvoiceBrandingSnapshot,
  InvoiceInput,
  InvoiceLineItem,
  InvoiceLineItemInput,
  InvoiceStatus,
  InvoiceWithLineItems,
} from "@/lib/invoices/types";

export type { TaxRollupLine };

type DbClient = Awaited<ReturnType<typeof createClient>>;

type InvoiceRow = {
  id: string; venue_id: string; client_id: string | null; event_id: string | null;
  invoice_number: string; display_name: string | null; status: InvoiceStatus;
  subtotal: number; discount_amount: number; tax_amount: number; total: number; balance_due: number;
  notes: string | null; due_date: string | null; issued_at: string | null;
  event_order_id: string | null; event_order_dismissed_fingerprint: string | null;
  amends_invoice_id: string | null; event_order_revision_at_freeze: number | null;
  quickbooks_sync_status: "not_synced" | "pending" | "synced" | "failed";
  branding_snapshot: InvoiceBrandingSnapshot | null;
  created_at: string; updated_at: string;
  clients?: {
    first_name: string;
    last_name: string;
    partner_first_name: string | null;
    partner_last_name: string | null;
    event_date?: string | null;
  } | null;
  events?: { name: string; event_date: string; booked_at: string | null } | null;
};
type LineItemRow = {
  id: string; invoice_id: string; venue_id: string; package_id: string | null;
  type: InvoiceLineItem["type"]; description: string; quantity: number;
  unit_price: number; amount: number; sort_order: number; created_at: string;
  event_order_line_id: string | null; revenue_category: string | null;
  discount_type?: "fixed" | "percent" | null;
  discount_value?: number | string | null;
  tax_rate_mode?: "percent" | "fixed" | null;
  tax_rate_value?: number | string | null;
};
type ActivityRow = { id: string; venue_id: string; invoice_id: string; type: string; title: string; description: string | null; created_at: string; };

function mapInvoice(r: InvoiceRow, amendedBy?: { id: string; invoiceNumber: string } | null): Invoice {
  const primary = r.clients ? [r.clients.first_name, r.clients.last_name].filter(Boolean).join(" ") : "";
  const partner = r.clients ? [r.clients.partner_first_name, r.clients.partner_last_name].filter(Boolean).join(" ") : "";
  const cn = primary && partner ? `${primary} & ${partner}` : (primary || partner || null);
  return {
    id: r.id, venueId: r.venue_id, clientId: r.client_id, eventId: r.event_id,
    invoiceNumber: r.invoice_number, displayName: r.display_name ?? null, status: r.status,
    subtotal: Number(r.subtotal), discountAmount: Number(r.discount_amount), taxAmount: Number(r.tax_amount), total: Number(r.total), balanceDue: Number(r.balance_due),
    notes: r.notes, dueDate: r.due_date, issuedAt: r.issued_at,
    eventOrderId: r.event_order_id, eventOrderDismissedFingerprint: r.event_order_dismissed_fingerprint,
    amendsInvoiceId: r.amends_invoice_id, eventOrderRevisionAtFreeze: r.event_order_revision_at_freeze,
    amendedByInvoiceId: amendedBy?.id ?? null, amendedByInvoiceNumber: amendedBy?.invoiceNumber ?? null,
    quickbooksSyncStatus: r.quickbooks_sync_status,
    brandingSnapshot: r.branding_snapshot ?? null,
    createdAt: r.created_at, updatedAt: r.updated_at, clientName: cn,
    eventDate: r.events?.event_date ?? r.clients?.event_date ?? null,
    bookedAt: r.events?.booked_at ?? null,
    eventName: r.events?.name ?? null,
  };
}
const mapItem = (r: LineItemRow): InvoiceLineItem => ({
  id: r.id, invoiceId: r.invoice_id, venueId: r.venue_id, packageId: r.package_id,
  type: r.type, description: r.description, quantity: Number(r.quantity),
  unitPrice: Number(r.unit_price), amount: Number(r.amount), sortOrder: r.sort_order,
  createdAt: r.created_at, eventOrderLineId: r.event_order_line_id,
  revenueCategory: r.revenue_category,
  discountType: r.discount_type ?? null,
  discountValue: r.discount_value != null ? Number(r.discount_value) : null,
  taxRateMode: r.tax_rate_mode ?? null,
  taxRateValue: r.tax_rate_value != null ? Number(r.tax_rate_value) : null,
});
const mapActivity = (r: ActivityRow): InvoiceActivity => ({ id: r.id, venueId: r.venue_id, invoiceId: r.invoice_id, type: r.type, title: r.title, description: r.description, createdAt: r.created_at });

// ---- Invoices ---------------------------------------------------------------

export async function getInvoices(client: DbClient, venueId: string, filters?: { q?: string; status?: string }): Promise<Invoice[]> {
  let q = client.from("invoices")
    .select("*, clients(first_name, last_name, partner_first_name, partner_last_name, event_date), events(name, event_date, booked_at)")
    .eq("venue_id", venueId);
  if (filters?.status) q = q.eq("status", filters.status);
  if (filters?.q) q = q.ilike("invoice_number", `%${filters.q}%`);
  const { data, error } = await q.order("created_at", { ascending: false });
  if (error) throw error;
  return (data as unknown as InvoiceRow[]).map((r) => mapInvoice(r));
}

/**
 * Dashboard Focus Event-Readiness briefing only.
 * Selects fields used by computePaymentsReadiness + paymentsAttentionHref.
 * Omits joins, branding, notes, and unused money rollups. Do not use for
 * invoice list UI or mutation flows.
 */
export async function getInvoicesForDashboardBriefing(
  client: DbClient,
  venueId: string,
): Promise<Invoice[]> {
  const { data, error } = await client.from("invoices")
    .select("id, venue_id, client_id, event_id, invoice_number, status, balance_due, due_date, issued_at, created_at, updated_at")
    .eq("venue_id", venueId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return ((data ?? []) as unknown as InvoiceRow[]).map((r) =>
    mapInvoice({
      ...r,
      display_name: null,
      subtotal: 0,
      discount_amount: 0,
      tax_amount: 0,
      total: 0,
      notes: null,
      event_order_id: null,
      event_order_dismissed_fingerprint: null,
      amends_invoice_id: null,
      event_order_revision_at_freeze: null,
      quickbooks_sync_status: "not_synced",
      branding_snapshot: null,
      clients: null,
      events: null,
    }),
  );
}

export async function getInvoice(client: DbClient, venueId: string, id: string): Promise<InvoiceWithLineItems | null> {
  const [invRes, itemsRes, amendedByRes, activitiesRes] = await Promise.all([
    client.from("invoices").select("*, clients(first_name, last_name, partner_first_name, partner_last_name, event_date), events(name, event_date, booked_at)").eq("id", id).eq("venue_id", venueId).maybeSingle<InvoiceRow>(),
    client.from("invoice_line_items").select("*").eq("invoice_id", id).order("sort_order").order("created_at"),
    // Prefer a live amendment; voided "Invoice new charges" drafts must not
    // permanently block another incremental invoice on this parent.
    client.from("invoices").select("id, invoice_number, status").eq("amends_invoice_id", id).eq("venue_id", venueId).neq("status", "void").order("created_at", { ascending: false }).limit(1).maybeSingle<{ id: string; invoice_number: string; status: string }>(),
    // D8 — invoice_activities has been written to (insertActivity, below)
    // since this table existed but never read anywhere; Invoice Detail was
    // the one Business Asset page of five missing its ActivityTimeline.
    client.from("invoice_activities").select("*").eq("invoice_id", id).order("created_at", { ascending: false }),
  ]);
  if (invRes.error) throw invRes.error;
  if (itemsRes.error) throw itemsRes.error;
  if (activitiesRes.error) throw activitiesRes.error;
  if (!invRes.data) return null;
  const amendedBy = amendedByRes.data ? { id: amendedByRes.data.id, invoiceNumber: amendedByRes.data.invoice_number } : null;
  return {
    ...mapInvoice(invRes.data, amendedBy),
    lineItems: (itemsRes.data as LineItemRow[]).map(mapItem),
    activities: (activitiesRes.data as ActivityRow[]).map(mapActivity),
  };
}

export async function getInvoicesForEventOrder(client: DbClient, venueId: string, eventOrderId: string): Promise<Invoice[]> {
  const { data, error } = await client.from("invoices")
    .select("*, clients(first_name, last_name, partner_first_name, partner_last_name, event_date), events(name, event_date, booked_at)")
    .eq("venue_id", venueId)
    .eq("event_order_id", eventOrderId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data as unknown as InvoiceRow[]).map((r) => mapInvoice(r));
}

export type InvoiceLineMarker = {
  invoiceId: string;
  type: string;
  eventOrderLineId: string | null;
};

export async function listInvoiceLineMarkers(
  client: DbClient,
  venueId: string,
  invoiceIds: string[],
): Promise<InvoiceLineMarker[]> {
  if (invoiceIds.length === 0) return [];
  const { data, error } = await client.from("invoice_line_items")
    .select("invoice_id, type, event_order_line_id")
    .eq("venue_id", venueId)
    .in("invoice_id", invoiceIds);
  if (error) throw error;
  return ((data ?? []) as { invoice_id: string; type: string; event_order_line_id: string | null }[]).map((row) => ({
    invoiceId: row.invoice_id,
    type: row.type,
    eventOrderLineId: row.event_order_line_id,
  }));
}

export async function getInvoicesForClient(client: DbClient, venueId: string, clientId: string): Promise<Invoice[]> {
  const { data, error } = await client.from("invoices")
    .select("*, clients(first_name, last_name, partner_first_name, partner_last_name, event_date), events(name, event_date, booked_at)")
    .eq("venue_id", venueId).eq("client_id", clientId).order("created_at", { ascending: false });
  if (error) throw error;
  return (data as unknown as InvoiceRow[]).map((r) => mapInvoice(r));
}

/**
 * Client Workspace list path.
 * Scope: client_id = clientId OR event_id = eventId (venue RLS still applies).
 * Matches prior app-side filter: inv.eventId === eventId || inv.clientId === id.
 */
export async function getInvoicesForClientOrEvent(
  client: DbClient,
  venueId: string,
  scope: { clientId: string; eventId: string },
): Promise<Invoice[]> {
  const { data, error } = await client.from("invoices")
    .select("*, clients(first_name, last_name, partner_first_name, partner_last_name, event_date), events(name, event_date, booked_at)")
    .eq("venue_id", venueId)
    .or(`client_id.eq.${scope.clientId},event_id.eq.${scope.eventId}`)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data as unknown as InvoiceRow[]).map((r) => mapInvoice(r));
}

export async function insertInvoice(client: DbClient, venueId: string, input: InvoiceInput): Promise<string> {
  // Generate invoice number after getting the ID
  const { data, error } = await client.from("invoices")
    .insert({
      venue_id: venueId, client_id: input.clientId || null, event_id: input.eventId || null,
      invoice_number: "PENDING",
      display_name: (input.displayName?.trim() && input.displayName.trim() !== "Invoice"
        ? input.displayName.trim()
        : "Booking Invoice"),
      notes: input.notes.trim() || null, due_date: input.dueDate || null,
      event_order_id: input.eventOrderId ?? null, amends_invoice_id: input.amendsInvoiceId ?? null,
    })
    .select("id").single<{ id: string }>();
  if (error) throw error;
  const invoiceNumber = generateInvoiceNumber(data.id);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (client.from("invoices") as any).update({ invoice_number: invoiceNumber }).eq("id", data.id);
  return data.id;
}

/** Presentation-only — never touches invoice_number or payment references. */
export async function updateInvoiceDisplayName(
  client: DbClient,
  venueId: string,
  invoiceId: string,
  displayName: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const name = displayName.trim();
  if (!name) return { ok: false, message: "Invoice name is required." };
  if (name.length > 120) return { ok: false, message: "Invoice name must be 120 characters or fewer." };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("invoices") as any)
    .update({ display_name: name })
    .eq("id", invoiceId)
    .eq("venue_id", venueId);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

/**
 * Booking Financial Architecture Phase 3c — "Create Amended Invoice" carries
 * forward whatever ad hoc lines (tax, fees, one-offs) the original had, as
 * fresh rows on the new invoice. Event-Order-sourced content is never
 * copied here — the new invoice is Event-Order-linked and will live-project
 * its own current lines exactly like any other Draft (Phase 3a); copying
 * frozen EO lines forward would just create a second, competing snapshot.
 */
export async function copyAdHocLineItems(client: DbClient, venueId: string, newInvoiceId: string, lines: InvoiceLineItem[]): Promise<void> {
  const adHoc = lines.filter((l) => !l.eventOrderLineId);
  if (adHoc.length === 0) return;
  const { error } = await client.from("invoice_line_items").insert(
    adHoc.map((l, i) => ({
      invoice_id: newInvoiceId, venue_id: venueId, package_id: l.packageId, type: l.type,
      description: l.description, quantity: l.quantity, unit_price: l.unitPrice, amount: l.amount, sort_order: i,
    })),
  );
  if (error) throw error;
  await recomputeInvoiceTotals(client, venueId, newInvoiceId);
}

/**
 * Booking Financial Architecture Phase 3a: link an already-existing Draft
 * invoice to an Event Order so it becomes a live projection of it. Guarded
 * to `draft` only — a sent or paid invoice is already a frozen record and
 * can't retroactively become a projection of anything.
 */
export async function linkEventOrder(client: DbClient, venueId: string, invoiceId: string, eventOrderId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data: existing } = await client.from("invoices").select("status").eq("id", invoiceId).eq("venue_id", venueId).maybeSingle<{ status: string }>();
  if (!existing) return { ok: false, message: "Invoice not found." };
  if (existing.status !== "draft") return { ok: false, message: "Only a draft invoice can be linked to an Event Order." };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("invoices") as any).update({ event_order_id: eventOrderId }).eq("id", invoiceId).eq("venue_id", venueId);
  if (error) throw error;
  return { ok: true };
}

/**
 * Booking Financial Architecture Phase 3b — the freeze itself. Copies
 * Event Order's current lines into real, permanent invoice_line_items rows
 * for the first time, tagged with event_order_line_id for provenance and
 * for the drift diff to match against later. One batch insert, one totals
 * recompute — not one round trip per line.
 */
export async function insertFrozenLinesFromEventOrder(
  client: DbClient, venueId: string, invoiceId: string,
  lines: { eventOrderLineId: string; packageId: string | null; type: InvoiceLineItem["type"]; description: string; quantity: number; unitPrice: number; amount: number; sortOrder: number }[],
): Promise<void> {
  if (lines.length === 0) return;

  // Authoritative de-dupe: never attach an EO line that is already frozen on
  // any non-void invoice (including a concurrent send that won the race).
  const candidateIds = [...new Set(lines.map((l) => l.eventOrderLineId))];
  const { data: existingRows, error: existingErr } = await client
    .from("invoice_line_items")
    .select("event_order_line_id, invoice_id")
    .eq("venue_id", venueId)
    .in("event_order_line_id", candidateIds)
    .not("event_order_line_id", "is", null);
  if (existingErr) throw existingErr;
  const existing = (existingRows ?? []) as { event_order_line_id: string; invoice_id: string }[];
  const invoiceIds = [...new Set(existing.map((r) => r.invoice_id))];
  let nonVoidInvoiceIds = new Set<string>();
  if (invoiceIds.length > 0) {
    const { data: invRows, error: invErr } = await client
      .from("invoices")
      .select("id, status")
      .eq("venue_id", venueId)
      .in("id", invoiceIds);
    if (invErr) throw invErr;
    nonVoidInvoiceIds = new Set(
      ((invRows ?? []) as { id: string; status: string }[])
        .filter((inv) => inv.status !== "void")
        .map((inv) => inv.id),
    );
  }
  const alreadyFrozen = new Set(
    existing
      .filter((r) => nonVoidInvoiceIds.has(r.invoice_id))
      .map((r) => r.event_order_line_id),
  );
  const toInsert = lines.filter((l) => !alreadyFrozen.has(l.eventOrderLineId));
  if (toInsert.length === 0) {
    await recomputeInvoiceTotals(client, venueId, invoiceId);
    return;
  }

  // D5B — same write-path fix as addLineItem above. Batch-fetch every
  // distinct package's category once rather than per line.
  const packageIds = [...new Set(toInsert.map((l) => l.packageId).filter((id): id is string => !!id))];
  const categoryByPackageId = new Map<string, string | null>();
  if (packageIds.length > 0) {
    const { data: pkgs } = await client.from("packages").select("id, category").in("id", packageIds);
    for (const p of (pkgs ?? []) as { id: string; category: string | null }[]) categoryByPackageId.set(p.id, p.category);
  }

  const { error } = await client.from("invoice_line_items").insert(
    toInsert.map((l) => ({
      invoice_id: invoiceId, venue_id: venueId, event_order_line_id: l.eventOrderLineId,
      package_id: l.packageId, type: l.type, description: l.description,
      quantity: l.quantity, unit_price: l.unitPrice, amount: l.amount, sort_order: l.sortOrder,
      revenue_category: deriveRevenueCategory(l.type, l.packageId ? categoryByPackageId.get(l.packageId) : null),
    })),
  );
  if (error) throw error;
  await recomputeInvoiceTotals(client, venueId, invoiceId);
}

/** Booking Financial Architecture Phase 3b — records which Event Order line-state was last reviewed and dismissed ("Dismiss for now"). */
export async function setDismissedFingerprint(client: DbClient, venueId: string, invoiceId: string, fingerprint: string): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("invoices") as any).update({ event_order_dismissed_fingerprint: fingerprint }).eq("id", invoiceId).eq("venue_id", venueId);
  if (error) throw error;
}

export async function insertActivity(client: DbClient, venueId: string, invoiceId: string, type: string, title: string, description?: string): Promise<void> {
  await client.from("invoice_activities").insert({ venue_id: venueId, invoice_id: invoiceId, type, title, description: description ?? null });
}

/**
 * Optional live Event Order charge projections for draft EO-linked invoices.
 * Stored invoice_line_items alone omit those charges until freeze-on-send, which
 * previously produced $0 percent tax / percent discount on EO drafts.
 */
export type AddLineItemOptions = {
  additionalRollupLines?: TaxRollupLine[];
};

export async function addLineItem(
  client: DbClient,
  venueId: string,
  invoiceId: string,
  input: InvoiceLineItemInput,
  opts?: AddLineItemOptions,
): Promise<InvoiceLineItem> {
  const isDiscount = input.type === "discount";
  const qty = parseFloat(input.quantity) || 1;
  let price = parseFloat(input.unitPrice.replace(/[$,]/g, "")) || 0;
  let taxRateMode: "percent" | "fixed" | null = null;
  let taxRateValue: number | null = null;

  const { data: storedLines } = await client.from("invoice_line_items")
    .select("type, amount").eq("invoice_id", invoiceId);
  const rollup: TaxRollupLine[] = [
    ...(opts?.additionalRollupLines ?? []),
    ...((storedLines ?? []) as TaxRollupLine[]),
  ];

  // Percentage discounts: freeze dollar amount from current charge subtotal at add time.
  if (isDiscount && input.discountType === "percent" && input.discountValue) {
    price = percentDiscountAmountFromRollup(rollup, input.discountValue);
  }

  // Tax with percent: exclusive tax on (charges − discounts). Persist applied rate.
  if (input.type === "tax" && input.taxRatePercent) {
    const computed = exclusiveTaxAmountFromRollup(rollup, input.taxRatePercent);
    price = computed.taxAmount;
    taxRateMode = "percent";
    taxRateValue = computed.taxRatePercent;
  } else if (input.type === "tax" && price > 0) {
    taxRateMode = "fixed";
    taxRateValue = price;
  }

  const amount = parseFloat((qty * price).toFixed(2));
  // Get current sort order max
  const { data: existing } = await client.from("invoice_line_items").select("sort_order").eq("invoice_id", invoiceId).order("sort_order", { ascending: false }).limit(1);
  const sortOrder = ((existing?.[0] as { sort_order: number } | undefined)?.sort_order ?? -1) + 1;

  // D5B — a real write-path gap, found live: revenue_category was only ever
  // set by a one-time backfill (20261221000000), never by the actual write
  // path. See deriveRevenueCategory's own doc comment.
  let packageCategory: string | null = null;
  if (input.type === "package" && input.packageId) {
    const { data: pkg } = await client.from("packages").select("category").eq("id", input.packageId).maybeSingle<{ category: string | null }>();
    packageCategory = pkg?.category ?? null;
  }
  const revenueCategory = deriveRevenueCategory(input.type, packageCategory);

  const { data, error } = await client.from("invoice_line_items")
    .insert({
      invoice_id: invoiceId,
      venue_id: venueId,
      package_id: input.packageId || null,
      type: input.type,
      description: input.description.trim(),
      quantity: qty,
      unit_price: price,
      amount,
      sort_order: sortOrder,
      discount_type: input.discountType ?? null,
      discount_value: input.discountValue ? parseFloat(input.discountValue) : null,
      tax_rate_mode: taxRateMode,
      tax_rate_value: taxRateValue,
      revenue_category: revenueCategory,
    })
    .select().single<LineItemRow>();
  if (error) throw error;
  await refreshPercentTaxLines(client, venueId, invoiceId, opts?.additionalRollupLines);
  await recomputeInvoiceTotals(client, venueId, invoiceId);
  // Re-read so callers see refreshed percent-tax amounts when this insert
  // was a tax line (or when refresh adjusted siblings only — same row).
  const { data: fresh } = await client.from("invoice_line_items")
    .select("*").eq("id", data.id).maybeSingle<LineItemRow>();
  return mapItem(fresh ?? data);
}

/**
 * Keep draft percent-tax lines aligned with the current charge/discount base.
 * Does not invent tax lines. Idempotent: no write when amounts already match.
 */
export async function refreshPercentTaxLines(
  client: DbClient,
  venueId: string,
  invoiceId: string,
  additionalRollupLines?: TaxRollupLine[],
): Promise<number> {
  const { data: rows } = await client.from("invoice_line_items")
    .select("id, type, amount, quantity, unit_price, tax_rate_mode, tax_rate_value")
    .eq("invoice_id", invoiceId)
    .eq("venue_id", venueId);
  const all = (rows ?? []) as Array<{
    id: string;
    type: InvoiceLineItem["type"];
    amount: number;
    quantity: number;
    unit_price: number;
    tax_rate_mode: "percent" | "fixed" | null;
    tax_rate_value: number | string | null;
  }>;
  const taxRows = all.filter((r) => r.type === "tax" && r.tax_rate_mode === "percent" && r.tax_rate_value != null);
  if (taxRows.length === 0) return 0;

  const baseRollup: TaxRollupLine[] = [
    ...(additionalRollupLines ?? []),
    ...all.filter((r) => r.type !== "tax").map((r) => ({ type: r.type, amount: Number(r.amount) })),
  ];

  let updated = 0;
  for (const tax of taxRows) {
    const computed = exclusiveTaxAmountFromRollup(baseRollup, tax.tax_rate_value);
    const qty = Number(tax.quantity) || 1;
    const nextUnit = computed.taxAmount;
    const nextAmount = parseFloat((qty * nextUnit).toFixed(2));
    if (Number(tax.unit_price) === nextUnit && Number(tax.amount) === nextAmount) continue;
    const { error } = await client.from("invoice_line_items")
      .update({ unit_price: nextUnit, amount: nextAmount })
      .eq("id", tax.id)
      .eq("venue_id", venueId);
    if (error) throw error;
    updated += 1;
  }
  return updated;
}

/**
 * Release Readiness Reconciliation remediation: `invoice_line_items_delete_gate`
 * (`20261002000000_tr_g6_core_object_delete_role_gate.sql`) restricts DELETE
 * to Owner/Manager at the RLS layer, but the app layer (`assertInvoiceEditable`
 * in `lib/invoices/service.ts`) never checked role, only that the invoice is
 * still a draft — a Coordinator/Staff attempt was silently no-op-ing while
 * the caller went on to log a "line item removed" activity entry and enqueue
 * a QuickBooks sync as if it had. `.select("id")` surfaces which row
 * actually matched, same fix shape already shipped for contracts/payments.
 */
export async function removeLineItem(client: DbClient, venueId: string, invoiceId: string, itemId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data, error } = await client.from("invoice_line_items").delete().eq("id", itemId).eq("venue_id", venueId).select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    return { ok: false, message: "Only an Owner or Manager can remove an invoice line item." };
  }
  return { ok: true };
}

/** Update a stored invoice line, then refresh percent tax and totals. */
export async function updateLineItem(
  client: DbClient,
  venueId: string,
  invoiceId: string,
  itemId: string,
  input: { description: string; quantity: number; unitPrice: number },
): Promise<InvoiceLineItem | null> {
  const { data: existing } = await client.from("invoice_line_items")
    .select("id, type, tax_rate_mode, tax_rate_value, discount_type, discount_value")
    .eq("id", itemId)
    .eq("invoice_id", invoiceId)
    .eq("venue_id", venueId)
    .maybeSingle<{
      id: string;
      type: InvoiceLineItem["type"];
      tax_rate_mode: "percent" | "fixed" | null;
      tax_rate_value: number | string | null;
      discount_type: "fixed" | "percent" | null;
      discount_value: number | string | null;
    }>();
  if (!existing) return null;

  const quantity = input.quantity > 0 ? input.quantity : 1;
  let unitPrice = input.unitPrice;
  if (existing.type === "tax" && existing.tax_rate_mode === "percent" && existing.tax_rate_value != null) {
    const { data: storedLines } = await client.from("invoice_line_items")
      .select("id, type, amount").eq("invoice_id", invoiceId);
    const rollup = ((storedLines ?? []) as Array<{ id: string; type: InvoiceLineItem["type"]; amount: number }>)
      .filter((line) => line.id !== itemId)
      .map((line) => ({ type: line.type, amount: Number(line.amount) }));
    unitPrice = exclusiveTaxAmountFromRollup(rollup, existing.tax_rate_value).taxAmount;
  }
  const amount = parseFloat((quantity * unitPrice).toFixed(2));
  const { error } = await client.from("invoice_line_items")
    .update({
      description: input.description.trim(),
      quantity,
      unit_price: unitPrice,
      amount,
    })
    .eq("id", itemId)
    .eq("venue_id", venueId);
  if (error) throw error;
  await refreshPercentTaxLines(client, venueId, invoiceId);
  await recomputeInvoiceTotals(client, venueId, invoiceId);
  const { data: fresh } = await client.from("invoice_line_items")
    .select("*").eq("id", itemId).maybeSingle<LineItemRow>();
  return fresh ? mapItem(fresh) : null;
}

/** After remove: refresh percent tax (caller supplies EO projections when draft-linked). */
export async function afterLineItemMutation(
  client: DbClient,
  venueId: string,
  invoiceId: string,
  additionalRollupLines?: TaxRollupLine[],
): Promise<void> {
  await refreshPercentTaxLines(client, venueId, invoiceId, additionalRollupLines);
  await recomputeInvoiceTotals(client, venueId, invoiceId);
}

export async function updateInvoiceStatus(
  client: DbClient, venueId: string, invoiceId: string, status: InvoiceStatus,
  extra?: { eventOrderRevisionAtFreeze?: number; brandingSnapshot?: InvoiceBrandingSnapshot },
): Promise<void> {
  // Void restores EO-line eligibility: clear provenance so a unique
  // event_order_line_id constraint (and re-freeze) can attach the line again.
  // Amounts/descriptions on the voided rows stay for audit; only the link clears.
  if (status === "void") {
    const { error: clearErr } = await client
      .from("invoice_line_items")
      .update({ event_order_line_id: null })
      .eq("invoice_id", invoiceId)
      .eq("venue_id", venueId)
      .not("event_order_line_id", "is", null);
    if (clearErr) throw clearErr;
  }
  const patch: Record<string, unknown> = { status };
  if (status === "sent") {
    patch.issued_at = new Date().toISOString();
    // Commitment Alignment Sprint (docs/commitment-lifecycle-architecture.md
    // §9, Documents item) — Private until intentionally shared. Sending is
    // the one existing action that means "the couple should see this now";
    // this is the only place that ever sets is_couple_visible to true.
    patch.is_couple_visible = true;
    if (extra?.eventOrderRevisionAtFreeze != null) patch.event_order_revision_at_freeze = extra.eventOrderRevisionAtFreeze;
    // Presentation-only snapshot at draft→sent. Never overwrite an existing
    // snapshot (paid/void transitions must not re-capture branding).
    if (extra?.brandingSnapshot) {
      const { data: current } = await client.from("invoices")
        .select("branding_snapshot, status")
        .eq("id", invoiceId).eq("venue_id", venueId)
        .maybeSingle<{ branding_snapshot: InvoiceBrandingSnapshot | null; status: InvoiceStatus }>();
      if (current?.status === "draft" && !current.branding_snapshot) {
        patch.branding_snapshot = extra.brandingSnapshot;
      }
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("invoices") as any).update(patch).eq("id", invoiceId).eq("venue_id", venueId);
  if (error) throw error;
}

/**
 * A voided invoice is off the books. Collected and refunded history stays.
 * Unpaid remaining lines are cancelled and the stored balance is zero so
 * later screens and stored records agree that nothing is still owed.
 */
export async function settleVoidedInvoice(
  client: DbClient,
  venueId: string,
  invoiceId: string,
): Promise<void> {
  const { data: schedules } = await client.from("payment_schedules")
    .select("id").eq("invoice_id", invoiceId).eq("venue_id", venueId);
  const scheduleIds = (schedules ?? []).map((row: { id: string }) => row.id);
  if (scheduleIds.length > 0) {
    const { error: lineError } = await client.from("payment_line_items")
      .update({ status: "cancelled", updated_at: new Date().toISOString() })
      .eq("venue_id", venueId)
      .in("schedule_id", scheduleIds)
      .in("status", ["pending", "overdue"]);
    if (lineError) throw lineError;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("invoices") as any)
    .update({ balance_due: 0 })
    .eq("id", invoiceId)
    .eq("venue_id", venueId);
  if (error) throw error;
}

/**
 * Booking Financial Architecture Phase 3c — "Update Draft Invoice." Deletes
 * the frozen Event-Order-sourced lines (they'll be replaced by Phase 3a's
 * live projection the instant this invoice is draft again) and clears the
 * freeze-time markers, leaving every ad hoc line untouched. The caller is
 * responsible for confirming nothing has been paid first — this function
 * doesn't re-check, since guarding an irreversible action belongs at the
 * point the decision is made, not buried in a repository write.
 */
export async function revertToDraft(client: DbClient, venueId: string, invoiceId: string): Promise<void> {
  const { error: deleteError } = await client.from("invoice_line_items")
    .delete().eq("invoice_id", invoiceId).eq("venue_id", venueId).not("event_order_line_id", "is", null);
  if (deleteError) throw deleteError;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("invoices") as any)
    // Private until intentionally shared, symmetrically: reverting to
    // Draft means the venue is about to live-edit it again, so the couple
    // shouldn't keep seeing a version that's now actively changing.
    // Re-sending is the same explicit action that shares it again.
    .update({ status: "draft", issued_at: null, event_order_dismissed_fingerprint: null, event_order_revision_at_freeze: null, is_couple_visible: false })
    .eq("id", invoiceId).eq("venue_id", venueId);
  if (error) throw error;
  await recomputeInvoiceTotals(client, venueId, invoiceId);
}

/**
 * TR-M2 (Trust Risk Register): this used to unconditionally set
 * `balance_due = total`, silently erasing any payments already collected
 * every time a line item was added or removed — a couple could pay a
 * deposit, and a completely routine invoice edit later would reset the
 * displayed balance back to the full amount. Now payment-aware: subtracts
 * net paid and cancelled payment-plan commitments, matching
 * `reconcileInvoiceBalance` (lib/payments/repository.ts).
 */
async function recomputeInvoiceTotals(client: DbClient, venueId: string, invoiceId: string): Promise<void> {
  const { data } = await client.from("invoice_line_items").select("type, amount").eq("invoice_id", invoiceId);
  const { subtotal, discountAmount, taxAmount, total } = computeInvoiceTotals(
    (data ?? []) as { type: InvoiceLineItem["type"]; amount: number }[]
  );

  const balanceDue = await getBalanceDueForInvoice(client, venueId, invoiceId, total);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (client.from("invoices") as any).update({ subtotal, discount_amount: discountAmount, tax_amount: taxAmount, total, balance_due: balanceDue }).eq("id", invoiceId).eq("venue_id", venueId);
}

/**
 * Same formula as reconcileInvoiceBalance: contracted total minus cancelled
 * unpaid schedule commitments minus net paid (refund-aware).
 */
async function getBalanceDueForInvoice(
  client: DbClient,
  venueId: string,
  invoiceId: string,
  invoiceTotal: number,
): Promise<number> {
  const { data: schedules } = await client.from("payment_schedules").select("id").eq("invoice_id", invoiceId).eq("venue_id", venueId);
  const scheduleIds = (schedules ?? []).map((s: { id: string }) => s.id);
  if (scheduleIds.length === 0) return Math.max(0, invoiceTotal);

  const { data: items } = await client.from("payment_line_items")
    .select("amount, paid_amount, refunded_amount, status")
    .in("schedule_id", scheduleIds);
  const lines = (items ?? []).map((item: {
    amount: number; paid_amount: number | null; refunded_amount: number | null; status: string;
  }) => ({
    amount: Number(item.amount),
    status: item.status,
    paidAmount: item.paid_amount != null ? Number(item.paid_amount) : null,
    refundedAmount: item.refunded_amount != null ? Number(item.refunded_amount) : null,
  }));
  return computeInvoiceBalanceDue(invoiceTotal, lines);
}
