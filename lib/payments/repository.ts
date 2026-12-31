/**
 * Payments data access layer. Server-only.
 */
import { createClient } from "@/integrations/supabase/server";
import type {
  LineItemInput,
  MarkPaidInput,
  PaymentActivity,
  PaymentLineItem,
  PaymentSchedule,
  PaymentScheduleWithDetails,
} from "@/lib/payments/types";
import { feeReturnedWithRefund, roundMoney } from "@/lib/payments/collectible";
import { computeTotalPaid, deriveScheduleStatus, isInstallmentOverdue, isRefundableStatus, paymentPlanBalance, refundAwareInstallmentStatus, REFUNDABLE_STATUSES } from "@/lib/payments/constants";
import {
  computeInvoiceBalanceDue,
  computeNetPaid,
  deriveInvoicePaymentStatus,
} from "@/lib/payments/invoice-balance";

type DbClient = Awaited<ReturnType<typeof createClient>>;

type ScheduleRow = {
  id: string; venue_id: string; client_id: string | null; event_id: string | null;
  invoice_id: string | null;
  title: string; total_amount: number; currency: string; notes: string | null;
  acknowledged_invoice_total: number | null;
  created_at: string; updated_at: string;
  clients?: {
    first_name: string; last_name: string; partner_first_name: string | null; partner_last_name: string | null;
    exclude_from_business_reporting?: boolean;
  } | null;
  events?: { event_date: string | null; booked_at: string | null } | null;
  invoices?: { status: string; total?: number | null; balance_due?: number | null; invoice_number?: string | null } | null;
};

type ItemRow = {
  id: string; venue_id: string; schedule_id: string; label: string;
  amount: number; due_date: string | null; status: PaymentLineItem["status"];
  obligation_kind: PaymentLineItem["obligationKind"] | null;
  paid_at: string | null; paid_amount: number | null; payment_method: string | null;
  reference_number: string | null; notes: string | null; sort_order: number;
  refunded_amount: number | null; refunded_at: string | null; refund_reason: string | null;
  quickbooks_sync_status: "not_synced" | "pending" | "synced" | "failed";
  stripe_payment_intent_id: string | null;
  stripe_checkout_session_id: string | null;
  stripe_payment_method_type: "card" | "us_bank_account" | null;
  method_fee_amount?: number | null;
  method_fee_kind?: "card" | "venmo_zelle" | null;
  method_fee_refunded_amount?: number | null;
  method_fee_tax_amount?: number | null;
  method_fee_tax_refunded_amount?: number | null;
  pending_method_fee_amount?: number | null;
  pending_method_fee_kind?: "card" | "venmo_zelle" | null;
  created_at: string; updated_at: string;
};

type ActRow = {
  id: string; venue_id: string; schedule_id: string;
  type: string; title: string; description: string | null; created_at: string;
};

function mapSchedule(r: ScheduleRow): PaymentSchedule {
  const cn = r.clients
    ? [r.clients.first_name, r.clients.last_name].join(" ") +
      (r.clients.partner_first_name
        ? ` & ${[r.clients.partner_first_name, r.clients.partner_last_name].filter(Boolean).join(" ")}`
        : "")
    : null;
  return {
    id: r.id, venueId: r.venue_id, clientId: r.client_id, eventId: r.event_id,
    invoiceId: r.invoice_id,
    invoiceStatus: r.invoices?.status ?? null,
    invoiceTotal: r.invoices?.total != null ? Number(r.invoices.total) : null,
    invoiceBalanceDue: r.invoices?.balance_due != null ? Number(r.invoices.balance_due) : null,
    invoiceNumber: r.invoices?.invoice_number ?? null,
    title: r.title, totalAmount: Number(r.total_amount), currency: r.currency, notes: r.notes,
    acknowledgedInvoiceTotal: r.acknowledged_invoice_total != null ? Number(r.acknowledged_invoice_total) : null,
    createdAt: r.created_at, updatedAt: r.updated_at,
    clientName: cn, eventDate: r.events?.event_date ?? null,
    bookedAt: r.events?.booked_at ?? null,
    excludeFromBusinessReporting: r.clients?.exclude_from_business_reporting ?? false,
  };
}

function mapItem(r: ItemRow): PaymentLineItem {
  return {
    id: r.id, venueId: r.venue_id, scheduleId: r.schedule_id, label: r.label,
    amount: Number(r.amount), dueDate: r.due_date,
    status: refundAwareInstallmentStatus({
      status: r.status,
      amount: Number(r.amount),
      paidAmount: r.paid_amount != null ? Number(r.paid_amount) : null,
      refundedAmount: r.refunded_amount != null ? Number(r.refunded_amount) : 0,
    }) as PaymentLineItem["status"],
    obligationKind: r.obligation_kind ?? null,
    paidAt: r.paid_at, paidAmount: r.paid_amount != null ? Number(r.paid_amount) : null,
    paymentMethod: r.payment_method, referenceNumber: r.reference_number,
    notes: r.notes, sortOrder: r.sort_order,
    refundedAmount: r.refunded_amount != null ? Number(r.refunded_amount) : 0,
    refundedAt: r.refunded_at, refundReason: r.refund_reason,
    quickbooksSyncStatus: r.quickbooks_sync_status,
    stripePaymentIntentId: r.stripe_payment_intent_id ?? null,
    stripeCheckoutSessionId: r.stripe_checkout_session_id ?? null,
    stripePaymentMethodType: r.stripe_payment_method_type ?? null,
    methodFeeAmount: Number(r.method_fee_amount ?? 0),
    methodFeeKind: r.method_fee_kind ?? null,
    methodFeeRefundedAmount: Number(r.method_fee_refunded_amount ?? 0),
    methodFeeTaxAmount: Number(r.method_fee_tax_amount ?? 0),
    methodFeeTaxRefundedAmount: Number(r.method_fee_tax_refunded_amount ?? 0),
    pendingMethodFeeAmount: Number(r.pending_method_fee_amount ?? 0),
    pendingMethodFeeKind: r.pending_method_fee_kind ?? null,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

// ---- queries ----------------------------------------------------------------

export async function getSchedules(client: DbClient, venueId: string): Promise<PaymentSchedule[]> {
  const { data, error } = await client.from("payment_schedules")
    .select("*, clients(first_name, last_name, partner_first_name, partner_last_name, exclude_from_business_reporting), events(event_date, booked_at), invoices!payment_schedules_invoice_id_fkey(status, total, balance_due, invoice_number)")
    .eq("venue_id", venueId).order("created_at", { ascending: false });
  if (error) throw error;
  return (data as unknown as ScheduleRow[]).map(mapSchedule);
}

/**
 * Dashboard Focus Event-Readiness briefing only.
 * Returns schedule id ↔ event_id joins used to attach line items to events.
 * Omits client/event embeds and schedule money fields. Do not use for
 * payment UI or mutation flows.
 */
export async function getSchedulesForDashboardBriefing(
  client: DbClient,
  venueId: string,
): Promise<Array<{ id: string; eventId: string | null; invoiceId: string | null }>> {
  const { data, error } = await client.from("payment_schedules")
    .select("id, event_id, invoice_id")
    .eq("venue_id", venueId);
  if (error) throw error;
  return ((data ?? []) as Array<{ id: string; event_id: string | null; invoice_id: string | null }>).map((r) => ({
    id: r.id,
    eventId: r.event_id,
    invoiceId: r.invoice_id,
  }));
}

export async function getAllLineItems(client: DbClient, venueId: string): Promise<PaymentLineItem[]> {
  const { data, error } = await client.from("payment_line_items").select("*")
    .eq("venue_id", venueId).order("due_date", { ascending: true, nullsFirst: false });
  if (error) throw error;
  return (data as ItemRow[]).map(mapItem);
}

/**
 * Dashboard Focus Event-Readiness briefing only.
 * Selects fields used by computePaymentsReadiness + paymentsAttentionDismissalKey.
 * Omits Stripe/QBO/refund/label columns. Do not use for payment UI.
 */
export async function getLineItemsForDashboardBriefing(
  client: DbClient,
  venueId: string,
): Promise<Array<{ id: string; scheduleId: string; status: PaymentLineItem["status"]; dueDate: string | null; amount: number }>> {
  const { data, error } = await client.from("payment_line_items")
    .select("id, schedule_id, status, due_date, amount")
    .eq("venue_id", venueId)
    .order("due_date", { ascending: true, nullsFirst: false });
  if (error) throw error;
  return ((data ?? []) as Array<{
    id: string;
    schedule_id: string;
    status: PaymentLineItem["status"];
    due_date: string | null;
    amount: number;
  }>).map((r) => ({
    id: r.id,
    scheduleId: r.schedule_id,
    status: r.status,
    dueDate: r.due_date,
    amount: Number(r.amount),
  }));
}

export async function getSchedule(
  client: DbClient,
  venueId: string,
  id: string,
  /** The venue's date, so a partly paid installment can read as overdue. */
  today?: string,
): Promise<PaymentScheduleWithDetails | null> {
  const [sRes, iRes, aRes] = await Promise.all([
    client.from("payment_schedules")
      .select("*, clients(first_name, last_name, partner_first_name, partner_last_name, exclude_from_business_reporting), events(event_date, booked_at), invoices!payment_schedules_invoice_id_fkey(status, total, balance_due)")
      .eq("id", id).eq("venue_id", venueId).maybeSingle<ScheduleRow>(),
    client.from("payment_line_items").select("*")
      .eq("schedule_id", id).eq("venue_id", venueId)
      .order("sort_order").order("due_date", { ascending: true, nullsFirst: false }),
    client.from("payment_activities").select("*")
      .eq("schedule_id", id).order("created_at", { ascending: false }),
  ]);
  if (sRes.error) throw sRes.error;
  if (iRes.error) throw iRes.error;
  if (aRes.error) throw aRes.error;
  if (!sRes.data) return null;
  const schedule = mapSchedule(sRes.data as unknown as ScheduleRow);
  const lineItems = (iRes.data as ItemRow[]).map(mapItem);
  const activities: PaymentActivity[] = (aRes.data as ActRow[]).map((r) => ({
    id: r.id, venueId: r.venue_id, scheduleId: r.schedule_id,
    type: r.type, title: r.title, description: r.description, createdAt: r.created_at,
  }));
  const totalPaid = computeTotalPaid(lineItems);
  return {
    ...schedule,
    lineItems,
    activities,
    totalPaid,
    balance: schedule.invoiceStatus === "void" ? 0 : paymentPlanBalance(schedule.totalAmount, totalPaid, schedule.invoiceBalanceDue),
    overdueCount: schedule.invoiceStatus === "void" || schedule.invoiceStatus === "draft"
      ? 0
      : lineItems.filter((i) => isInstallmentOverdue(i, schedule.invoiceStatus, today)).length,
    scheduleStatus: deriveScheduleStatus(lineItems, schedule.invoiceStatus, today),
  };
}

// ---- mutations --------------------------------------------------------------

export async function insertSchedule(client: DbClient, venueId: string, input: {
  title: string; clientId: string | null; eventId: string | null; totalAmount: number; notes: string;
  invoiceId: string;
}): Promise<string> {
  const { data, error } = await client.from("payment_schedules")
    .insert({
      venue_id: venueId, client_id: input.clientId || null, event_id: input.eventId || null,
      title: input.title.trim(), total_amount: input.totalAmount, notes: input.notes.trim() || null,
      invoice_id: input.invoiceId,
    }).select("id").single<{ id: string }>();
  if (error) throw error;
  return data.id;
}

/**
 * Booking Financial Architecture Phase 1: a Payment Schedule's total is
 * always derived from its Invoice, never independently entered — this reads
 * the invoice's own total plus its client/event so insertSchedule never has
 * to trust a client-submitted number for any of the three. Scoped to
 * venueId the same way every other read here is.
 */
export async function getInvoiceSummaryForSchedule(
  client: DbClient, venueId: string, invoiceId: string,
): Promise<{
  total: number;
  status: string;
  clientId: string | null;
  eventId: string | null;
  eventDate: string | null;
  bookedAt: string | null;
} | null> {
  const { data } = await client.from("invoices")
    .select("total, status, client_id, event_id, events(event_date, booked_at)")
    .eq("id", invoiceId).eq("venue_id", venueId)
    .maybeSingle<{
      total: number;
      status: string;
      client_id: string | null;
      event_id: string | null;
      events: { event_date: string | null; booked_at: string | null } | null;
    }>();
  if (!data) return null;
  return {
    total: Number(data.total),
    status: data.status,
    clientId: data.client_id,
    eventId: data.event_id,
    eventDate: data.events?.event_date ?? null,
    bookedAt: data.events?.booked_at ?? null,
  };
}

/**
 * Booking Financial Architecture Phase 3c — "Keep Existing Schedule" and
 * "Collect Remaining Balance Manually" both resolve a Needs Review state
 * by recording which Invoice total was reviewed and accepted, exactly the
 * same "dismissal is scoped to what was reviewed" pattern Event Order
 * drift already uses one layer up — never a blanket "stop telling me."
 */
export async function setAcknowledgedInvoiceTotal(client: DbClient, venueId: string, scheduleId: string, total: number): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("payment_schedules") as any).update({ acknowledged_invoice_total: total }).eq("id", scheduleId).eq("venue_id", venueId);
  if (error) throw error;
}

/**
 * Booking Financial Architecture Phase 3c — "Regenerate Schedule" and "Add
 * Additional Installment" both resolve a Needs Review state by making the
 * numbers genuinely agree again, so this is a real, legitimate caller for
 * updating total_amount (unlike the free-text field this same function
 * name used to back before Phase 1 removed it as dead code).
 */
export async function updateScheduleTotalAmount(client: DbClient, venueId: string, scheduleId: string, totalAmount: number): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("payment_schedules") as any).update({ total_amount: totalAmount }).eq("id", scheduleId).eq("venue_id", venueId);
  if (error) throw error;
}

/**
 * Booking Financial Architecture Phase 3c — "Regenerate Schedule" clears
 * only the installments that haven't happened yet (pending/overdue).
 * Anything already collected, refunded, or explicitly cancelled is a real,
 * permanent decision and is never touched here.
 */
export async function deleteUnresolvedLineItems(client: DbClient, venueId: string, scheduleId: string): Promise<void> {
  const { error } = await client.from("payment_line_items").delete()
    .eq("schedule_id", scheduleId).eq("venue_id", venueId).in("status", ["pending", "overdue"]);
  if (error) throw error;
}

/**
 * Close partial-installment shortfalls into the redistributable pool by setting
 * amount = paid_amount and status = paid. Does not change paid_amount, paid_at,
 * refunds, or payment method — only the installment's expected total.
 */
export async function closePartialInstallmentShortfalls(
  client: DbClient,
  venueId: string,
  scheduleId: string,
): Promise<number> {
  const { data, error } = await client.from("payment_line_items")
    .select("id, amount, paid_amount")
    .eq("schedule_id", scheduleId)
    .eq("venue_id", venueId)
    .eq("status", "partially_paid");
  if (error) throw error;
  let closed = 0;
  for (const row of (data ?? []) as Array<{ id: string; amount: number; paid_amount: number | null }>) {
    const paid = Number(row.paid_amount ?? 0);
    const shortfall = Math.round((Number(row.amount) - paid) * 100) / 100;
    if (shortfall <= 0.009) continue;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: updErr } = await (client.from("payment_line_items") as any)
      .update({ amount: paid, status: "paid" })
      .eq("id", row.id)
      .eq("venue_id", venueId);
    if (updErr) throw updErr;
    closed = Math.round((closed + shortfall) * 100) / 100;
  }
  return closed;
}

export async function insertLineItem(client: DbClient, venueId: string, scheduleId: string, input: LineItemInput, sortOrder: number): Promise<PaymentLineItem> {
  const { data, error } = await client.from("payment_line_items")
    .insert({
      venue_id: venueId, schedule_id: scheduleId,
      label: input.label.trim(),
      amount: parseFloat(input.amount.replace(/[$,]/g, "")),
      due_date: input.dueDate || null,
      sort_order: sortOrder,
      obligation_kind: input.obligationKind ?? null,
    }).select().single<ItemRow>();
  if (error) throw error;
  return mapItem(data);
}

/**
 * Work Package D5 — closes the exact gap named in the D5 research pass:
 * "updateLineItem has no status guard at all... a paid line item's label/
 * amount/due_date can be updated server-side unguarded." Mirrors
 * deleteLineItem's own guard immediately below (same table, same terminal
 * states) rather than inventing a new pattern — a payment that already
 * happened, or was already refunded, is historical record, not an editable
 * draft. Cancelled items stay editable (never money-moved, same as pending).
 */
export async function updateLineItem(client: DbClient, venueId: string, itemId: string, input: LineItemInput): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data: item } = await client.from("payment_line_items")
    .select("status").eq("id", itemId).eq("venue_id", venueId).maybeSingle<{ status: string }>();
  if (item?.status && ["paid", "partially_refunded", "refunded"].includes(item.status)) {
    return { ok: false, message: "This payment has already been collected — its amount and due date are historical record and can't be edited." };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const patch: Record<string, unknown> = {
    label: input.label.trim(),
    amount: parseFloat(input.amount.replace(/[$,]/g, "")),
    due_date: input.dueDate || null,
  };
  // Only overwrite kind when explicitly provided — never guess from label.
  if (input.obligationKind) patch.obligation_kind = input.obligationKind;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("payment_line_items") as any)
    .update(patch).eq("id", itemId).eq("venue_id", venueId);
  if (error) throw error;
  return { ok: true };
}

export async function markItemPaid(
  client: DbClient,
  venueId: string,
  itemId: string,
  input: MarkPaidInput,
  expectedScheduleId?: string,
): Promise<
  | {
      ok: true;
      alreadyRecorded?: boolean;
      amountRecorded: number;
      newStatus: "partially_paid" | "paid";
      paidAmountTotal: number;
      installmentRemaining: number;
      label: string;
      amount: number;
    }
  | { ok: false; message: string }
> {
  const { data: item } = await client.from("payment_line_items")
    .select("id, schedule_id, status, amount, paid_amount, label, payment_method, reference_number, notes, offline_idempotency_key, method_fee_amount, method_fee_kind, method_fee_tax_amount")
    .eq("id", itemId)
    .eq("venue_id", venueId)
    .maybeSingle<{
      id: string;
      schedule_id: string;
      status: string;
      amount: number;
      paid_amount: number | null;
      label: string;
      payment_method: string | null;
      reference_number: string | null;
      notes: string | null;
      offline_idempotency_key: string | null;
      method_fee_amount: number | null;
      method_fee_kind: "card" | "venmo_zelle" | null;
      method_fee_tax_amount: number | null;
    }>();
  if (!item) return { ok: false, message: "Payment installment not found." };
  if (expectedScheduleId && item.schedule_id !== expectedScheduleId) {
    return { ok: false, message: "Payment installment not found." };
  }
  if (item.status === "cancelled") {
    return { ok: false, message: "This payment was cancelled and can't be marked as received." };
  }
  if (item.status === "processing") {
    return { ok: false, message: "An online payment is already in progress for this installment." };
  }

  const idempotencyKey = input.idempotencyKey?.trim() || "";
  if (idempotencyKey && item.offline_idempotency_key === idempotencyKey) {
    const due = Number(item.amount);
    const paidTotal = Number(item.paid_amount ?? (item.status === "paid" ? due : 0));
    const remaining = Math.max(0, Math.round((due - paidTotal) * 100) / 100);
    return {
      ok: true,
      alreadyRecorded: true,
      amountRecorded: 0,
      newStatus: item.status === "paid" ? "paid" : "partially_paid",
      paidAmountTotal: paidTotal,
      installmentRemaining: remaining,
      label: item.label,
      amount: due,
    };
  }

  if (item.status === "paid") {
    // Idempotent: identical retry after success must not create another movement.
    return {
      ok: true,
      alreadyRecorded: true,
      amountRecorded: 0,
      newStatus: "paid",
      paidAmountTotal: Number(item.paid_amount ?? item.amount),
      installmentRemaining: 0,
      label: item.label,
      amount: Number(item.amount),
    };
  }
  if (!["pending", "overdue", "partially_paid"].includes(item.status)) {
    return { ok: false, message: "This installment cannot accept a payment in its current state." };
  }

  const incoming = parseFloat(input.paidAmount.replace(/[$,]/g, ""));
  if (!Number.isFinite(incoming) || incoming <= 0) {
    return { ok: false, message: "Enter a valid amount greater than zero." };
  }
  const priorPaid = item.status === "partially_paid" ? Number(item.paid_amount ?? 0) : 0;
  const due = Number(item.amount);
  const remainingBefore = Math.max(0, due - priorPaid);
  if (incoming - remainingBefore > 0.009) {
    return {
      ok: false,
      message: `This installment only has $${remainingBefore.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} remaining.`,
    };
  }
  const paidAmountTotal = Math.round((priorPaid + incoming) * 100) / 100;
  const fullyPaid = paidAmountTotal >= due - 0.009;
  const newStatus: "partially_paid" | "paid" = fullyPaid ? "paid" : "partially_paid";
  const installmentRemaining = Math.max(0, Math.round((due - paidAmountTotal) * 100) / 100);

  const feeAmount = Math.max(0, Number(input.methodFeeAmount ?? 0));
  const feeKind = feeAmount > 0 ? (input.methodFeeKind ?? null) : null;
  const feeTaxAmount = feeAmount > 0 ? Math.max(0, Number(input.methodFeeTaxAmount ?? 0)) : 0;
  // An installment paid in two parts can carry a fee on each part. Keep both.
  const priorFee = item.status === "partially_paid" ? Number(item.method_fee_amount ?? 0) : 0;
  const priorFeeTax = item.status === "partially_paid" ? Number(item.method_fee_tax_amount ?? 0) : 0;

  // Optimistic lock on current status (+ paid_amount for partials) so concurrent
  // double-submit cannot both apply money. Idempotency key stored on success.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (client.from("payment_line_items") as any)
    .update({
      status: newStatus,
      paid_at: input.paidDate ? new Date(input.paidDate).toISOString() : new Date().toISOString(),
      paid_amount: fullyPaid ? due : paidAmountTotal,
      payment_method: input.paymentMethod || null,
      reference_number: input.referenceNumber.trim() || null,
      notes: input.notes.trim() || null,
      ...(feeAmount > 0
        ? {
            method_fee_amount: Math.round((priorFee + feeAmount) * 100) / 100,
            method_fee_kind: feeKind,
            method_fee_refunded_amount: 0,
            method_fee_tax_amount: Math.round((priorFeeTax + feeTaxAmount) * 100) / 100,
            method_fee_tax_refunded_amount: 0,
          }
        : {}),
      pending_method_fee_amount: 0,
      pending_method_fee_kind: null,
      ...(idempotencyKey ? { offline_idempotency_key: idempotencyKey } : {}),
    })
    .eq("id", itemId)
    .eq("venue_id", venueId)
    .eq("status", item.status);
  if (item.status === "partially_paid") {
    query = query.eq("paid_amount", priorPaid);
  }
  const { data: updated, error } = await query.select("id").maybeSingle();
  if (error) throw error;
  if (!updated) {
    // Lost the race to another successful write — treat as already recorded.
    return {
      ok: true,
      alreadyRecorded: true,
      amountRecorded: 0,
      newStatus: fullyPaid ? "paid" : "partially_paid",
      paidAmountTotal: fullyPaid ? due : paidAmountTotal,
      installmentRemaining: fullyPaid ? 0 : installmentRemaining,
      label: item.label,
      amount: due,
    };
  }
  return {
    ok: true,
    amountRecorded: incoming,
    newStatus,
    paidAmountTotal: fullyPaid ? due : paidAmountTotal,
    installmentRemaining,
    label: item.label,
    amount: due,
  };
}

/**
 * Stripe Connect (Sprint 4) — record that a Checkout Session was created
 * for this item, before the couple has even completed it. Lets the
 * webhook handler (and a retried/duplicate checkout attempt) find the
 * item by session id.
 */
export async function setCheckoutSession(
  client: DbClient,
  venueId: string,
  itemId: string,
  stripeCheckoutSessionId: string,
  pendingFee?: { amount: number; kind: "card" | "venmo_zelle" | null; taxAmount?: number },
): Promise<void> {
  const feeAmount = Math.max(0, Number(pendingFee?.amount ?? 0));
  const feeTaxAmount = feeAmount > 0 ? Math.max(0, Number(pendingFee?.taxAmount ?? 0)) : 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("payment_line_items") as any)
    .update({
      stripe_checkout_session_id: stripeCheckoutSessionId,
      pending_method_fee_amount: feeAmount,
      pending_method_fee_kind: feeAmount > 0 ? (pendingFee?.kind ?? null) : null,
      pending_method_fee_tax_amount: feeTaxAmount,
    })
    .eq("id", itemId).eq("venue_id", venueId);
  if (error) throw error;
}

/**
 * Stripe Connect (Sprint 4) — ACH only. Hosted Checkout completing only
 * means the bank debit was *initiated*, not that funds landed (4-5
 * business days). Moves pending -> processing; never touches an item
 * that's already paid/cancelled/refunded (idempotent against a
 * redelivered webhook).
 */
export async function markItemProcessing(
  client: DbClient,
  venueId: string,
  itemId: string,
  input: { stripePaymentIntentId: string; stripePaymentMethodType: "card" | "us_bank_account" },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data: item } = await client.from("payment_line_items")
    .select("status").eq("id", itemId).eq("venue_id", venueId).maybeSingle<{ status: string }>();
  if (!item) return { ok: false, message: "Payment not found." };
  if (item.status !== "pending" && item.status !== "overdue") {
    return { ok: true }; // already processing/paid/etc — idempotent no-op, not an error
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("payment_line_items") as any)
    .update({
      status: "processing",
      stripe_payment_intent_id: input.stripePaymentIntentId,
      stripe_payment_method_type: input.stripePaymentMethodType,
    })
    .eq("id", itemId).eq("venue_id", venueId);
  if (error) throw error;
  return { ok: true };
}

/**
 * Stripe Connect (Sprint 4) — the webhook-driven equivalent of
 * markItemPaid(), used by app/api/webhooks/stripe-connect/route.ts (an
 * admin-client, no-session context, so it can't call the session-bound
 * lib/payments/service.ts version). Idempotent: a redelivered
 * checkout.session.completed / payment_intent.succeeded for an
 * already-paid item is a no-op, not an error.
 */
export async function markItemPaidFromStripe(
  client: DbClient,
  venueId: string,
  itemId: string,
  input: {
    paidAmount: number;
    stripePaymentIntentId: string;
    stripeCheckoutSessionId?: string;
    stripePaymentMethodType: "card" | "us_bank_account";
    /** Installment dollars collected. Defaults to the full line amount. */
    installmentCollected?: number;
  },
): Promise<{ ok: true; alreadyPaid: boolean; splitItemId?: string } | { ok: false; message: string }> {
  const { data: item } = await client.from("payment_line_items")
    .select("status, amount, paid_amount, pending_method_fee_amount, pending_method_fee_kind, pending_method_fee_tax_amount")
    .eq("id", itemId).eq("venue_id", venueId)
    .maybeSingle<{
      status: string;
      amount: number;
      paid_amount: number | null;
      pending_method_fee_amount: number | null;
      pending_method_fee_kind: "card" | "venmo_zelle" | null;
      pending_method_fee_tax_amount: number | null;
    }>();
  if (!item) return { ok: false, message: "Payment not found." };
  if (item.status === "paid") return { ok: true, alreadyPaid: true };
  if (item.status === "cancelled") return { ok: false, message: "This payment was cancelled and can't be marked as received." };

  // Installment paid_amount stays the contracted installment; pending fee moves to method_fee_*.
  const installmentAmount = Number(item.amount);
  const alreadyPaid = item.status === "partially_paid" ? Math.max(0, Number(item.paid_amount ?? 0)) : 0;
  if (alreadyPaid > 0 && installmentAmount - alreadyPaid > 0.009) {
    // The earlier payment keeps this line. The online payment gets its own.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- newer than the generated types
    const { data, error } = await (client as any).rpc("record_online_payment_on_partial_installment", {
      p_venue_id: venueId,
      p_item_id: itemId,
      p_collected: input.installmentCollected ?? null,
      p_payment_intent_id: input.stripePaymentIntentId,
      p_method_type: input.stripePaymentMethodType,
      p_checkout_session_id: input.stripeCheckoutSessionId ?? null,
    });
    if (error) throw error;
    const split = data as { outcome?: string; item_id?: string } | null;
    if (split?.outcome === "split" && split.item_id) return { ok: true, alreadyPaid: false, splitItemId: split.item_id };
    if (split?.outcome === "already_paid") return { ok: true, alreadyPaid: true };
    return { ok: false, message: "This payment changed while it was being recorded." };
  }
  const collected = input.installmentCollected == null
    ? installmentAmount
    : Math.max(0, Math.round((alreadyPaid + Number(input.installmentCollected)) * 100) / 100);
  const fullyPaid = collected + 0.009 >= installmentAmount;
  const pendingFee = Math.max(0, Number(item.pending_method_fee_amount ?? 0));
  const pendingFeeTax = pendingFee > 0 ? Math.max(0, Number(item.pending_method_fee_tax_amount ?? 0)) : 0;
  const patch: Record<string, unknown> = {
    status: fullyPaid ? "paid" : "partially_paid",
    paid_at: new Date().toISOString(),
    paid_amount: fullyPaid ? installmentAmount : collected,
    payment_method: "stripe",
    reference_number: input.stripePaymentIntentId,
    stripe_payment_intent_id: input.stripePaymentIntentId,
    stripe_payment_method_type: input.stripePaymentMethodType,
    method_fee_amount: pendingFee,
    method_fee_kind: pendingFee > 0 ? item.pending_method_fee_kind : null,
    method_fee_refunded_amount: 0,
    method_fee_tax_amount: pendingFeeTax,
    method_fee_tax_refunded_amount: 0,
    pending_method_fee_amount: 0,
    pending_method_fee_kind: null,
    pending_method_fee_tax_amount: 0,
  };
  if (input.stripeCheckoutSessionId) patch.stripe_checkout_session_id = input.stripeCheckoutSessionId;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("payment_line_items") as any)
    .update(patch).eq("id", itemId).eq("venue_id", venueId);
  if (error) throw error;
  return { ok: true, alreadyPaid: false };
}

/**
 * Stripe Connect (Sprint 4) — a failed ACH debit (e.g. insufficient
 * funds). Reverts processing -> pending, never a terminal "failed" state:
 * nothing was actually collected, so the couple can simply retry.
 */
export async function revertItemToPending(client: DbClient, venueId: string, itemId: string): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("payment_line_items") as any)
    .update({ status: "pending" })
    .eq("id", itemId).eq("venue_id", venueId).eq("status", "processing");
  if (error) throw error;
}

/**
 * After marking a payment paid / refunded / cancelled, reconcile the linked
 * invoice's balance_due.
 *
 * invoice.total stays the historical contracted amount. Cancelled unpaid
 * schedule lines are subtracted once (no longer owed). Net paid is refund-aware.
 * balance_due = max(0, total − cancelled − netPaid).
 * Sets status to paid when balance hits zero; reopens to sent if a refund
 * restores a positive balance on a previously-paid invoice.
 */
export async function reconcileInvoiceBalance(client: DbClient, venueId: string, invoiceId: string): Promise<void> {
  const { data: inv } = await client.from("invoices").select("total, status").eq("id", invoiceId).eq("venue_id", venueId)
    .maybeSingle<{ total: number; status: string }>();
  if (!inv) return;

  const { data: schedules } = await client.from("payment_schedules").select("id").eq("invoice_id", invoiceId).eq("venue_id", venueId);
  const scheduleIds = (schedules ?? []).map((s: { id: string }) => s.id);
  if (scheduleIds.length === 0) return;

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

  const balanceDue = computeInvoiceBalanceDue(Number(inv.total), lines);
  const netPaid = computeNetPaid(lines);
  const patch: Record<string, unknown> = { balance_due: balanceDue };
  const nextStatus = deriveInvoicePaymentStatus({
    balanceDue,
    netPaid,
    currentStatus: inv.status,
  });
  if (nextStatus) patch.status = nextStatus;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("invoices") as any)
    .update(patch)
    .eq("id", invoiceId)
    .eq("venue_id", venueId);
  if (error) throw error;
}

/**
 * TR-M3: record a refund against a collected payment. Only items holding
 * collected money (REFUNDABLE_STATUSES) are eligible; the refund amount can't exceed
 * what's still refundable (collected minus any prior refund). Sets status
 * to 'refunded' once the full collected amount has been refunded, otherwise
 * 'partially_refunded' — reconcileInvoiceBalance treats both net of
 * refunded_amount (and subtracts cancelled plan commitments), so the invoice
 * balance updates correctly without a separate code path.
 *
 * The payment fee comes back with it (feeReturnedWithRefund), unless Stripe
 * already returned the money and `feeReturned` says how it was split.
 */
export async function refundLineItem(
  client: DbClient,
  venueId: string,
  itemId: string,
  refundAmount: number,
  reason?: string,
  feeReturned?: { fee: number; feeTax: number },
): Promise<
  | {
      ok: true;
      newStatus: PaymentLineItem["status"];
      newRefundedTotal: number;
      paidAmount: number;
      feeRefundedNow: number;
      feeTaxRefundedNow: number;
      stripeRefundTotal: number;
    }
  | { ok: false; message: string }
> {
  const { data: item } = await client.from("payment_line_items")
    .select("status, paid_amount, amount, refunded_amount, method_fee_kind, method_fee_amount, method_fee_refunded_amount, method_fee_tax_amount, method_fee_tax_refunded_amount")
    .eq("id", itemId).eq("venue_id", venueId)
    .maybeSingle<{
      status: string;
      paid_amount: number | null;
      amount: number;
      refunded_amount: number | null;
      method_fee_kind: string | null;
      method_fee_amount: number | null;
      method_fee_refunded_amount: number | null;
      method_fee_tax_amount: number | null;
      method_fee_tax_refunded_amount: number | null;
    }>();
  if (!item) return { ok: false, message: "Payment not found." };
  if (!isRefundableStatus(item.status)) {
    return { ok: false, message: "Only a collected payment can be refunded." };
  }
  const collected = item.paid_amount != null ? Number(item.paid_amount) : Number(item.amount);
  const alreadyRefunded = Number(item.refunded_amount ?? 0);
  const refundable = collected - alreadyRefunded;
  if (!(refundAmount > 0) || refundAmount > refundable + 0.001) {
    return { ok: false, message: `Refund amount must be between $0.01 and $${refundable.toFixed(2)}.` };
  }
  const newRefundedTotal = roundMoney(alreadyRefunded + refundAmount);
  const newStatus: PaymentLineItem["status"] = newRefundedTotal >= collected - 0.001 ? "refunded" : "partially_refunded";
  const feeAlreadyRefunded = Math.max(0, Number(item.method_fee_refunded_amount ?? 0));
  const feeTaxAlreadyRefunded = Math.max(0, Number(item.method_fee_tax_refunded_amount ?? 0));
  const { fee: feeRefundedNow, feeTax: feeTaxRefundedNow } = feeReturned ?? feeReturnedWithRefund({
    collected,
    refundedTotal: newRefundedTotal,
    fee: Number(item.method_fee_amount ?? 0),
    feeRefunded: feeAlreadyRefunded,
    feeTax: Number(item.method_fee_tax_amount ?? 0),
    feeTaxRefunded: feeTaxAlreadyRefunded,
  });
  const stripeRefundTotal = roundMoney(refundAmount + feeRefundedNow + feeTaxRefundedNow);
  // Conditional update: refuse if another refund landed between read and write
  // so two concurrent refunds cannot silently overwrite each other's total.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let update = (client.from("payment_line_items") as any)
    .update({
      status: newStatus,
      refunded_amount: newRefundedTotal,
      refunded_at: new Date().toISOString(),
      refund_reason: reason?.trim() || null,
      ...(feeRefundedNow > 0
        ? { method_fee_refunded_amount: roundMoney(feeAlreadyRefunded + feeRefundedNow) }
        : {}),
      ...(feeTaxRefundedNow > 0
        ? { method_fee_tax_refunded_amount: roundMoney(feeTaxAlreadyRefunded + feeTaxRefundedNow) }
        : {}),
    })
    .eq("id", itemId).eq("venue_id", venueId)
    .in("status", [...REFUNDABLE_STATUSES]);
  // A partly paid installment can still take another payment; don't overwrite it.
  if (item.status === "partially_paid" && item.paid_amount != null) {
    update = update.eq("paid_amount", item.paid_amount);
  }
  if (alreadyRefunded === 0) {
    update = update.or("refunded_amount.is.null,refunded_amount.eq.0");
  } else {
    update = update.eq("refunded_amount", alreadyRefunded);
  }
  const { data: updated, error } = await update.select("id");
  if (error) throw error;
  if (!updated || updated.length === 0) {
    return {
      ok: false,
      message: "This payment was updated by someone else. Refresh and try again.",
    };
  }
  return {
    ok: true,
    newStatus,
    newRefundedTotal,
    paidAmount: collected,
    feeRefundedNow,
    feeTaxRefundedNow,
    stripeRefundTotal,
  };
}

export async function cancelLineItem(client: DbClient, venueId: string, itemId: string): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (client.from("payment_line_items") as any).update({ status: "cancelled" }).eq("id", itemId).eq("venue_id", venueId);
  if (error) throw error;
}

/**
 * After cancelling (or deleting) a schedule line, set schedule.total_amount to
 * the sum of non-cancelled line amounts so venue schedule totals match the
 * active plan (portal planTotal).
 */
export async function syncScheduleTotalFromActiveLines(
  client: DbClient,
  venueId: string,
  scheduleId: string,
): Promise<number> {
  const { data: items } = await client.from("payment_line_items")
    .select("amount, status")
    .eq("schedule_id", scheduleId)
    .eq("venue_id", venueId);
  const activeTotal = (items ?? [])
    .filter((i: { status: string }) => i.status !== "cancelled")
    .reduce((sum: number, i: { amount: number }) => sum + Number(i.amount), 0);
  await updateScheduleTotalAmount(client, venueId, scheduleId, activeTotal);
  return activeTotal;
}

/**
 * Release Readiness Reconciliation remediation: `payment_line_items_delete`
 * (`20260716000000_tr_g1_permissions_enforcement.sql`) restricts DELETE to
 * Owner/Manager at the RLS layer, but blocks a disallowed delete by
 * matching zero rows, not by raising an error — this previously reported
 * `{ ok: true }` even when a Coordinator/Staff attempt silently deleted
 * nothing. `.select("id")` on the delete surfaces which row actually
 * matched, same fix shape already shipped for contracts/packages/playbooks.
 */
export async function deleteLineItem(
  client: DbClient,
  venueId: string,
  itemId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data: item } = await client.from("payment_line_items")
    .select("status").eq("id", itemId).eq("venue_id", venueId).maybeSingle<{ status: string }>();
  if (item?.status === "paid") {
    return { ok: false, message: "This payment has already been collected and can't be deleted. Cancel it instead if it needs to be removed from the schedule." };
  }
  const { data, error } = await client.from("payment_line_items").delete().eq("id", itemId).eq("venue_id", venueId).select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    return { ok: false, message: "Only an Owner or Manager can delete a payment." };
  }
  return { ok: true };
}

export async function deleteSchedule(
  client: DbClient,
  venueId: string,
  scheduleId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data: paidItems } = await client.from("payment_line_items")
    .select("id").eq("schedule_id", scheduleId).eq("venue_id", venueId).eq("status", "paid").limit(1);
  if (paidItems && paidItems.length > 0) {
    return { ok: false, message: "This schedule has at least one collected payment and can't be deleted, to preserve the financial record." };
  }
  const { data, error } = await client.from("payment_schedules").delete().eq("id", scheduleId).eq("venue_id", venueId).select("id");
  if (error) throw error;
  if (!data || data.length === 0) {
    return { ok: false, message: "Only an Owner or Manager can delete a payment schedule." };
  }
  return { ok: true };
}

export async function insertPaymentActivity(client: DbClient, venueId: string, scheduleId: string, type: string, title: string, description?: string): Promise<void> {
  const { error } = await client.from("payment_activities")
    .insert({ venue_id: venueId, schedule_id: scheduleId, type, title, description: description ?? null });
  if (error) throw error;
}
