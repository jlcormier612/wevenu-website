import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import {
  frozenEventOrderLineIds,
  isPackageBookingCommitmentLines,
} from "@/lib/invoices/booking-commitment";
import * as repo from "@/lib/invoices/repository";
import { computeInvoiceTotals, deriveRevenueCategory } from "@/lib/invoices/constants";
import type {
  AddLineItemResult,
  CreateInvoiceResult,
  EventOrderDrift,
  EventOrderLineChange,
  EventOrderLineSnapshot,
  EventOrderPriceChange,
  Invoice,
  InvoiceActionResult,
  InvoiceBrandingSnapshot,
  InvoiceInput,
  InvoiceLineItem,
  InvoiceLineItemInput,
  InvoiceLineItemType,
  InvoiceStatus,
  InvoiceWithLineItems,
} from "@/lib/invoices/types";
import {
  isBillableEventOrderLineForInvoice,
  unbilledBillableEventOrderLines,
} from "@/lib/client-choices/unbilled-delta";
import { getEventOrder } from "@/lib/event-orders/service";
import { eventOrderLinesFingerprint } from "@/lib/event-orders/constants";
import type { EventOrderLine } from "@/lib/event-orders/types";
import { getCurrentVenue, getCurrentUserRole } from "@/lib/venue/service";
import type { Venue } from "@/lib/venue/types";
import { enqueueQuickBooksSync } from "@/lib/quickbooks/queue";

function captureInvoiceBrandingSnapshot(venue: Venue): InvoiceBrandingSnapshot {
  return {
    name: venue.name,
    businessName: venue.businessName,
    logoUrl: venue.logoUrl,
    primaryColor: venue.primaryColor,
    secondaryColor: venue.secondaryColor,
    accentColor: venue.accentColor,
    neutralColor: venue.neutralColor,
    email: venue.email,
    phone: venue.phone,
    website: venue.website,
    addressLine1: venue.addressLine1,
    addressLine2: venue.addressLine2,
    city: venue.city,
    stateRegion: venue.stateRegion,
    postalCode: venue.postalCode,
    country: venue.country,
  };
}

/**
 * Booking Financial Architecture Phase 3a — a Draft Invoice linked to an
 * Event Order is a live projection of it, not a synchronized copy
 * (docs/booking-financial-architecture-phase3-trust-design.md). This maps
 * Event Order's provenance vocabulary onto Invoice's own line-item type
 * vocabulary; nothing here writes to invoice_line_items — these lines
 * simply don't exist as stored rows until Phase 3b's freeze-on-send.
 */
const PROVENANCE_TO_INVOICE_TYPE: Record<string, InvoiceLineItemType> = {
  package: "package", inventory: "inventory", custom: "item", offering: "item",
};

function eoUnitPriceForInvoice(unitPrice: number | null): number {
  return unitPrice ?? 0;
}

/** Lines that may project onto / freeze into an EO-linked invoice (billable only). */
function billableEventOrderLinesForInvoice(eventOrderLines: EventOrderLine[]): EventOrderLine[] {
  return eventOrderLines.filter(isBillableEventOrderLineForInvoice);
}

/** Non-void EO-linked invoices' frozen event_order_line_id set for an Event Order. */
async function loadFrozenEventOrderLineIds(
  c: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  eventOrderId: string,
): Promise<Set<string>> {
  const invoices = await repo.getInvoicesForEventOrder(c, venueId, eventOrderId);
  const nonVoidIds = invoices.filter((inv) => inv.status !== "void").map((inv) => inv.id);
  if (nonVoidIds.length === 0) return new Set();
  const markers = await repo.listInvoiceLineMarkers(c, venueId, nonVoidIds);
  return new Set(frozenEventOrderLineIds(markers, nonVoidIds));
}

/**
 * Incremental EO invoice projection / freeze set:
 * billable ∧ not already frozen on any non-void invoice.
 */
function incrementalEventOrderLinesForInvoice(
  eventOrderLines: EventOrderLine[],
  frozenIds: Iterable<string>,
): EventOrderLine[] {
  return unbilledBillableEventOrderLines(eventOrderLines, frozenIds);
}

function projectEventOrderLines(
  eventOrderLines: EventOrderLine[],
  frozenIds: Iterable<string> = [],
): InvoiceLineItem[] {
  return incrementalEventOrderLinesForInvoice(eventOrderLines, frozenIds).map((l) => {
    const type = PROVENANCE_TO_INVOICE_TYPE[l.provenance] ?? "item";
    return {
      id: l.id, invoiceId: "", venueId: l.venueId, packageId: l.packageId,
      type,
      description: l.description, quantity: l.quantity,
      unitPrice: eoUnitPriceForInvoice(l.unitPrice), amount: l.amount,
      sortOrder: l.sortOrder, createdAt: l.createdAt, eventOrderLineId: l.id,
      // Live projection, not a stored row — no package-category lookup here
      // (same D5B fix as the stored write paths, minus the extra fetch this
      // read-only preview doesn't warrant); refined at actual freeze time.
      revenueCategory: deriveRevenueCategory(type),
      discountType: null,
      discountValue: null,
      taxRateMode: null,
      taxRateValue: null,
    };
  });
}

async function withVenue<T>(fn: (c: Awaited<ReturnType<typeof createClient>>, venueId: string) => Promise<T>): Promise<T | InvoiceActionResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Session expired." };
  return fn(supabase, venue.id);
}

export async function getInvoices(filters?: { q?: string; status?: string }): Promise<Invoice[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getInvoices(await createClient(), venue.id, filters);
}

/**
 * Client Workspace invoices: client OR event scope.
 * Venue authorization remains via getCurrentVenue + RLS.
 */
/**
 * Draft EO-linked invoices store only ad hoc rows (often tax-only). List
 * endpoints must surface the same projected payable getInvoice returns, or
 * the workspace shows a misleading tax-only total next to a finalized EO.
 */
async function projectDraftEventOrderInvoiceTotals(invoices: Invoice[]): Promise<Invoice[]> {
  const draftEo = invoices.filter((inv) => inv.status === "draft" && inv.eventOrderId);
  if (draftEo.length === 0) return invoices;
  const projectedById = new Map<string, Invoice>();
  await Promise.all(
    draftEo.map(async (inv) => {
      const full = await getInvoice(inv.id);
      if (!full) return;
      projectedById.set(inv.id, {
        ...inv,
        subtotal: full.subtotal,
        discountAmount: full.discountAmount,
        taxAmount: full.taxAmount,
        total: full.total,
        balanceDue: full.balanceDue,
      });
    }),
  );
  if (projectedById.size === 0) return invoices;
  return invoices.map((inv) => projectedById.get(inv.id) ?? inv);
}

export async function getInvoicesForClientOrEvent(
  clientId: string,
  eventId: string,
): Promise<Invoice[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const invoices = await repo.getInvoicesForClientOrEvent(await createClient(), venue.id, {
    clientId,
    eventId,
  });
  return projectDraftEventOrderInvoiceTotals(invoices);
}

export async function getInvoice(id: string): Promise<InvoiceWithLineItems | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  const c = await createClient();
  const invoice = await repo.getInvoice(c, venue.id, id);
  if (!invoice) return null;

  // Phase 3a: a draft Invoice linked to an Event Order is a live
  // projection — its Event-Order-sourced lines are computed here, never
  // stored, so there is nothing that can go stale while draft. Ad hoc
  // lines a coordinator added directly (tax, fees, one-offs) are real,
  // stored rows either way and are simply concatenated after the
  // projected ones.
  if (invoice.status === "draft" && invoice.eventOrderId) {
    const eventOrder = await getEventOrder(invoice.eventId ?? "");
    if (eventOrder) {
      const frozenIds = await loadFrozenEventOrderLineIds(c, venue.id, invoice.eventOrderId);
      const projectedLines = projectEventOrderLines(eventOrder.lines, frozenIds);
      const additionalRollupLines = projectedLines.map((l) => ({ type: l.type, amount: l.amount }));
      // Keep persisted percent-tax amounts aligned with the live EO base so
      // UI, stored tax rows, and totals agree after EO charge edits.
      const refreshed = await repo.refreshPercentTaxLines(c, venue.id, id, additionalRollupLines);
      let storedLines = invoice.lineItems;
      if (refreshed > 0) {
        await repo.afterLineItemMutation(c, venue.id, id, additionalRollupLines);
        const reloaded = await repo.getInvoice(c, venue.id, id);
        storedLines = reloaded?.lineItems ?? invoice.lineItems;
      }
      const lineItems = [...projectedLines, ...storedLines];
      const { subtotal, discountAmount, taxAmount, total } = computeInvoiceTotals(lineItems);
      // Whatever's already been paid against this invoice (rare but
      // possible while still draft — Phase 1's retainer flow doesn't
      // require "sent" first) is derived from the stored figures, which
      // already account for it correctly; only the total itself grows to
      // include the live Event Order projection.
      const alreadyPaid = invoice.total - invoice.balanceDue;
      return { ...invoice, lineItems, subtotal, discountAmount, taxAmount, total, balanceDue: Math.max(0, total - alreadyPaid) };
    }
  }
  return invoice;
}

export async function getInvoicesForClient(clientId: string): Promise<Invoice[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getInvoicesForClient(await createClient(), venue.id, clientId);
}

export async function getInvoicesForEventOrder(eventOrderId: string): Promise<Invoice[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const invoices = await repo.getInvoicesForEventOrder(await createClient(), venue.id, eventOrderId);
  return projectDraftEventOrderInvoiceTotals(invoices);
}

export async function getInvoiceLineMarkers(invoiceIds: string[]): Promise<repo.InvoiceLineMarker[]> {
  if (!isSupabaseConfigured || invoiceIds.length === 0) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.listInvoiceLineMarkers(await createClient(), venue.id, invoiceIds);
}

export async function createInvoice(input: InvoiceInput): Promise<CreateInvoiceResult> {
  if (!input.clientId) return { ok: false, errors: { clientId: "Client is required." } };
  // Original EO invoice only — amending invoices skip this gate.
  if (input.eventOrderId && !input.amendsInvoiceId) {
    const { gateOriginalEoInvoiceWhenShareStale } = await import(
      "@/lib/event-orders/share-consistency-service"
    );
    const blocked = await gateOriginalEoInvoiceWhenShareStale(input.eventOrderId, {
      isAmendingInvoice: false,
    });
    if (blocked) return { ok: false, message: blocked.message };
  }
  const result = await withVenue(async (c, venueId) => {
    const invoiceId = await repo.insertInvoice(c, venueId, input);
    await repo.insertActivity(c, venueId, invoiceId, "created", "Invoice created");
    return { ok: true, invoiceId } as CreateInvoiceResult;
  });
  return result as CreateInvoiceResult;
}

/** Presentation-only rename — never touches invoice_number or payment identity. */
export async function updateInvoiceDisplayName(
  invoiceId: string,
  displayName: string,
): Promise<InvoiceActionResult> {
  const result = await withVenue(async (c, venueId) => {
    const outcome = await repo.updateInvoiceDisplayName(c, venueId, invoiceId, displayName);
    if (!outcome.ok) return outcome;
    await repo.insertActivity(c, venueId, invoiceId, "updated", `Invoice name set to “${displayName.trim()}”`);
    return { ok: true } as InvoiceActionResult;
  });
  return result as InvoiceActionResult;
}

/**
 * addLineItem/removeLineItem have no status guard at all (confirmed at
 * the repository level — a coordinator can edit an already-'sent'
 * invoice's line items with nothing stopping them). The QuickBooks sync
 * hook fires from here whenever the invoice isn't a draft, so an invoice
 * edited after being sent doesn't silently drift from its QuickBooks
 * copy — the queue's payload_hash dedup makes this safe to call
 * unconditionally on every edit, not just the ones that actually change
 * something.
 */
async function enqueueInvoiceSyncIfNotDraft(c: Awaited<ReturnType<typeof createClient>>, venueId: string, invoiceId: string): Promise<void> {
  const { data } = await c.from("invoices").select("status, total, balance_due").eq("id", invoiceId).maybeSingle<{ status: string; total: number; balance_due: number }>();
  if (data && data.status !== "draft") {
    void enqueueQuickBooksSync(venueId, "invoice", invoiceId, { status: data.status, total: data.total, balanceDue: data.balance_due });
  }
}

/**
 * Work Package D5 — the gap named directly above this function's own prior
 * comment ("addLineItem/removeLineItem have no status guard at all") is now
 * closed here, at the one place every real caller of either function goes
 * through. A Draft invoice keeps its existing free-edit behavior; once it's
 * left Draft, the architecture's own stated intent (see revertInvoiceToDraft's
 * comment: "nothing here changes again without a human's explicit decision")
 * is now actually enforced, not just documented. Reverting to Draft remains
 * the one explicit path back to an editable state. This also protects D5's
 * own new Event Inventory → Event Order → Invoice pipeline for free: that
 * pipeline never calls addLineItem/removeLineItem at all (it only ever
 * freezes lines once, on first send, via insertFrozenLinesFromEventOrder),
 * so it was never going to hit this gap — but closing it here means no
 * *future* caller can either.
 */
export async function assertInvoiceEditable(c: Awaited<ReturnType<typeof createClient>>, venueId: string, invoiceId: string): Promise<InvoiceActionResult | null> {
  const { data } = await c.from("invoices").select("status").eq("id", invoiceId).eq("venue_id", venueId).maybeSingle<{ status: string }>();
  if (!data) return { ok: false, message: "Invoice not found." };
  if (data.status !== "draft") {
    return { ok: false, message: "This invoice is no longer a draft — revert it to draft before changing its line items." };
  }
  return null;
}

/** Live EO charge projections for draft Event-Order-linked invoices (not stored until freeze). */
async function additionalRollupLinesForInvoice(
  c: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  invoiceId: string,
): Promise<repo.TaxRollupLine[] | undefined> {
  const invoice = await repo.getInvoice(c, venueId, invoiceId);
  if (!invoice || invoice.status !== "draft" || !invoice.eventOrderId) return undefined;
  const eventOrder = await getEventOrder(invoice.eventId ?? "");
  if (!eventOrder) return undefined;
  const frozenIds = await loadFrozenEventOrderLineIds(c, venueId, invoice.eventOrderId);
  return projectEventOrderLines(eventOrder.lines, frozenIds).map((l) => ({
    type: l.type,
    amount: l.amount,
  }));
}

export async function addLineItem(invoiceId: string, input: InvoiceLineItemInput): Promise<AddLineItemResult> {
  if (!input.description.trim()) return { ok: false, errors: { description: "Description is required." } };
  if (input.type === "tax" && !String(input.taxRatePercent ?? "").trim() && !(parseFloat(input.unitPrice.replace(/[$,]/g, "")) > 0)) {
    return { ok: false, errors: { taxRatePercent: "Enter a tax rate percent." } };
  }
  const result = await withVenue(async (c, venueId) => {
    const guard = await assertInvoiceEditable(c, venueId, invoiceId);
    if (guard) return guard as AddLineItemResult;
    if (input.type === "tax" && input.taxRatePercent) {
      const existing = await repo.getInvoice(c, venueId, invoiceId);
      if (existing?.lineItems.some((l) => l.type === "tax" && l.taxRateMode === "percent")) {
        return {
          ok: false,
          message: "This invoice already has a percent tax line. Remove it before adding another.",
        } as AddLineItemResult;
      }
    }
    const additionalRollupLines = await additionalRollupLinesForInvoice(c, venueId, invoiceId);
    const item = await repo.addLineItem(c, venueId, invoiceId, input, { additionalRollupLines });
    await repo.insertActivity(c, venueId, invoiceId, "line_item_added", `Line item added: ${input.description.trim()}`);
    await enqueueInvoiceSyncIfNotDraft(c, venueId, invoiceId);
    const { syncPaymentPlanToInvoiceCommitment } = await import("@/lib/payments/service");
    await syncPaymentPlanToInvoiceCommitment(invoiceId);
    return { ok: true, item } as AddLineItemResult;
  });
  return result as AddLineItemResult;
}

/**
 * When the invoice is no longer overpaid, close any credit that settled the
 * previous overpayment. A later overpayment must be shown on its own.
 */
export async function settleClosedOverpaymentCycle(
  c: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  invoiceId: string,
): Promise<void> {
  const invoice = await repo.getInvoice(c, venueId, invoiceId);
  if (!invoice || invoice.status === "draft" || invoice.status === "void") return;
  const { data: schedules } = await c.from("payment_schedules").select("id").eq("invoice_id", invoiceId).eq("venue_id", venueId);
  const scheduleIds = (schedules ?? []).map((row: { id: string }) => row.id);
  let lines: Array<{ amount: number; status: string; paidAmount: number | null; refundedAmount: number | null }> = [];
  if (scheduleIds.length > 0) {
    const { data: items } = await c.from("payment_line_items")
      .select("amount, status, paid_amount, refunded_amount")
      .in("schedule_id", scheduleIds);
    lines = ((items ?? []) as Array<{ amount: number; status: string; paid_amount: number | null; refunded_amount: number | null }>).map((item) => ({
      amount: Number(item.amount),
      status: item.status,
      paidAmount: item.paid_amount != null ? Number(item.paid_amount) : null,
      refundedAmount: item.refunded_amount != null ? Number(item.refunded_amount) : null,
    }));
  }
  const { computeInvoiceOverpaid } = await import("@/lib/payments/invoice-balance");
  const { hasOpenOverpaymentCredit } = await import("@/lib/invoices/issued-revision");
  if (computeInvoiceOverpaid(invoice.total, lines) > 0.009) return;
  if (!hasOpenOverpaymentCredit(invoice.activities)) return;
  const latest = await repo.getInvoice(c, venueId, invoiceId);
  if (!latest || !hasOpenOverpaymentCredit(latest.activities)) return;
  await repo.insertActivity(
    c,
    venueId,
    invoiceId,
    "overpayment_cleared",
    "Overpayment no longer outstanding",
  );
}

async function finishIssuedInvoiceRevision(
  c: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  invoiceId: string,
  activityTitle: string,
): Promise<void> {
  const { alignIssuedInvoicePaymentPlan } = await import("@/lib/payments/service");
  await alignIssuedInvoicePaymentPlan(c, venueId, invoiceId);
  const { holdAutopayAfterInvoiceRevision } = await import("@/lib/payments/autopay-service");
  await holdAutopayAfterInvoiceRevision(venueId, invoiceId);
  const { expireOpenInvoiceCheckouts } = await import("@/lib/stripe/checkout");
  await expireOpenInvoiceCheckouts(venueId, invoiceId);
  await settleClosedOverpaymentCycle(c, venueId, invoiceId);
  await enqueueInvoiceSyncIfNotDraft(c, venueId, invoiceId);
  await repo.insertActivity(c, venueId, invoiceId, "invoice_revised", activityTitle);
}

async function assertIssuedInvoiceRevisable(
  c: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  invoiceId: string,
): Promise<InvoiceActionResult | null> {
  const invoice = await repo.getInvoice(c, venueId, invoiceId);
  if (!invoice) return { ok: false, message: "Invoice not found." };
  if (invoice.status === "draft") {
    return { ok: false, message: "Draft invoices are edited directly, not revised." };
  }
  if (invoice.status === "void") {
    return { ok: false, message: "A voided invoice cannot be revised." };
  }
  if (invoice.status !== "sent" && invoice.status !== "partially_paid" && invoice.status !== "paid") {
    return { ok: false, message: "Only a sent, partially paid, or paid invoice can be revised." };
  }
  const { data: schedules } = await c.from("payment_schedules").select("id").eq("invoice_id", invoiceId).eq("venue_id", venueId);
  const scheduleIds = (schedules ?? []).map((row: { id: string }) => row.id);
  if (scheduleIds.length > 0) {
    const { data: processing } = await c.from("payment_line_items")
      .select("id")
      .in("schedule_id", scheduleIds)
      .eq("status", "processing")
      .limit(1);
    if (processing && processing.length > 0) {
      return { ok: false, message: "Wait until the payment in progress finishes before revising this invoice." };
    }
  }
  return null;
}

/** Add a charge to an issued invoice. Does not email the client or change collected payments. */
export async function reviseIssuedInvoiceAddLine(
  invoiceId: string,
  input: InvoiceLineItemInput,
): Promise<AddLineItemResult> {
  if (!input.description.trim()) return { ok: false, errors: { description: "Description is required." } };
  const result = await withVenue(async (c, venueId) => {
    const guard = await assertIssuedInvoiceRevisable(c, venueId, invoiceId);
    if (guard) return guard as AddLineItemResult;
    await settleClosedOverpaymentCycle(c, venueId, invoiceId);
    if (input.type === "tax" && input.taxRatePercent) {
      const existing = await repo.getInvoice(c, venueId, invoiceId);
      if (existing?.lineItems.some((l) => l.type === "tax" && l.taxRateMode === "percent")) {
        return {
          ok: false,
          message: "This invoice already has a percent tax line. Remove it before adding another.",
        } as AddLineItemResult;
      }
    }
    const item = await repo.addLineItem(c, venueId, invoiceId, input);
    await finishIssuedInvoiceRevision(c, venueId, invoiceId, `Invoice revised: added ${input.description.trim()}`);
    return { ok: true, item } as AddLineItemResult;
  });
  return result as AddLineItemResult;
}

/** Remove a charge from an issued invoice. Does not email the client or change collected payments. */
export async function reviseIssuedInvoiceRemoveLine(
  invoiceId: string,
  itemId: string,
): Promise<InvoiceActionResult> {
  const result = await withVenue(async (c, venueId) => {
    const guard = await assertIssuedInvoiceRevisable(c, venueId, invoiceId);
    if (guard) return guard;
    await settleClosedOverpaymentCycle(c, venueId, invoiceId);
    const outcome = await repo.removeLineItem(c, venueId, invoiceId, itemId);
    if (!outcome.ok) return { ok: false, message: outcome.message } as InvoiceActionResult;
    await repo.afterLineItemMutation(c, venueId, invoiceId);
    await finishIssuedInvoiceRevision(c, venueId, invoiceId, "Invoice revised: line item removed");
    return { ok: true } as InvoiceActionResult;
  });
  return result as InvoiceActionResult;
}

/** Change a stored charge on an issued invoice. Does not email the client or change collected payments. */
export async function reviseIssuedInvoiceUpdateLine(
  invoiceId: string,
  itemId: string,
  input: { description: string; quantity: string; unitPrice: string },
): Promise<InvoiceActionResult> {
  const description = input.description.trim();
  const quantity = parseFloat(input.quantity);
  const unitPrice = parseFloat(input.unitPrice.replace(/[$,]/g, ""));
  if (!description) return { ok: false, message: "Description is required." };
  if (!Number.isFinite(quantity) || quantity <= 0) return { ok: false, message: "Quantity must be greater than zero." };
  if (!Number.isFinite(unitPrice)) return { ok: false, message: "Enter a valid unit price." };
  const result = await withVenue(async (c, venueId) => {
    const guard = await assertIssuedInvoiceRevisable(c, venueId, invoiceId);
    if (guard) return guard;
    await settleClosedOverpaymentCycle(c, venueId, invoiceId);
    const item = await repo.updateLineItem(c, venueId, invoiceId, itemId, { description, quantity, unitPrice });
    if (!item) return { ok: false, message: "Line item not found." } as InvoiceActionResult;
    await finishIssuedInvoiceRevision(c, venueId, invoiceId, `Invoice revised: ${description}`);
    return { ok: true } as InvoiceActionResult;
  });
  return result as InvoiceActionResult;
}

/**
 * Record that an overpayment is held as a credit. Does not refund money
 * and does not email the client.
 */
export async function creditIssuedInvoiceOverpayment(
  invoiceId: string,
  input: { amount: number; description: string },
): Promise<InvoiceActionResult> {
  const description = input.description.trim();
  const amount = Number(input.amount);
  if (!description) return { ok: false, message: "Credit description is required." };
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, message: "Credit amount must be greater than zero." };
  const result = await withVenue(async (c, venueId) => {
    const guard = await assertIssuedInvoiceRevisable(c, venueId, invoiceId);
    if (guard) return guard;
    const invoice = await repo.getInvoice(c, venueId, invoiceId);
    if (!invoice) return { ok: false, message: "Invoice not found." } as InvoiceActionResult;
    const { data: schedules } = await c.from("payment_schedules").select("id").eq("invoice_id", invoiceId).eq("venue_id", venueId);
    const scheduleIds = (schedules ?? []).map((row: { id: string }) => row.id);
    let lines: Array<{ amount: number; status: string; paidAmount: number | null; refundedAmount: number | null }> = [];
    if (scheduleIds.length > 0) {
      const { data: items } = await c.from("payment_line_items")
        .select("amount, status, paid_amount, refunded_amount")
        .in("schedule_id", scheduleIds);
      lines = ((items ?? []) as Array<{ amount: number; status: string; paid_amount: number | null; refunded_amount: number | null }>).map((item) => ({
        amount: Number(item.amount),
        status: item.status,
        paidAmount: item.paid_amount != null ? Number(item.paid_amount) : null,
        refundedAmount: item.refunded_amount != null ? Number(item.refunded_amount) : null,
      }));
    }
    const { computeInvoiceOverpaid } = await import("@/lib/payments/invoice-balance");
    const { unresolvedOverpaidFromActivities } = await import("@/lib/invoices/issued-revision");
    const unresolved = unresolvedOverpaidFromActivities(
      computeInvoiceOverpaid(invoice.total, lines),
      invoice.activities,
    );
    if (amount - unresolved > 0.009) {
      return { ok: false, message: "Credit cannot exceed the unresolved overpayment." } as InvoiceActionResult;
    }
    await repo.insertActivity(
      c,
      venueId,
      invoiceId,
      "overpayment_credited",
      `Overpayment credited: $${amount.toFixed(2)}`,
      description,
    );
    return { ok: true } as InvoiceActionResult;
  });
  return result as InvoiceActionResult;
}

export async function removeLineItem(invoiceId: string, itemId: string): Promise<InvoiceActionResult> {
  const result = await withVenue(async (c, venueId) => {
    const guard = await assertInvoiceEditable(c, venueId, invoiceId);
    if (guard) return guard;
    const outcome = await repo.removeLineItem(c, venueId, invoiceId, itemId);
    if (!outcome.ok) return { ok: false, message: outcome.message } as InvoiceActionResult;
    const additionalRollupLines = await additionalRollupLinesForInvoice(c, venueId, invoiceId);
    await repo.afterLineItemMutation(c, venueId, invoiceId, additionalRollupLines);
    await repo.insertActivity(c, venueId, invoiceId, "line_item_removed", "Line item removed");
    await enqueueInvoiceSyncIfNotDraft(c, venueId, invoiceId);
    const { syncPaymentPlanToInvoiceCommitment } = await import("@/lib/payments/service");
    await syncPaymentPlanToInvoiceCommitment(invoiceId);
    return { ok: true } as InvoiceActionResult;
  });
  return result as InvoiceActionResult;
}

/**
 * Post-payment credit — explicit human decision after money has moved.
 * Does not rewrite paid installments; adds a discount line, recomputes the
 * invoice commitment, and leaves payment-plan regeneration to the existing
 * Needs Review → Regenerate Schedule path. Distinct from draft line edits
 * (assertInvoiceEditable) and from Event Order "Create Amended Invoice".
 */
export async function applyPostPaymentCredit(
  invoiceId: string,
  input: { amount: number; description: string },
): Promise<InvoiceActionResult> {
  const description = input.description.trim();
  if (!description) return { ok: false, message: "Credit description is required." };
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, message: "Credit amount must be greater than zero." };
  }
  const result = await withVenue(async (c, venueId) => {
    const invoice = await repo.getInvoice(c, venueId, invoiceId);
    if (!invoice) return { ok: false, message: "Invoice not found." } as InvoiceActionResult;
    if (invoice.status !== "sent" && invoice.status !== "partially_paid" && invoice.status !== "paid") {
      return {
        ok: false,
        message: "Credits apply only after an invoice has been issued.",
      } as InvoiceActionResult;
    }
    if (amount > invoice.balanceDue + 0.009) {
      return {
        ok: false,
        message: "Credit cannot exceed the remaining balance.",
      } as InvoiceActionResult;
    }
    const { discountForTotalReduction } = await import("@/lib/invoices/exclusive-tax");
    const discount = discountForTotalReduction(invoice.lineItems, amount);
    await repo.addLineItem(c, venueId, invoiceId, {
      type: "discount",
      description,
      quantity: "1",
      unitPrice: String(discount),
      packageId: "",
      discountType: "fixed",
      discountValue: String(discount),
      taxRatePercent: "",
    });
    await repo.insertActivity(
      c,
      venueId,
      invoiceId,
      "credit_applied",
      `Post-payment credit applied: ${description} ($${amount.toFixed(2)})`,
    );
    await enqueueInvoiceSyncIfNotDraft(c, venueId, invoiceId);
    const { holdAutopayAfterInvoiceRevision } = await import("@/lib/payments/autopay-service");
    await holdAutopayAfterInvoiceRevision(venueId, invoiceId);
    const { expireOpenInvoiceCheckouts } = await import("@/lib/stripe/checkout");
    await expireOpenInvoiceCheckouts(venueId, invoiceId);
    // Do not auto-rewrite the payment plan — coordinator regenerates unpaid
    // installments explicitly so paid history stays untouched. Except when
    // nothing is owed: an installment left open would go overdue and chase the
    // client for money the credit just forgave.
    const credited = await repo.getInvoice(c, venueId, invoiceId);
    if (credited && credited.balanceDue <= 0.009) {
      const { alignIssuedInvoicePaymentPlan } = await import("@/lib/payments/service");
      await alignIssuedInvoicePaymentPlan(c, venueId, invoiceId);
    }
    return { ok: true } as InvoiceActionResult;
  });
  return result as InvoiceActionResult;
}

export async function updateInvoiceStatus(invoiceId: string, status: InvoiceStatus): Promise<InvoiceActionResult> {
  const result = await withVenue(async (c, venueId) => {
    // Work Package D8 — void is the one status transition here with real,
    // permanent consequence (an invoice off the books) and, unlike the
    // Payments side's own delete/refund actions, had no explicit role check
    // of its own — only the general, indirect RLS role exclusion on writes.
    // Same weight class as those, so it gets the same direct app-layer
    // check, matching lib/payments/service.ts's established pattern.
    if (status === "void") {
      const role = await getCurrentUserRole();
      if (role !== "owner" && role !== "manager") {
        return { ok: false, message: "Only an Owner or Manager can void an invoice." } as InvoiceActionResult;
      }
    }
    if (status === "sent") {
      const invoice = await repo.getInvoice(c, venueId, invoiceId);
      if (!invoice) return { ok: false, message: "Invoice not found." } as InvoiceActionResult;
      const venue = await getCurrentVenue();
      const brandingSnapshot = venue ? captureInvoiceBrandingSnapshot(venue) : undefined;
      if (invoice.status === "draft" && invoice.eventOrderId) {
        // Phase 3b: the commitment moment. Event Order's currently-live-
        // projected lines get copied into real, permanent invoice_line_items
        // rows for the first time — Copy at Commitment, recognized one
        // layer up from where Event Order already applies it to
        // Package/Inventory. From this instant on, nothing here changes
        // again without a human's explicit decision.
        // Original (non-amend) send: refuse when couple still sees a divergent share.
        if (!invoice.amendsInvoiceId) {
          const { gateOriginalEoInvoiceWhenShareStale } = await import(
            "@/lib/event-orders/share-consistency-service"
          );
          const blocked = await gateOriginalEoInvoiceWhenShareStale(invoice.eventOrderId, {
            isAmendingInvoice: false,
          });
          if (blocked) return { ok: false, message: blocked.message } as InvoiceActionResult;
        }
        const eventOrder = await getEventOrder(invoice.eventId ?? "");
        if (eventOrder) {
          // Incremental freeze: billable ∧ not already on any non-void invoice.
          // Recheck immediately before insert so retries / races cannot duplicate.
          const frozenIds = await loadFrozenEventOrderLineIds(c, venueId, invoice.eventOrderId);
          const freezeLines = incrementalEventOrderLinesForInvoice(eventOrder.lines, frozenIds);
          const frozenAgain = await loadFrozenEventOrderLineIds(c, venueId, invoice.eventOrderId);
          const safeFreezeLines = incrementalEventOrderLinesForInvoice(freezeLines, frozenAgain);
          await repo.insertFrozenLinesFromEventOrder(c, venueId, invoiceId, safeFreezeLines.map((l) => ({
            eventOrderLineId: l.id, packageId: l.packageId, type: PROVENANCE_TO_INVOICE_TYPE[l.provenance] ?? "item",
            description: l.description, quantity: l.quantity,
            unitPrice: eoUnitPriceForInvoice(l.unitPrice), amount: l.amount, sortOrder: l.sortOrder,
          })));
          // After EO charges are stored, recompute percent tax from those
          // rows alone (no live projection rollup) so the frozen payable
          // matches billable EO + adjustments before status flips to sent.
          await repo.afterLineItemMutation(c, venueId, invoiceId);
          // Booking Financial Architecture Phase 3c — a permanent trace of
          // which Event Order revision produced this invoice, independent
          // of whatever revision Event Order has moved to since.
          await repo.updateInvoiceStatus(c, venueId, invoiceId, status, {
            eventOrderRevisionAtFreeze: eventOrder.revision,
            brandingSnapshot,
          });
          await repo.insertActivity(c, venueId, invoiceId, "status_changed", `Status updated to ${status}`);
          // Sync only this invoice's existing plan (if any). Never creates a
          // plan and never retargets another invoice's schedule.
          const { syncPaymentPlanToInvoiceCommitment } = await import("@/lib/payments/service");
          await syncPaymentPlanToInvoiceCommitment(invoiceId);
          void enqueueQuickBooksSync(venueId, "invoice", invoiceId, { status });
          return { ok: true } as InvoiceActionResult;
        }
      }
      await repo.updateInvoiceStatus(c, venueId, invoiceId, status, { brandingSnapshot });
      await repo.insertActivity(c, venueId, invoiceId, "status_changed", `Status updated to ${status}`);
      void enqueueQuickBooksSync(venueId, "invoice", invoiceId, { status });
      return { ok: true } as InvoiceActionResult;
    }
    await repo.updateInvoiceStatus(c, venueId, invoiceId, status);
    await repo.insertActivity(c, venueId, invoiceId, "status_changed", `Status updated to ${status}`);
    if (status === "void") {
      const { expireOpenInvoiceCheckouts } = await import("@/lib/stripe/checkout");
      await expireOpenInvoiceCheckouts(venueId, invoiceId);
      void enqueueQuickBooksSync(venueId, "invoice", invoiceId, { status });
    }
    return { ok: true } as InvoiceActionResult;
  });
  return result as InvoiceActionResult;
}

/**
 * Booking Financial Architecture Phase 3c — "Update Draft Invoice." Only
 * safe once nothing has been collected against this invoice — retroactively
 * changing figures money has already moved against is exactly the failure
 * shape this whole trust migration exists to prevent, arriving from a new
 * direction. Structurally disabled here, not just discouraged: the guard
 * lives in the one function that can actually perform the reversal, not in
 * a UI affordance that could be bypassed.
 */
export async function revertInvoiceToDraft(invoiceId: string): Promise<InvoiceActionResult> {
  const result = await withVenue(async (c, venueId) => {
    const invoice = await repo.getInvoice(c, venueId, invoiceId);
    if (!invoice) return { ok: false, message: "Invoice not found." } as InvoiceActionResult;
    if (invoice.status !== "sent") return { ok: false, message: "Only a sent invoice can be reverted to draft." } as InvoiceActionResult;
    if (invoice.balanceDue < invoice.total) {
      return { ok: false, message: "A payment has already been recorded against this invoice — it can no longer be reverted. Create an amended invoice instead." } as InvoiceActionResult;
    }
    await repo.revertToDraft(c, venueId, invoiceId);
    await repo.insertActivity(c, venueId, invoiceId, "reverted_to_draft", "Reopened as Draft to reflect Event Order changes.");
    // Draft again projects live EO — keep any unpaid payment plan aligned to
    // the projected commitment before the coordinator re-sends.
    const { syncPaymentPlanToInvoiceCommitment } = await import("@/lib/payments/service");
    await syncPaymentPlanToInvoiceCommitment(invoiceId);
    return { ok: true } as InvoiceActionResult;
  });
  return result as InvoiceActionResult;
}

/**
 * Create a draft for invoicing *new* Event Order charges only.
 * Live projection excludes lines already frozen on any non-void invoice.
 * The original sent/paid invoice is never rewritten; its balance and plan stay put.
 * Does not create a payment plan. Does not copy the original’s ad-hoc lines —
 * the draft shows only incremental EO charges (plus any tax the venue adds).
 */
export async function createAmendedInvoice(originalInvoiceId: string): Promise<CreateInvoiceResult> {
  const result = await withVenue(async (c, venueId) => {
    let tip = await repo.getInvoice(c, venueId, originalInvoiceId);
    if (!tip) return { ok: false, message: "Invoice not found." } as CreateInvoiceResult;
    if (!tip.eventOrderId) return { ok: false, message: "Only an Event-Order-linked invoice can be amended." } as CreateInvoiceResult;

    // Walk to the tip of the amendment chain so a second wave of charges
    // amends the latest sent invoice, not a parent that already has a child.
    const seen = new Set<string>();
    while (tip.amendedByInvoiceId && !seen.has(tip.id)) {
      seen.add(tip.id);
      const child = await repo.getInvoice(c, venueId, tip.amendedByInvoiceId);
      if (!child || child.status === "void") {
        // Voided incremental draft — parent is free to invoice new charges again.
        tip = { ...tip, amendedByInvoiceId: null, amendedByInvoiceNumber: null };
        break;
      }
      if (child.status === "draft") {
        return { ok: true, invoiceId: child.id } as CreateInvoiceResult;
      }
      if (child.status === "sent" || child.status === "paid" || child.status === "partially_paid") {
        tip = child;
        continue;
      }
      break;
    }

    if (tip.status !== "sent" && tip.status !== "paid" && tip.status !== "partially_paid") {
      return { ok: false, message: "Only a sent or paid invoice can be amended." } as CreateInvoiceResult;
    }
    if (tip.amendedByInvoiceId) {
      return {
        ok: false,
        message: `An invoice for new charges (${tip.amendedByInvoiceNumber}) already exists for this one. Review or send that one first.`,
      } as CreateInvoiceResult;
    }
    if (!tip.eventOrderId) {
      return { ok: false, message: "Only an Event-Order-linked invoice can be amended." } as CreateInvoiceResult;
    }
    const newInvoiceId = await repo.insertInvoice(c, venueId, {
      clientId: tip.clientId ?? "", eventId: tip.eventId ?? "", notes: tip.notes ?? "",
      dueDate: tip.dueDate ?? "", eventOrderId: tip.eventOrderId, amendsInvoiceId: tip.id,
      displayName: tip.displayName?.trim() || undefined,
    });
    await repo.insertActivity(
      c,
      venueId,
      newInvoiceId,
      "created",
      `Invoice new charges after ${tip.invoiceNumber} — draft shows only previously unbilled Event Order lines.`,
    );
    await repo.insertActivity(
      c,
      venueId,
      tip.id,
      "amended",
      `A draft for new charges was created. This invoice’s lines, total, balance, and payment plan are unchanged.`,
    );
    return { ok: true, invoiceId: newInvoiceId } as CreateInvoiceResult;
  });
  return result as CreateInvoiceResult;
}

/** Booking Financial Architecture Phase 3a — link an already-existing Draft invoice to an Event Order. */
export async function linkInvoiceToEventOrder(invoiceId: string, eventOrderId: string): Promise<InvoiceActionResult> {
  const result = await withVenue(async (c, venueId) => {
    const invoice = await repo.getInvoice(c, venueId, invoiceId);
    if (!invoice) return { ok: false, message: "Invoice not found." } as InvoiceActionResult;
    if (isPackageBookingCommitmentLines(invoice.lineItems)) {
      return {
        ok: false,
        message: "A package booking invoice cannot be linked to an Event Order.",
      } as InvoiceActionResult;
    }
    const outcome = await repo.linkEventOrder(c, venueId, invoiceId, eventOrderId);
    if (!outcome.ok) return { ok: false, message: outcome.message } as InvoiceActionResult;
    await repo.insertActivity(c, venueId, invoiceId, "event_order_linked", "Linked to Event Order — now a live projection of it while in Draft.");
    return { ok: true } as InvoiceActionResult;
  });
  return result as InvoiceActionResult;
}

function buildDriftSummary(addedCount: number, removedCount: number, changedCount: number, priceChangedCount: number): string {
  const parts: string[] = [];
  if (addedCount > 0) parts.push(`${addedCount} item${addedCount === 1 ? "" : "s"} added`);
  if (removedCount > 0) parts.push(`${removedCount} item${removedCount === 1 ? "" : "s"} removed`);
  if (changedCount > 0) parts.push(`${changedCount} ${changedCount === 1 ? "line" : "lines"} changed`);
  if (priceChangedCount > 0) parts.push(`${priceChangedCount} price change${priceChangedCount === 1 ? "" : "s"}`);
  return parts.join(", ");
}

/**
 * Booking Financial Architecture Phase 3b — the observe step. Diffs a sent
 * Invoice's frozen, Event-Order-sourced lines directly against Event
 * Order's current lines (never a revision counter or timestamp proxy — the
 * real data is the source of truth for the real data). Returns null when
 * there is nothing new to show a coordinator: no drift at all, or drift
 * that was already reviewed and dismissed at this exact Event Order state
 * ("dismissal is scoped to what was reviewed, not permanent" — if Event
 * Order changes again, the fingerprint no longer matches and this starts
 * returning a result again).
 */
export async function getEventOrderDrift(invoiceId: string): Promise<EventOrderDrift | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  const supabase = await createClient();
  const invoice = await repo.getInvoice(supabase, venue.id, invoiceId);
  if (!invoice || invoice.status === "draft" || !invoice.eventOrderId) return null;

  const eventOrder = await getEventOrder(invoice.eventId ?? "");
  if (!eventOrder) return null;

  // Drift compares only billable EO lines — included/operational lines are
  // never frozen and must not surface as "added charges."
  const billableLines = billableEventOrderLinesForInvoice(eventOrder.lines);
  const currentFingerprint = eventOrderLinesFingerprint(billableLines);
  if (invoice.eventOrderDismissedFingerprint === currentFingerprint) return null;

  const frozenLines = invoice.lineItems.filter((l): l is InvoiceLineItem & { eventOrderLineId: string } => !!l.eventOrderLineId);
  const frozenByEoId = new Map(frozenLines.map((l) => [l.eventOrderLineId, l]));
  const currentEoIds = new Set(billableLines.map((l) => l.id));
  // Lines already frozen on another non-void invoice are not "new charges" here.
  const frozenElsewhere = await loadFrozenEventOrderLineIds(supabase, venue.id, invoice.eventOrderId);

  const added: EventOrderLineSnapshot[] = [];
  const changed: EventOrderLineChange[] = [];
  const priceChanged: EventOrderPriceChange[] = [];

  for (const line of billableLines) {
    const frozen = frozenByEoId.get(line.id);
    if (!frozen) {
      if (!frozenElsewhere.has(line.id)) {
        added.push({ description: line.description, quantity: line.quantity, unitPrice: eoUnitPriceForInvoice(line.unitPrice), amount: line.amount });
      }
      continue;
    }
    if (frozen.quantity !== line.quantity || frozen.description !== line.description) {
      changed.push({
        description: line.description,
        fromQuantity: frozen.quantity, toQuantity: line.quantity,
        fromDescription: frozen.description, toDescription: line.description,
      });
    }
    if (frozen.unitPrice !== eoUnitPriceForInvoice(line.unitPrice)) {
      priceChanged.push({ description: line.description, fromUnitPrice: frozen.unitPrice, toUnitPrice: eoUnitPriceForInvoice(line.unitPrice) });
    }
  }
  const removed: EventOrderLineSnapshot[] = frozenLines
    .filter((l) => !currentEoIds.has(l.eventOrderLineId))
    .map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, amount: l.amount }));

  if (added.length + removed.length + changed.length + priceChanged.length === 0) return null;

  return {
    added, removed, changed, priceChanged,
    summary: buildDriftSummary(added.length, removed.length, changed.length, priceChanged.length),
  };
}

/**
 * Booking Financial Architecture Phase 3b — "Dismiss for now." Records the
 * exact Event Order line-state a coordinator just reviewed, not a
 * permanent "never show me this again." The calm banner disappears until
 * Event Order changes again, at which point it's honestly new information.
 */
export async function dismissEventOrderDrift(invoiceId: string): Promise<InvoiceActionResult> {
  const result = await withVenue(async (c, venueId) => {
    const invoice = await repo.getInvoice(c, venueId, invoiceId);
    if (!invoice || !invoice.eventOrderId) return { ok: false, message: "Invoice not found or not linked to an Event Order." } as InvoiceActionResult;
    const eventOrder = await getEventOrder(invoice.eventId ?? "");
    if (!eventOrder) return { ok: false, message: "Event Order not found." } as InvoiceActionResult;
    await repo.setDismissedFingerprint(
      c,
      venueId,
      invoiceId,
      eventOrderLinesFingerprint(billableEventOrderLinesForInvoice(eventOrder.lines)),
    );
    await repo.insertActivity(c, venueId, invoiceId, "drift_dismissed", "Event Order changes reviewed and dismissed for now.");
    return { ok: true } as InvoiceActionResult;
  });
  return result as InvoiceActionResult;
}
