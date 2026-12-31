/**
 * Payments application service. Server-only.
 */
import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import { triggerAutoComplete } from "@/lib/playbooks/service";
import {
  createInvoice,
  addLineItem as addInvoiceLineItem,
  getInvoice,
  updateInvoiceStatus,
} from "@/lib/invoices/service";
import * as repo from "@/lib/payments/repository";
import { feeReturnedWithRefund, roundMoney } from "@/lib/payments/collectible";
import { computePaymentsReadiness } from "@/lib/readiness/compute";
import type { Invoice } from "@/lib/invoices/types";
import {
  type AdjustableDraftLine,
  previewAdjustRemainingPlan,
} from "@/lib/payments/adjust-remaining-plan";
import {
  computeTotalPaid,
  deriveScheduleStatus,
  paymentPlanBalance,
  isInstallmentOverdue,
  refundActivityTitle,
  paymentPlanOverview,
  SCHEDULE_PRESETS,
} from "@/lib/payments/constants";
import {
  bindFinalPaymentTaskToLine,
  celebrateFinalPaymentObligationIfNeeded,
  completeFinalPaymentTasksBoundToLine,
} from "@/lib/payments/final-payment-obligation";
import { allocatePresetAmounts, resolvePresetItemDueDate } from "@/lib/payments/starters";
import {
  cancelRemindersForPaymentLineItem,
  createRemindersForPaymentLineItem,
  getReminderCadence,
} from "@/lib/notifications/obligations";
import type {
  AddLineItemResult,
  CreateRetainerResult,
  CreateScheduleResult,
  LineItemInput,
  MarkPaidInput,
  PaymentActionResult,
  PaymentLineItem,
  PaymentObligationKind,
  PaymentScheduleSummary,
  PaymentScheduleWithDetails,
  ScheduleInput,
} from "@/lib/payments/types";
import {
  validateLineItemInput,
  validateMarkPaidInput,
  validateScheduleInput,
} from "@/lib/payments/validation";
import {
  installmentRemainingAmount,
  selectCurrentUnpaidInstallment,
} from "@/lib/payments/manual-installment";
import { getCurrentUserRole, getCurrentVenue } from "@/lib/venue/service";
import { getVenueTimezone, venueToday } from "@/lib/venue/timezone";
import { recordEngagementEvent } from "@/lib/activation/service";
import { enqueueQuickBooksSync } from "@/lib/quickbooks/queue";
import type { OfflinePaymentRecordResult } from "@/lib/payments/types";

async function withVenue<T>(
  fn: (supabase: Awaited<ReturnType<typeof createClient>>, venueId: string) => Promise<T>,
): Promise<T | PaymentActionResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Session expired." };
  return fn(supabase, venue.id);
}

// ---- read -------------------------------------------------------------------

export async function getPaymentSchedules(): Promise<PaymentScheduleSummary[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();
  // Auto-mark overdue items
  await supabase.rpc("mark_overdue_payments", { p_venue_id: venue.id });
  const [schedules, allItems] = await Promise.all([
    repo.getSchedules(supabase, venue.id),
    repo.getAllLineItems(supabase, venue.id),
  ]);
  const today = venueToday(venue.timezone);
  return schedules.map((s) => {
    const items = allItems.filter((i) => i.scheduleId === s.id);
    const totalPaid = computeTotalPaid(items);
    const overdueCount = items.filter((i) => isInstallmentOverdue(i, s.invoiceStatus, today)).length;
    return {
      ...s,
      totalPaid,
      balance: s.invoiceStatus === "void" ? 0 : paymentPlanBalance(s.totalAmount, totalPaid, s.invoiceBalanceDue),
      overdueCount: s.invoiceStatus === "void" || s.invoiceStatus === "draft" ? 0 : overdueCount,
      refundedCount: items.filter((i) => i.status === "refunded").length,
      partiallyRefundedCount: items.filter((i) => i.status === "partially_refunded").length,
      pendingCount: items.filter((i) => i.status === "pending").length,
      scheduleStatus: deriveScheduleStatus(items, s.invoiceStatus, today),
      overpaid: s.invoiceStatus === "void" ? 0 : Math.max(0, Math.round((totalPaid - s.totalAmount) * 100) / 100),
    } as PaymentScheduleSummary;
  });
}

export async function getPaymentSchedule(id: string): Promise<PaymentScheduleWithDetails | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  const supabase = await createClient();
  // Auto-mark overdue items for this venue before fetching
  await supabase.rpc("mark_overdue_payments", { p_venue_id: venue.id });
  return repo.getSchedule(supabase, venue.id, id, venueToday(venue.timezone));
}

/** Upcoming payments across all schedules — for the dashboard. */
export async function getUpcomingPayments(daysAhead = 30): Promise<PaymentLineItem[]> {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();
  const today = venueToday(venue.timezone);
  const future = new Date(`${today}T12:00:00Z`);
  future.setUTCDate(future.getUTCDate() + daysAhead);
  const futureIso = future.toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from("payment_line_items")
    .select("*")
    .eq("venue_id", venue.id)
    .eq("status", "pending")
    .gte("due_date", today)
    .lte("due_date", futureIso)
    .order("due_date", { ascending: true })
    .limit(10);
  if (error) return [];
  // We'll map them — this is for the dashboard so we need the light type
  return (data as Parameters<typeof repo.getAllLineItems>[0] extends any ? any[] : never[]).map((r: any) => ({
    id: r.id, venueId: r.venue_id, scheduleId: r.schedule_id, label: r.label,
    amount: Number(r.amount), dueDate: r.due_date, status: r.status as PaymentLineItem["status"],
    obligationKind: (r.obligation_kind as PaymentLineItem["obligationKind"]) ?? null,
    paidAt: r.paid_at, paidAmount: r.paid_amount != null ? Number(r.paid_amount) : null,
    paymentMethod: r.payment_method, referenceNumber: r.reference_number,
    notes: r.notes, sortOrder: r.sort_order,
    refundedAmount: r.refunded_amount != null ? Number(r.refunded_amount) : 0,
    refundedAt: r.refunded_at ?? null, refundReason: r.refund_reason ?? null,
    quickbooksSyncStatus: r.quickbooks_sync_status ?? "not_synced",
    stripePaymentIntentId: r.stripe_payment_intent_id ?? null,
    stripeCheckoutSessionId: r.stripe_checkout_session_id ?? null,
    stripePaymentMethodType: r.stripe_payment_method_type ?? null,
    methodFeeAmount: Number(r.method_fee_amount ?? 0),
    methodFeeKind: r.method_fee_kind ?? null,
    methodFeeRefundedAmount: Number(r.method_fee_refunded_amount ?? 0),
    pendingMethodFeeAmount: Number(r.pending_method_fee_amount ?? 0),
    pendingMethodFeeKind: r.pending_method_fee_kind ?? null,
    createdAt: r.created_at, updatedAt: r.updated_at,
  }));
}

// ---- create -----------------------------------------------------------------

export type CreateScheduleBuilderLine = {
  label: string;
  amount: string;
  dueDate: string;
  obligationKind: PaymentObligationKind;
};

export async function createPaymentSchedule(
  input: ScheduleInput,
  presetId?: string,
  /** @deprecated Prefer DB event anchors from the invoice; kept for call-site compat. */
  _eventDate?: string | null,
  /** Explicit builder lines — preferred path for Payment Plan Builder commits. */
  builderLines?: CreateScheduleBuilderLine[],
): Promise<CreateScheduleResult> {
  const errors = validateScheduleInput(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const result = await withVenue(async (supabase, venueId) => {
    // Never trust a client-submitted total — always read it from the
    // invoice itself, the same discipline applied everywhere else in this
    // phase (Booking Financial Architecture Decision 5).
    const invoice = await repo.getInvoiceSummaryForSchedule(supabase, venueId, input.invoiceId);
    if (!invoice) return { ok: false, message: "Invoice not found." } as CreateScheduleResult;
    // One Payment Plan per Invoice (Booking Financial Architecture Decision 5).
    // Creating a second schedule for the same invoice duplicates portal
    // obligations; coordinators should open/regenerate the existing plan.
    const { data: existingSchedules } = await supabase.from("payment_schedules")
      .select("id").eq("invoice_id", input.invoiceId).eq("venue_id", venueId).limit(1);
    if ((existingSchedules?.length ?? 0) > 0) {
      return {
        ok: false,
        message: "A payment schedule already exists for this invoice. Open it to edit or regenerate instead of creating another.",
      } as CreateScheduleResult;
    }
    // Draft EO-linked invoices store total=0 until freeze-on-send; getInvoice
    // projects billable Event Order lines — same total the Invoice UI and
    // Payment Plan Builder display. Never reconcile against the stale 0 row.
    const projected = await getInvoice(input.invoiceId);
    const totalAmount = projected?.total ?? invoice.total;
    const eventDate = invoice.eventDate;
    const bookingDate = invoice.bookedAt;
    const venueForTz = await getCurrentVenue();
    const today = venueForTz
      ? venueToday(venueForTz.timezone)
      : new Date().toISOString().slice(0, 10);

    const hasBuilderLines = Array.isArray(builderLines) && builderLines.length > 0;
    if (hasBuilderLines) {
      const parsed = builderLines.map((l) => ({
        ...l,
        amountNum: parseFloat(String(l.amount).replace(/[$,]/g, "")),
      }));
      if (parsed.some((l) => !(l.amountNum > 0) || !l.label.trim())) {
        return {
          ok: false,
          message: "Each payment needs a name and an amount greater than zero.",
        } as CreateScheduleResult;
      }
      const scheduled = Math.round(parsed.reduce((s, l) => s + l.amountNum, 0) * 100) / 100;
      if (Math.abs(scheduled - totalAmount) > 0.005) {
        return {
          ok: false,
          message: `Payment schedule total (${scheduled}) must equal the invoice total (${totalAmount}).`,
        } as CreateScheduleResult;
      }
      for (const line of parsed) {
        const kind = line.obligationKind;
        if (!kind || !["deposit", "installment", "final", "other"].includes(kind)) {
          return { ok: false, message: "Each payment needs a valid payment type." } as CreateScheduleResult;
        }
      }
    } else {
      const needsBookingDate = Boolean(
        presetId
        && presetId !== "custom"
        && SCHEDULE_PRESETS.find((p) => p.id === presetId)?.items.some(
          (i) => i.timing.type === "at_booking" || i.timing.type === "after_booking",
        ),
      );
      // Never invent booked_at from schedule-create day — that is not a booking occurrence.
      if (needsBookingDate && !bookingDate) {
        return {
          ok: false,
          message: "This payment plan includes a payment due at booking. Add the booking date on the Event to continue.",
        } as CreateScheduleResult;
      }
    }

    const scheduleId = await repo.insertSchedule(supabase, venueId, {
      title: input.title, clientId: invoice.clientId, eventId: invoice.eventId,
      totalAmount, notes: input.notes, invoiceId: input.invoiceId,
    });

    if (hasBuilderLines && builderLines) {
      for (let i = 0; i < builderLines.length; i++) {
        const line = builderLines[i];
        const item = await repo.insertLineItem(supabase, venueId, scheduleId, {
          label: line.label.trim(),
          amount: line.amount,
          dueDate: line.dueDate,
          obligationKind: line.obligationKind,
        }, i);
        await bindFinalPaymentTaskToLine(
          supabase, venueId, invoice.eventId, item.id, line.obligationKind,
        );
        if (line.dueDate) {
          const cadence = await getReminderCadence();
          await createRemindersForPaymentLineItem(supabase, venueId, item.id, line.dueDate, cadence);
        }
      }
    } else if (presetId && presetId !== "custom") {
      // Apply preset line items with authoritative obligation_kind (never from label later).
      const preset = SCHEDULE_PRESETS.find((p) => p.id === presetId);
      if (preset) {
        const amounts = allocatePresetAmounts(totalAmount, preset.items);
        for (let i = 0; i < preset.items.length; i++) {
          const pi = preset.items[i];
          const amt = amounts[i] ?? 0;
          const dueDate = resolvePresetItemDueDate(pi, {
            eventDate,
            bookingDate,
            today,
          }) ?? undefined;
          const item = await repo.insertLineItem(supabase, venueId, scheduleId, {
            label: pi.label, amount: String(amt), dueDate: dueDate ?? "",
            obligationKind: pi.obligationKind,
          }, i);
          await bindFinalPaymentTaskToLine(
            supabase, venueId, invoice.eventId, item.id, pi.obligationKind,
          );
          if (dueDate) {
            const cadence = await getReminderCadence();
            await createRemindersForPaymentLineItem(supabase, venueId, item.id, dueDate, cadence);
          }
        }
      }
    }
    await repo.insertPaymentActivity(supabase, venueId, scheduleId, "schedule_created", "Payment schedule created");
    return { ok: true, scheduleId } as CreateScheduleResult;
  });
  return result as CreateScheduleResult;
}

export type CreateRetainerDeps = {
  findRecoverable: (clientId: string, eventId: string, amount: number) => Promise<{
    invoiceId: string;
    scheduleId: string;
  } | null>;
  createInvoice: typeof createInvoice;
  addInvoiceLineItem: typeof addInvoiceLineItem;
  createPaymentSchedule: typeof createPaymentSchedule;
  addLineItem: typeof addLineItem;
  compensate: (invoiceId: string, scheduleId: string | null) => Promise<void>;
  today: string;
};

/**
 * Injectable retainer create — fail-after-invoice / fail-after-schedule safe.
 *
 * When `appliesToBalance` is false (venue booking-retainer prefs), the invoice
 * and schedule use booking_retainer labeling. That money does not reduce the
 * rental package balance (separate invoice). Paid retainer still satisfies the
 * Reports “deposit paid” gate via a paid schedule line.
 */
export async function runCreateRetainerInvoiceAndSchedule(
  input: {
    clientId: string;
    eventId: string;
    amount: string;
    dueDate?: string;
    /** Default true — deposit toward rental. False = booking retainer. */
    appliesToBalance?: boolean;
    /** Optional venue copy stored on invoice notes. */
    retainerCopy?: string | null;
  },
  deps: CreateRetainerDeps,
): Promise<CreateRetainerResult> {
  const amount = parseFloat(input.amount.replace(/[$,]/g, ""));
  if (!(amount > 0)) return { ok: false, message: "Enter a valid retainer amount." };
  const dueDate = (input.dueDate?.trim() || deps.today);
  const appliesToBalance = input.appliesToBalance !== false;
  const label = appliesToBalance ? "Deposit" : "Booking retainer";
  const obligationKind = appliesToBalance ? "deposit" : "booking_retainer";
  const notes = input.retainerCopy?.trim() || "";

  const recovered = await deps.findRecoverable(input.clientId, input.eventId, amount);
  if (recovered) {
    return { ok: true, invoiceId: recovered.invoiceId, scheduleId: recovered.scheduleId };
  }

  let invoiceId: string | null = null;
  let scheduleId: string | null = null;

  try {
    const invoiceResult = await deps.createInvoice({
      clientId: input.clientId, eventId: input.eventId, notes, dueDate,
    });
    if (!invoiceResult.ok) {
      return { ok: false, message: invoiceResult.message ?? "Could not create the invoice." };
    }
    invoiceId = invoiceResult.invoiceId;

    const lineResult = await deps.addInvoiceLineItem(invoiceId, {
      type: appliesToBalance ? "item" : "fee",
      description: label,
      quantity: "1",
      unitPrice: input.amount,
      packageId: "",
    });
    if (!lineResult.ok) {
      await deps.compensate(invoiceId, null);
      return { ok: false, message: lineResult.message ?? "Could not add the deposit line item." };
    }

    const scheduleResult = await deps.createPaymentSchedule({
      title: label, invoiceId, notes: "",
    }, "custom");
    if (!scheduleResult.ok) {
      await deps.compensate(invoiceId, null);
      return { ok: false, message: scheduleResult.message ?? "Could not create the payment schedule." };
    }
    scheduleId = scheduleResult.scheduleId;

    const scheduleLineResult = await deps.addLineItem(scheduleId, {
      label, amount: input.amount, dueDate,
      obligationKind,
    });
    if (!scheduleLineResult.ok) {
      await deps.compensate(invoiceId, scheduleId);
      return { ok: false, message: scheduleLineResult.message ?? "Could not add the retainer installment." };
    }

    return { ok: true, invoiceId, scheduleId };
  } catch (err) {
    if (invoiceId) await deps.compensate(invoiceId, scheduleId).catch(() => {});
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Could not create the retainer.",
    };
  }
}

async function findRecoverableRetainer(
  clientId: string,
  eventId: string,
  amount: number,
): Promise<{ invoiceId: string; scheduleId: string } | null> {
  const result = await withVenue(async (supabase, venueId) => {
    const { data: invoices } = await supabase
      .from("invoices")
      .select("id, total, status")
      .eq("venue_id", venueId)
      .eq("client_id", clientId)
      .eq("event_id", eventId)
      .eq("status", "draft")
      .order("created_at", { ascending: false })
      .limit(10);
    for (const inv of (invoices ?? []) as { id: string; total: number; status: string }[]) {
      if (Math.abs(Number(inv.total) - amount) > 0.009) continue;
      const { data: schedule } = await supabase
        .from("payment_schedules")
        .select("id")
        .eq("venue_id", venueId)
        .eq("invoice_id", inv.id)
        .limit(1)
        .maybeSingle<{ id: string }>();
      if (!schedule) continue;
      const { data: paid } = await supabase
        .from("payment_line_items")
        .select("id")
        .eq("schedule_id", schedule.id)
        .in("status", ["paid", "processing", "partially_refunded", "refunded"])
        .limit(1);
      if (paid && paid.length > 0) continue;
      return { invoiceId: inv.id, scheduleId: schedule.id };
    }
    return null;
  });
  if (result && "ok" in result && result.ok === false) return null;
  return (result as { invoiceId: string; scheduleId: string } | null) ?? null;
}

async function compensateRetainerWrites(invoiceId: string, scheduleId: string | null): Promise<void> {
  if (scheduleId) {
    await deletePaymentSchedule(scheduleId).catch(() => {});
  }
  const role = await getCurrentUserRole();
  if (role === "owner" || role === "manager") {
    await updateInvoiceStatus(invoiceId, "void").catch(() => {});
  }
}

/**
 * Booking Financial Architecture Phase 1 (docs/booking-financial-architecture-
 * roadmap.md): the "booking-confirmation moment" shortcut. A coordinator can
 * collect a deposit before Package/Event Order exist — this creates a real,
 * linked Invoice (a single "Retainer" line) and a matching one-installment
 * Payment Schedule in one action, rather than the three separate steps
 * (create invoice → add line item → create schedule) this used to take.
 * The invoice starts in draft and grows from here over the life of the
 * booking; nothing about this is a special, parallel record.
 */
export async function createRetainerInvoiceAndSchedule(input: {
  clientId: string; eventId: string; amount: string; dueDate?: string;
}): Promise<CreateRetainerResult> {
  const today = new Date().toISOString().slice(0, 10);
  const venue = await getCurrentVenue();
  const prefs = venue?.commercialBookingPrefs;
  return runCreateRetainerInvoiceAndSchedule(
    {
      ...input,
      appliesToBalance: prefs?.initialPaymentAppliesToBalance !== false,
      retainerCopy: prefs?.initialPaymentCopy ?? null,
    },
    {
      findRecoverable: findRecoverableRetainer,
      createInvoice,
      addInvoiceLineItem,
      createPaymentSchedule,
      addLineItem,
      compensate: compensateRetainerWrites,
      today,
    },
  );
}

// ---- line items -------------------------------------------------------------

const PLAN_LOCKED_MESSAGE =
  "Payments have already been requested or collected. Historical installments cannot be replaced.";

async function assertSchedulePlanEditable(scheduleId: string): Promise<PaymentActionResult | null> {
  const ctx = await scheduleInvoiceTotal(scheduleId);
  if ("ok" in ctx) {
    // Unlinked schedules remain editable (no issued invoice activity signal).
    if (
      ctx.ok === false &&
      "message" in ctx &&
      ctx.message === "This payment plan isn't linked to an invoice."
    ) {
      return null;
    }
    return ctx;
  }
  const { scheduleHasPaymentActivity } = await import("@/lib/payments/reconcile-commitment");
  if (scheduleHasPaymentActivity(ctx.schedule.lineItems, ctx.invoiceStatus)) {
    return { ok: false, message: PLAN_LOCKED_MESSAGE };
  }
  return null;
}

export async function addLineItem(scheduleId: string, input: LineItemInput): Promise<AddLineItemResult> {
  const errors = validateLineItemInput(input, { requireObligationKind: true });
  if (Object.keys(errors).length > 0) return { ok: false, errors, message: errors.obligationKind ?? errors.label };
  const locked = await assertSchedulePlanEditable(scheduleId);
  if (locked) return locked as AddLineItemResult;
  const result = await withVenue(async (supabase, venueId) => {
    // Get current max sort_order
    const { data } = await supabase.from("payment_line_items")
      .select("sort_order").eq("schedule_id", scheduleId).order("sort_order", { ascending: false }).limit(1);
    const nextSort = ((data?.[0] as any)?.sort_order ?? -1) + 1;
    const item = await repo.insertLineItem(supabase, venueId, scheduleId, input, nextSort);
    const { data: sch } = await supabase.from("payment_schedules")
      .select("event_id").eq("id", scheduleId).maybeSingle<{ event_id: string | null }>();
    await bindFinalPaymentTaskToLine(
      supabase, venueId, sch?.event_id, item.id, input.obligationKind ?? null,
    );
    if (input.dueDate) {
      const cadence = await getReminderCadence();
      await createRemindersForPaymentLineItem(supabase, venueId, item.id, input.dueDate, cadence);
    }
    return { ok: true, item } as AddLineItemResult;
  });
  return result as AddLineItemResult;
}

export async function updateLineItem_(itemId: string, scheduleId: string, input: LineItemInput): Promise<PaymentActionResult> {
  const errors = validateLineItemInput(input, { requireObligationKind: false });
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const locked = await assertSchedulePlanEditable(scheduleId);
  if (locked) return locked;
  const result = await withVenue(async (supabase, venueId) => {
    const outcome = await repo.updateLineItem(supabase, venueId, itemId, input);
    if (!outcome.ok) return { ok: false, message: outcome.message } as PaymentActionResult;
    return { ok: true } as PaymentActionResult;
  });
  return result as PaymentActionResult;
}

/**
 * List open installments for an invoice's linked schedule — for the deliberate
 * offline recording dialog. Never records money by itself.
 */
export async function listInvoiceOfflineInstallments(invoiceId: string): Promise<
  | {
      ok: true;
      scheduleId: string;
      installments: Array<{
        id: string;
        label: string;
        status: string;
        amount: number;
        paidAmount: number | null;
        remaining: number;
        dueDate: string | null;
      }>;
      defaultItemId: string | null;
    }
  | { ok: false; message: string }
> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Session expired." };
  const venueId = venue.id;

  const { data: scheduleRaw } = await supabase.from("payment_schedules")
    .select("id")
    .eq("invoice_id", invoiceId)
    .eq("venue_id", venueId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  const schedule = scheduleRaw as { id: string } | null;
  if (!schedule) {
    return { ok: false, message: "This invoice has no payment schedule to record against." };
  }
  const { data: lines } = await supabase.from("payment_line_items")
    .select("id, label, status, due_date, amount, paid_amount, stripe_payment_intent_id, sort_order")
    .eq("schedule_id", schedule.id)
    .eq("venue_id", venueId)
    .order("sort_order", { ascending: true });
  const mapped = ((lines ?? []) as Array<{
    id: string;
    label: string;
    status: string;
    due_date: string | null;
    amount: number;
    paid_amount: number | null;
    stripe_payment_intent_id: string | null;
  }>).map((l) => ({
    id: l.id,
    label: l.label,
    status: l.status,
    amount: Number(l.amount),
    paidAmount: l.paid_amount != null ? Number(l.paid_amount) : null,
    remaining: installmentRemainingAmount({
      amount: Number(l.amount),
      status: l.status,
      paidAmount: l.paid_amount,
    }),
    dueDate: l.due_date,
    stripePaymentIntentId: l.stripe_payment_intent_id,
  }));
  const { data: invoiceRaw } = await supabase.from("invoices")
    .select("balance_due")
    .eq("id", invoiceId)
    .eq("venue_id", venueId)
    .maybeSingle();
  const invoiceBalanceDue = invoiceRaw ? Number((invoiceRaw as { balance_due: number }).balance_due) : null;
  const open = mapped.filter((l) => l.remaining > 0 && !l.stripePaymentIntentId);
  const picked = selectCurrentUnpaidInstallment(
    mapped.map((l) => ({
      id: l.id,
      status: l.status,
      dueDate: l.dueDate,
      amount: l.amount,
      paidAmount: l.paidAmount,
      label: l.label,
      stripePaymentIntentId: l.stripePaymentIntentId,
    })),
  );
  return {
    ok: true,
    scheduleId: schedule.id,
    installments: open.map(({ stripePaymentIntentId: _s, ...rest }) => ({
      ...rest,
      // A credit can leave the invoice owing less than this installment.
      remaining: invoiceBalanceDue != null && invoiceBalanceDue > 0.009
        ? Math.min(rest.remaining, invoiceBalanceDue)
        : rest.remaining,
    })),
    defaultItemId: picked?.id ?? open[0]?.id ?? null,
  };
}

/**
 * Record offline payment against an EXPLICIT installment.
 * Never auto-advances to a different installment.
 */
export async function recordOfflineInstallmentPayment(input: {
  invoiceId?: string | null;
  scheduleId: string;
  itemId: string;
  paidAmount: string;
  paymentMethod: string;
  referenceNumber?: string;
  paidDate: string;
  notes?: string;
  idempotencyKey?: string;
  methodFeeAmount?: number;
  methodFeeKind?: "card" | "venmo_zelle" | null;
}): Promise<PaymentActionResult> {
  return markLineItemPaid(input.itemId, input.scheduleId, {
    paidAmount: input.paidAmount,
    paymentMethod: input.paymentMethod,
    referenceNumber: input.referenceNumber ?? "",
    paidDate: input.paidDate,
    notes: input.notes?.trim()
      ? input.notes
      : "Recorded manually (offline collection).",
    idempotencyKey: input.idempotencyKey,
    methodFeeAmount: input.methodFeeAmount,
    methodFeeKind: input.methodFeeKind,
  });
}

/**
 * @deprecated Silent one-click recording. Use recordOfflineInstallmentPayment
 * with an explicit installment selection. Kept only for compile-time callers
 * during migration — always returns an error directing to the deliberate flow.
 */
export async function recordInvoiceInstallmentReceived(
  _invoiceId: string,
): Promise<PaymentActionResult> {
  return {
    ok: false,
    message:
      "Choose the installment, amount, method, and date before recording a payment.",
  };
}

async function buildOfflineRecordSummary(
  supabase: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  scheduleId: string,
  marked: {
    amountRecorded: number;
    newStatus: "partially_paid" | "paid";
    installmentRemaining: number;
    label: string;
    alreadyRecorded?: boolean;
  },
  itemId: string,
): Promise<OfflinePaymentRecordResult> {
  const { data: schRaw } = await supabase.from("payment_schedules")
    .select("invoice_id")
    .eq("id", scheduleId)
    .eq("venue_id", venueId)
    .maybeSingle();
  const sch = schRaw as { invoice_id: string | null } | null;
  const { data: lines } = await supabase.from("payment_line_items")
    .select("status, amount, paid_amount, refunded_amount")
    .eq("schedule_id", scheduleId)
    .eq("venue_id", venueId);
  const items = ((lines ?? []) as Array<{
    status: string;
    amount: number;
    paid_amount: number | null;
    refunded_amount?: number | null;
  }>).map((l) => ({
    status: l.status as PaymentLineItem["status"],
    amount: Number(l.amount),
    paidAmount: l.paid_amount != null ? Number(l.paid_amount) : null,
    refundedAmount: l.refunded_amount != null ? Number(l.refunded_amount) : 0,
  }));
  let invoiceStatus: string | null = null;
  let invoiceBalanceDue: number | null = null;
  if (sch?.invoice_id) {
    const { data: invRaw } = await supabase.from("invoices")
      .select("status, balance_due")
      .eq("id", sch.invoice_id)
      .eq("venue_id", venueId)
      .maybeSingle();
    const inv = invRaw as { status: string; balance_due: number } | null;
    invoiceStatus = inv?.status ?? null;
    invoiceBalanceDue = inv != null ? Number(inv.balance_due) : null;
  }
  const plan = paymentPlanOverview({
    invoiceStatus,
    invoiceBalanceDue,
    items,
  });
  return {
    itemId,
    itemLabel: marked.label,
    amountRecorded: marked.amountRecorded,
    installmentStatus: marked.newStatus,
    installmentRemaining: marked.installmentRemaining,
    invoiceStatus,
    invoiceBalanceDue,
    planPaidInstallments: plan.paidInstallments,
    planTotalInstallments: plan.totalInstallments,
    planPaidAmount: plan.paidAmount,
    planRemainingAmount: invoiceBalanceDue != null
      ? Math.min(plan.remainingAmount, Math.max(0, invoiceBalanceDue))
      : plan.remainingAmount,
    alreadyRecorded: marked.alreadyRecorded,
  };
}

export async function markLineItemPaid(itemId: string, scheduleId: string, input: MarkPaidInput): Promise<PaymentActionResult> {
  const errors = validateMarkPaidInput(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const result = await withVenue(async (supabase, venueId) => {
    const { data: scheduleRow } = await supabase.from("payment_schedules")
      .select("invoice_id")
      .eq("id", scheduleId)
      .eq("venue_id", venueId)
      .maybeSingle<{ invoice_id: string | null }>();
    if (scheduleRow?.invoice_id) {
      const { data: invoiceRow } = await supabase.from("invoices")
        .select("status")
        .eq("id", scheduleRow.invoice_id)
        .eq("venue_id", venueId)
        .maybeSingle<{ status: string }>();
      const { staffCollectionBlockedMessage } = await import("@/lib/payments/collectible");
      const blocked = staffCollectionBlockedMessage(invoiceRow?.status ?? null);
      if (blocked) return { ok: false, message: blocked } as PaymentActionResult;
    }
    let paidInput = input;
    const feeAmount = Math.max(0, Number(input.methodFeeAmount ?? 0));
    if (feeAmount > 0 && scheduleRow?.invoice_id) {
      const { normalizeCommercialBookingPrefs } = await import("@/lib/booking-journey/venue-prefs");
      const { methodFeeTaxAmount } = await import("@/lib/payments/method-fees");
      const { loadInvoicePercentTaxRate } = await import("@/lib/payments/fee-tax");
      const { data: venueRow } = await supabase.from("venues")
        .select("commercial_booking_prefs")
        .eq("id", venueId)
        .maybeSingle<{ commercial_booking_prefs: unknown }>();
      const prefs = normalizeCommercialBookingPrefs(venueRow?.commercial_booking_prefs ?? null);
      const taxRate = prefs.paymentFees.feeTaxable
        ? await loadInvoicePercentTaxRate(supabase, venueId, scheduleRow.invoice_id)
        : null;
      paidInput = {
        ...input,
        methodFeeTaxAmount: methodFeeTaxAmount(feeAmount, taxRate, prefs.paymentFees.feeTaxable),
      };
    }
    const { data: openCheckout } = await supabase.from("payment_line_items")
      .select("stripe_checkout_session_id")
      .eq("id", itemId)
      .eq("venue_id", venueId)
      .maybeSingle<{ stripe_checkout_session_id: string | null }>();
    const marked = await repo.markItemPaid(supabase, venueId, itemId, paidInput, scheduleId);
    if (!marked.ok) return marked as PaymentActionResult;

    const amountRecorded = marked.amountRecorded;
    const alreadyRecorded = Boolean(marked.alreadyRecorded);

    // Reconcile always — even on idempotent retry — so UI sees current balances.
    const { data: sch } = await supabase.from("payment_schedules")
      .select("invoice_id, event_id").eq("id", scheduleId).maybeSingle<{ invoice_id: string | null; event_id: string | null }>();
    if (sch?.invoice_id) {
      await repo.reconcileInvoiceBalance(supabase, venueId, sch.invoice_id);
      if (!alreadyRecorded && amountRecorded > 0) {
        try {
          if (await closePlanOnceInvoiceIsPaid(supabase, venueId, scheduleId, sch.invoice_id)) {
            marked.newStatus = "paid";
            marked.installmentRemaining = 0;
          }
        } catch (err) {
          console.error("[payments] closing the paid plan failed", itemId, err instanceof Error ? err.message : err);
        }
      }
    }

    if (alreadyRecorded || amountRecorded <= 0) {
      const offlineRecord = await buildOfflineRecordSummary(
        supabase, venueId, scheduleId, marked, itemId,
      );
      return { ok: true, offlineRecord } as PaymentActionResult;
    }

    await cancelRemindersForPaymentLineItem(supabase, venueId, itemId);
    await repo.insertPaymentActivity(
      supabase,
      venueId,
      scheduleId,
      "payment_received",
      `Payment received: $${amountRecorded.toLocaleString()}`,
      input.paymentMethod
        ? `Via ${input.paymentMethod} · ${marked.label}`
        : marked.label,
    );
    void enqueueQuickBooksSync(venueId, "payment", itemId, { paidAmount: amountRecorded });
    try {
      const { closeOnlinePaymentForItem } = await import("@/lib/stripe/checkout");
      if (await closeOnlinePaymentForItem(venueId, openCheckout?.stripe_checkout_session_id ?? null)) {
        await repo.insertPaymentActivity(
          supabase, venueId, scheduleId, "bank_payment_canceled", "Waiting bank payment canceled",
          `${marked.label} was recorded another way, so the client's unverified bank payment was canceled.`,
        );
      }
    } catch (err) {
      // The recorded payment stands even if Stripe can't be reached.
      console.error("[payments] close online payment failed", itemId, err instanceof Error ? err.message : err);
    }

    // "Pay final payment"-style Planning tasks complete themselves the
    // moment a payment actually lands — this was previously only logged as
    // an activity string, never wired (Vendor Management — Next Iteration,
    // 2026-07-10, item 4).
    // Broad: any payment still fires payment_received (Verify deposit, etc.).
    // Narrow: couple Final Payment uses payment_line_item_id binding (Option B).
    if (sch?.event_id) {
      await triggerAutoComplete(supabase, venueId, sch.event_id, "payment_received", "payment", itemId);
      await completeFinalPaymentTasksBoundToLine(supabase, venueId, itemId);
    }

    // Payment.Received → Client Automations + commercial booked stamp.
    let bookingCelebration: { clientId: string; eventId: string } | undefined;
    {
      const { data: scheduleClient } = await supabase.from("payment_schedules")
        .select("client_id, event_id").eq("id", scheduleId)
        .maybeSingle<{ client_id: string | null; event_id: string | null }>();
      const { emitPlatformEventWithClient } = await import("@/lib/platform-events/service");
      await emitPlatformEventWithClient(supabase, {
        eventType: "Payment.Received",
        sourceFeature: "payments",
        entityType: "payment_line_item",
        entityId: itemId,
        venueId,
        clientId: scheduleClient?.client_id ?? null,
        actor: { type: "staff", id: null, name: null },
        payload: { scheduleId, eventId: scheduleClient?.event_id ?? sch?.event_id ?? null },
      });
    }

    void recordEngagementEvent({
      venueId,
      eventType: "invoice.paid",
      actorType: "venue_user",
      entityType: "payment_line_item",
      entityId:  itemId,
    });

    // Final Payment obligation Luv (Impl 7) — typed final line paid once.
    // Distinct from paid-in-full final_payment_received below.
    let obligationCelebrated = false;
    if (sch?.event_id) {
      const { data: paidLine } = await supabase.from("payment_line_items")
        .select("obligation_kind").eq("id", itemId).eq("venue_id", venueId)
        .maybeSingle<{ obligation_kind: PaymentLineItem["obligationKind"] }>();
      obligationCelebrated = await celebrateFinalPaymentObligationIfNeeded(
        supabase, venueId, sch.event_id, itemId, paidLine?.obligation_kind ?? null,
      );
    }

    // Final Payment Received — Luv Experience Completion, Work Stream 3.
    // Reads computePaymentsReadiness's own "complete" status (never a
    // second, independent balance calculation) against every invoice for
    // this event; only inserts, never selects-then-decides, so the
    // luv_celebrations unique constraint is the actual "first time" check,
    // not a TS-level race-prone one.
    let celebrated = false;
    if (sch?.event_id) {
      const { data: eventInvoices } = await supabase.from("invoices")
        .select("*").eq("venue_id", venueId).eq("event_id", sch.event_id);
      const invoices = (eventInvoices ?? []) as unknown as Invoice[];
      if (invoices.length > 0 && computePaymentsReadiness(invoices).status === "complete") {
        const { data: ev } = await supabase.from("events")
          .select("client_id").eq("id", sch.event_id).maybeSingle<{ client_id: string | null }>();
        if (ev?.client_id) {
          // Plain insert, not upsert — the unique constraint on
          // (client_id, celebration_type) is the real "first time" check;
          // a 23505 (unique_violation) here means it already fired, which
          // is the expected, non-error outcome on every payment after the
          // first that completes this event.
          const { error: celebrationError } = await supabase.from("luv_celebrations")
            .insert({ venue_id: venueId, client_id: ev.client_id, event_id: sch.event_id, celebration_type: "final_payment_received", entity_id: sch.invoice_id });
          celebrated = !celebrationError;
        }
      }
    }

    const offlineRecord = await buildOfflineRecordSummary(
      supabase, venueId, scheduleId, marked, itemId,
    );
    return { ok: true, celebrated, obligationCelebrated, bookingCelebration, offlineRecord } as PaymentActionResult;
  });
  return result as PaymentActionResult;
}

/**
 * TR-M3: refunds are Owner-only per docs/permissions-model-proposal.md — the
 * one financial action with real potential for abuse and no operational
 * urgency the way "mark paid" has. Manager gets every other financial
 * mutation but not this one.
 */
export async function refundLineItem_(
  itemId: string,
  scheduleId: string,
  refundAmount: number,
  reason?: string,
  /** False when the refunded money is not owed again: the invoice is credited instead. */
  stillOwed = true,
): Promise<PaymentActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const { requireCapability } = await import("@/lib/authorization/membership");
    const gate = await requireCapability(
      "payments.refund",
      "You do not have permission to issue refunds.",
    );
    if (!gate.ok) {
      return { ok: false, message: gate.error } as PaymentActionResult;
    }

    // Stripe Connect (Sprint 4): a payment collected through Stripe must
    // actually be refunded through Stripe's API first — no optimistic
    // local ledger change before Stripe confirms (docs/venue-payment-
    // processing-architecture.md §4.4). A manually-recorded payment (no
    // stripe_payment_intent_id) keeps TR-M3's original ledger-only path,
    // untouched.
    const { data: itemRow } = await supabase.from("payment_line_items")
      .select("stripe_payment_intent_id, paid_amount, amount, refunded_amount, method_fee_kind, method_fee_amount, method_fee_refunded_amount, method_fee_tax_amount, method_fee_tax_refunded_amount, status, due_date")
      .eq("id", itemId).eq("venue_id", venueId)
      .maybeSingle<{
        stripe_payment_intent_id: string | null;
        paid_amount: number | null;
        amount: number;
        refunded_amount: number | null;
        method_fee_kind: string | null;
        method_fee_amount: number | null;
        method_fee_refunded_amount: number | null;
        method_fee_tax_amount: number | null;
        method_fee_tax_refunded_amount: number | null;
        status: string;
        due_date: string | null;
      }>();
    if (!itemRow) return { ok: false, message: "Payment not found." } as PaymentActionResult;

    const collected = itemRow.paid_amount != null ? Number(itemRow.paid_amount) : Number(itemRow.amount);
    const alreadyRefunded = Number(itemRow.refunded_amount ?? 0);
    const feeReturned = feeReturnedWithRefund({
      collected,
      refundedTotal: alreadyRefunded + refundAmount,
      fee: Number(itemRow.method_fee_amount ?? 0),
      feeRefunded: Number(itemRow.method_fee_refunded_amount ?? 0),
      feeTax: Number(itemRow.method_fee_tax_amount ?? 0),
      feeTaxRefunded: Number(itemRow.method_fee_tax_refunded_amount ?? 0),
    });
    const stripeRefundTotal = roundMoney(refundAmount + feeReturned.fee + feeReturned.feeTax);

    // Read before any money moves, so nothing can fail between Stripe and the ledger.
    const { data: sch } = await supabase.from("payment_schedules")
      .select("invoice_id").eq("id", scheduleId).maybeSingle<{ invoice_id: string | null }>();
    const invoices = await import("@/lib/invoices/repository");
    const invoiceBefore = sch?.invoice_id && !stillOwed
      ? await invoices.getInvoice(supabase, venueId, sch.invoice_id)
      : null;

    if (itemRow.stripe_payment_intent_id) {
      const { data: v } = await supabase.from("venues").select("stripe_account_id").eq("id", venueId)
        .maybeSingle<{ stripe_account_id: string | null }>();
      if (!v?.stripe_account_id) return { ok: false, message: "Your Stripe account is no longer connected." } as PaymentActionResult;
      const { refundStripePayment } = await import("@/lib/stripe/refunds");
      const stripeResult = await refundStripePayment(
        v.stripe_account_id,
        itemRow.stripe_payment_intent_id,
        stripeRefundTotal,
      );
      if (!stripeResult.ok) return { ok: false, message: stripeResult.message } as PaymentActionResult;
    }

    const outcome = await repo.refundLineItem(supabase, venueId, itemId, refundAmount, reason);
    if (!outcome.ok) return { ok: false, message: outcome.message } as PaymentActionResult;

    await repo.insertPaymentActivity(supabase, venueId, scheduleId,
      outcome.newStatus === "refunded" ? "refunded" : "partially_refunded",
      refundActivityTitle(outcome),
      reason?.trim() || undefined);
    // Payload uses cumulative refunded total so successive partials enqueue
    // distinct work; syncRefund still reads the latest ledger at dispatch.
    void enqueueQuickBooksSync(venueId, "refund", itemId, {
      refundedAmount: outcome.newRefundedTotal,
      paidAmount: outcome.paidAmount,
      reason: reason?.trim() || null,
    });

    if (sch?.invoice_id) {
      await repo.reconcileInvoiceBalance(supabase, venueId, sch.invoice_id);
      if (!stillOwed) {
        const after = await invoices.getInvoice(supabase, venueId, sch.invoice_id);
        // Only the balance this refund reopened. A refund of an overpayment reopens nothing.
        const reopened = invoiceBefore && after && after.status !== "void"
          ? Math.round((after.balanceDue - invoiceBefore.balanceDue) * 100) / 100
          : 0;
        if (reopened > 0) {
          const { applyPostPaymentCredit } = await import("@/lib/invoices/service");
          const credit = await applyPostPaymentCredit(sch.invoice_id, {
            amount: reopened,
            description: "Refund credit",
          }).catch(() => ({ ok: false as const }));
          if (!credit.ok) {
            // The money has already gone back. Leave the plan alone so nothing
            // comes due while staff finish the credit.
            return {
              ok: true,
              warning: `The refund went through, but the invoice wasn't credited. Open the invoice and choose Apply credit for $${reopened.toFixed(2)}.`,
            } as PaymentActionResult;
          }
        }
      }
      const { refundReopenedDueDate } = await import("@/lib/invoices/issued-revision");
      const { venueToday } = await import("@/lib/venue/timezone");
      const today = venueToday(await getVenueTimezone(supabase, venueId));
      await alignIssuedInvoicePaymentPlan(
        supabase,
        venueId,
        sch.invoice_id,
        stillOwed ? refundReopenedDueDate(itemRow.due_date, today) : null,
      );
    }

    return { ok: true } as PaymentActionResult;
  });
  return result as PaymentActionResult;
}

/**
 * A credit can leave a plan asking for more than the invoice. When a payment
 * then settles the invoice, close whatever installments are still open so
 * nobody is asked for that money again.
 */
export async function closePlanOnceInvoiceIsPaid(
  supabase: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  scheduleId: string,
  invoiceId: string,
): Promise<boolean> {
  const { data: open } = await supabase.from("payment_line_items")
    .select("status")
    .eq("venue_id", venueId)
    .eq("schedule_id", scheduleId)
    .in("status", ["pending", "overdue", "partially_paid", "processing"])
    .gt("amount", 0);
  const lines = (open ?? []) as { status: string }[];
  // A bank payment still in flight is left for Stripe to finish.
  if (lines.length === 0 || lines.some((line) => line.status === "processing")) return false;
  const { data: invoice } = await supabase.from("invoices")
    .select("status, balance_due")
    .eq("id", invoiceId)
    .eq("venue_id", venueId)
    .maybeSingle<{ status: string; balance_due: number }>();
  if (invoice?.status !== "paid" || Number(invoice.balance_due) > 0.009) return false;
  await alignIssuedInvoicePaymentPlan(supabase, venueId, invoiceId);
  return true;
}

/**
 * After an issued invoice total changes, keep unpaid installments equal to
 * the balance still owed. Paid receipts are not rewritten. A zero balance
 * sets unpaid amounts to zero so nothing further is collected. Does not send.
 */
export async function alignIssuedInvoicePaymentPlan(
  supabase: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  invoiceId: string,
  increaseDueDate?: string | null,
): Promise<void> {
  const { planIssuedRevisionAlignment, remainingBalanceDueDate, refundReopenedDueDate } = await import("@/lib/invoices/issued-revision");
  const { computeInvoiceBalanceDue } = await import("@/lib/payments/invoice-balance");
  const { getInvoice: getInvoiceRow } = await import("@/lib/invoices/repository");
  const invoice = await getInvoiceRow(supabase, venueId, invoiceId);
  if (!invoice || invoice.status === "draft" || invoice.status === "void") return;

  const { data: scheduleRow } = await supabase.from("payment_schedules")
    .select("id")
    .eq("venue_id", venueId)
    .eq("invoice_id", invoiceId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string }>();
  if (!scheduleRow) return;

  const schedule = await repo.getSchedule(supabase, venueId, scheduleRow.id);
  if (!schedule) return;
  if (schedule.lineItems.some((line) => line.status === "processing")) return;

  const balanceDue = computeInvoiceBalanceDue(invoice.total, schedule.lineItems);
  const todayForRefund = increaseDueDate
    ? venueToday(await getVenueTimezone(supabase, venueId))
    : null;
  const reopenedDueDate = increaseDueDate && todayForRefund
    ? refundReopenedDueDate(increaseDueDate, todayForRefund)
    : null;
  const alignment = planIssuedRevisionAlignment({
    balanceDue,
    increaseDueDate: reopenedDueDate,
    lines: schedule.lineItems.map((line) => ({
      id: line.id,
      label: line.label,
      amount: line.amount,
      paidAmount: line.paidAmount ?? null,
      status: line.status,
      dueDate: line.dueDate,
    })),
  });

  for (const itemId of alignment.closePartialIds) {
    const line = schedule.lineItems.find((item) => item.id === itemId);
    if (!line || line.status !== "partially_paid") continue;
    const paid = Number(line.paidAmount ?? 0);
    const outcome = await repo.updateLineItem(supabase, venueId, line.id, {
      label: line.label,
      amount: String(paid),
      dueDate: line.dueDate ?? "",
      obligationKind: line.obligationKind ?? undefined,
    });
    if (!outcome.ok) continue;
    await supabase.from("payment_line_items")
      .update({ status: "paid" })
      .eq("id", line.id)
      .eq("venue_id", venueId);
    await cancelRemindersForPaymentLineItem(supabase, venueId, line.id);
  }

  for (const update of alignment.amountUpdates) {
    const line = schedule.lineItems.find((item) => item.id === update.id);
    if (!line) continue;
    const outcome = await repo.updateLineItem(supabase, venueId, line.id, {
      label: line.label,
      amount: String(update.amount),
      dueDate: line.dueDate ?? "",
      obligationKind: line.obligationKind ?? undefined,
    });
    if (!outcome.ok) continue;
    if (update.amount <= 0.009) {
      await cancelRemindersForPaymentLineItem(supabase, venueId, line.id);
    } else if (line.dueDate) {
      const cadence = await getReminderCadence();
      await createRemindersForPaymentLineItem(supabase, venueId, line.id, line.dueDate, cadence);
    }
  }

  if (alignment.addAmount != null && alignment.addAmount > 0.009) {
    const { data: maxSort } = await supabase.from("payment_line_items")
      .select("sort_order")
      .eq("schedule_id", schedule.id)
      .order("sort_order", { ascending: false })
      .limit(1);
    const nextSort = ((maxSort?.[0] as { sort_order?: number } | undefined)?.sort_order ?? -1) + 1;
    const today = todayForRefund ?? venueToday(await getVenueTimezone(supabase, venueId));
    const dueDate = reopenedDueDate ?? remainingBalanceDueDate(schedule.lineItems, today);
    const item = await repo.insertLineItem(supabase, venueId, schedule.id, {
      label: "Remaining balance",
      amount: String(alignment.addAmount),
      dueDate,
      obligationKind: "final",
    }, nextSort);
    const cadence = await getReminderCadence();
    await createRemindersForPaymentLineItem(supabase, venueId, item.id, dueDate, cadence);
  }

  // Match regenerate / remaining-plan adjust: schedule total tracks the invoice
  // commitment, not the sum of historical face amounts (refunds leave face
  // amounts unchanged, so summing faces can falsely reopen "needs review").
  await repo.updateScheduleTotalAmount(supabase, venueId, schedule.id, Number(invoice.total));
  await repo.reconcileInvoiceBalance(supabase, venueId, invoiceId);
  const { settleClosedOverpaymentCycle } = await import("@/lib/invoices/service");
  await settleClosedOverpaymentCycle(supabase, venueId, invoiceId);
}

export async function cancelLineItem_(itemId: string): Promise<PaymentActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const { data: item } = await supabase.from("payment_line_items")
      .select("id, schedule_id, label, amount, status")
      .eq("id", itemId).eq("venue_id", venueId)
      .maybeSingle<{ id: string; schedule_id: string; label: string; amount: number; status: string }>();
    if (!item) return { ok: false, message: "Payment not found." } as PaymentActionResult;
    if (item.status === "cancelled") return { ok: true } as PaymentActionResult;
    if (item.status === "paid" || item.status === "partially_refunded" || item.status === "refunded" || item.status === "processing") {
      return { ok: false, message: "Only an unpaid installment can be cancelled." } as PaymentActionResult;
    }
    const locked = await assertSchedulePlanEditable(item.schedule_id);
    if (locked) return locked as PaymentActionResult;

    await repo.cancelLineItem(supabase, venueId, itemId);
    await repo.syncScheduleTotalFromActiveLines(supabase, venueId, item.schedule_id);
    await repo.insertPaymentActivity(
      supabase, venueId, item.schedule_id, "cancelled",
      `Cancelled installment: ${item.label} ($${Number(item.amount).toLocaleString()}) — no longer owed on this payment plan.`,
    );

    const { data: sch } = await supabase.from("payment_schedules")
      .select("invoice_id").eq("id", item.schedule_id).maybeSingle<{ invoice_id: string | null }>();
    if (sch?.invoice_id) {
      const { data: inv } = await supabase.from("invoices").select("total")
        .eq("id", sch.invoice_id).eq("venue_id", venueId).maybeSingle<{ total: number }>();
      if (inv) {
        // Cancel intentionally lowers the active plan below contracted total —
        // acknowledge so Needs Review does not treat this as an unresolved drift.
        await repo.setAcknowledgedInvoiceTotal(supabase, venueId, item.schedule_id, Number(inv.total));
      }
      await repo.reconcileInvoiceBalance(supabase, venueId, sch.invoice_id);
    }

    return { ok: true } as PaymentActionResult;
  });
  return result as PaymentActionResult;
}

export async function deleteLineItem_(itemId: string): Promise<PaymentActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const role = await getCurrentUserRole();
    if (role !== "owner" && role !== "manager") {
      return { ok: false, message: "Only an Owner or Manager can delete a payment line item." } as PaymentActionResult;
    }
    const outcome = await repo.deleteLineItem(supabase, venueId, itemId);
    if (!outcome.ok) return { ok: false, message: outcome.message } as PaymentActionResult;
    return { ok: true } as PaymentActionResult;
  });
  return result as PaymentActionResult;
}

export async function deletePaymentSchedule(scheduleId: string): Promise<PaymentActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const role = await getCurrentUserRole();
    if (role !== "owner" && role !== "manager") {
      return { ok: false, message: "Only an Owner or Manager can delete a payment schedule." } as PaymentActionResult;
    }
    const outcome = await repo.deleteSchedule(supabase, venueId, scheduleId);
    if (!outcome.ok) return { ok: false, message: outcome.message } as PaymentActionResult;
    return { ok: true } as PaymentActionResult;
  });
  return result as PaymentActionResult;
}

// ---- Phase 3c: Payment Plan review resolutions -------------------------------
//
// "Payment Plans should NEVER update automatically. Surface a clear Needs
// Review state. Let the coordinator explicitly choose." Every function below
// requires the schedule to actually be linked to an Invoice — a Payment Plan
// with nothing to compare against is never "Needs Review," it just has
// nothing to check.

async function scheduleInvoiceTotal(scheduleId: string): Promise<{
  schedule: PaymentScheduleWithDetails;
  invoiceTotal: number;
  invoiceStatus: string;
} | PaymentActionResult> {
  const schedule = await getPaymentSchedule(scheduleId);
  if (!schedule) return { ok: false, message: "Payment schedule not found." };
  if (!schedule.invoiceId) return { ok: false, message: "This payment plan isn't linked to an invoice." };
  const invoice = await getInvoice(schedule.invoiceId);
  if (!invoice) return { ok: false, message: "Linked invoice not found." };
  return { schedule, invoiceTotal: invoice.total, invoiceStatus: invoice.status };
}

/** "Keep Existing Schedule" — the plan is fine as-is; records which invoice total was reviewed so a later, real change still re-surfaces Needs Review. */
export async function keepExistingSchedule(scheduleId: string): Promise<PaymentActionResult> {
  const ctx = await scheduleInvoiceTotal(scheduleId);
  if ("ok" in ctx) return ctx;
  const result = await withVenue(async (supabase, venueId) => {
    await repo.setAcknowledgedInvoiceTotal(supabase, venueId, scheduleId, ctx.invoiceTotal);
    await repo.insertPaymentActivity(supabase, venueId, scheduleId, "review_kept", "Kept as-is after the invoice total changed — no change to the schedule.");
    return { ok: true } as PaymentActionResult;
  });
  return result as PaymentActionResult;
}

/** "Collect Remaining Balance Manually" — same mechanism as Keep, distinct wording: there IS a difference, it just won't be tracked as a formal installment. */
export async function collectRemainingBalanceManually(scheduleId: string): Promise<PaymentActionResult> {
  const ctx = await scheduleInvoiceTotal(scheduleId);
  if ("ok" in ctx) return ctx;
  const result = await withVenue(async (supabase, venueId) => {
    await repo.setAcknowledgedInvoiceTotal(supabase, venueId, scheduleId, ctx.invoiceTotal);
    await repo.insertPaymentActivity(supabase, venueId, scheduleId, "review_collect_manually", "The difference will be collected outside this formal schedule.");
    return { ok: true } as PaymentActionResult;
  });
  return result as PaymentActionResult;
}

/**
 * "Regenerate Schedule" — replaces only the installments that haven't
 * happened yet. Whatever's already been collected (or refunded, or
 * explicitly cancelled) is a real, permanent decision and is never
 * touched; the new pending installments are computed from what's actually
 * still owed (the new total minus what's already been collected), split
 * per the coordinator's chosen preset — the same math createPaymentSchedule
 * already uses, applied to the remaining balance instead of the full total.
 */
export async function regeneratePaymentSchedule(scheduleId: string, presetId: string): Promise<PaymentActionResult> {
  const ctx = await scheduleInvoiceTotal(scheduleId);
  if ("ok" in ctx) return ctx;
  const { schedule, invoiceTotal } = ctx;
  const result = await withVenue(async (supabase, venueId) => {
    const alreadyCollected = computeTotalPaid(schedule.lineItems);

    const preset = SCHEDULE_PRESETS.find((p) => p.id === presetId);
    if (preset && preset.items.length > 0) {
      const needsBookingDate = preset.items.some(
        (i) => i.timing.type === "at_booking" || i.timing.type === "after_booking",
      );
      // Never invent booked_at from regenerate day — not a booking occurrence.
      if (needsBookingDate && !schedule.bookedAt) {
        return {
          ok: false,
          message: "This payment plan includes a payment due at booking. Add the booking date on the Event to continue.",
        } as PaymentActionResult;
      }
    }

    const { planRegeneratedLines } = await import("@/lib/payments/regenerate-plan");
    const newLines = planRegeneratedLines({
      presetItems: preset?.items ?? [],
      invoiceTotal,
      alreadyCollected,
      existing: schedule.lineItems,
      eventDate: schedule.eventDate,
      bookingDate: schedule.bookedAt,
      today: venueToday(await getVenueTimezone(supabase, venueId)),
    });

    const split = Math.round(newLines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100;
    await repo.deleteUnresolvedLineItems(supabase, venueId, scheduleId);

    for (const line of newLines) {
      const item = await repo.insertLineItem(supabase, venueId, scheduleId, {
        label: line.label, amount: String(line.amount), dueDate: line.dueDate ?? "",
        obligationKind: line.obligationKind,
      }, line.sortOrder);
      // Deleted pending finals SET NULL task bindings; rebind unbound Final tasks.
      await bindFinalPaymentTaskToLine(
        supabase, venueId, schedule.eventId, item.id, line.obligationKind,
      );
    }
    await repo.updateScheduleTotalAmount(supabase, venueId, scheduleId, invoiceTotal);
    await repo.insertPaymentActivity(supabase, venueId, scheduleId, "review_regenerated",
      `Schedule regenerated for the new total — ${alreadyCollected > 0 ? `remaining balance of $${split.toLocaleString()} split across new installments.` : "new installments created."}`);
    return { ok: true } as PaymentActionResult;
  });
  return result as PaymentActionResult;
}

/** "Add Additional Installment" — the surgical option: one new pending installment, then the schedule's total is set to match the invoice exactly (it now genuinely does). */
export async function addReviewInstallment(scheduleId: string, input: LineItemInput): Promise<AddLineItemResult> {
  const ctx = await scheduleInvoiceTotal(scheduleId);
  if ("ok" in ctx) return ctx as AddLineItemResult;
  const addResult = await addLineItem(scheduleId, input);
  if (!addResult.ok) return addResult;
  const result = await withVenue(async (supabase, venueId) => {
    await repo.updateScheduleTotalAmount(supabase, venueId, scheduleId, ctx.invoiceTotal);
    await repo.insertPaymentActivity(supabase, venueId, scheduleId, "review_installment_added", `Additional installment added to match the invoice's new total: ${input.label.trim()}`);
    return { ok: true, item: addResult.item } as AddLineItemResult;
  });
  return result as AddLineItemResult;
}

export type ReplaceScheduleLinesInput = {
  label: string;
  amount: string;
  dueDate: string;
  obligationKind: PaymentObligationKind;
};

/**
 * Replace pending lines on a schedule with builder output.
 * Refuses if any payment has been requested or collected.
 */
export async function replacePendingScheduleLines(
  scheduleId: string,
  lines: ReplaceScheduleLinesInput[],
): Promise<PaymentActionResult> {
  const ctx = await scheduleInvoiceTotal(scheduleId);
  if ("ok" in ctx) return ctx;
  const { schedule, invoiceTotal, invoiceStatus } = ctx;
  const { scheduleHasPaymentActivity, planTotalsReconcile, roundMoney } =
    await import("@/lib/payments/reconcile-commitment");
  if (scheduleHasPaymentActivity(schedule.lineItems, invoiceStatus)) {
    return { ok: false, message: "Payments have already been requested or collected. Historical installments cannot be replaced." };
  }
  const scheduled = roundMoney(lines.reduce((s, l) => s + (parseFloat(l.amount.replace(/[$,]/g, "")) || 0), 0));
  if (!planTotalsReconcile(scheduled, invoiceTotal)) {
    return { ok: false, message: "Payment schedule must reconcile to the current booking commitment before saving." };
  }
  const result = await withVenue(async (supabase, venueId) => {
    await repo.deleteUnresolvedLineItems(supabase, venueId, scheduleId);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      await repo.insertLineItem(supabase, venueId, scheduleId, {
        label: line.label,
        amount: line.amount,
        dueDate: line.dueDate,
        obligationKind: line.obligationKind,
      }, i);
    }
    await repo.updateScheduleTotalAmount(supabase, venueId, scheduleId, invoiceTotal);
    await repo.setAcknowledgedInvoiceTotal(supabase, venueId, scheduleId, invoiceTotal);
    await repo.insertPaymentActivity(
      supabase, venueId, scheduleId, "schedule_rebuilt",
      "Payment plan updated to match the current booking commitment.",
    );
    return { ok: true } as PaymentActionResult;
  });
  return result as PaymentActionResult;
}

/**
 * After an invoice line/commitment change: auto-recalc safe presets, or
 * leave a visible needs-review mismatch. Never mutates requested/paid lines.
 */
export async function syncPaymentPlanToInvoiceCommitment(invoiceId: string): Promise<void> {
  const { classifyCommitmentReconcile, recalculateLineAmounts, scheduleHasPaymentActivity } =
    await import("@/lib/payments/reconcile-commitment");
  await withVenue(async (supabase, venueId) => {
    const invoice = await repo.getInvoiceSummaryForSchedule(supabase, venueId, invoiceId);
    if (!invoice) return { ok: true } as PaymentActionResult;
    const projected = await getInvoice(invoiceId);
    const commitmentTotal = projected?.total ?? invoice.total;
    const { data: scheduleRow } = await supabase.from("payment_schedules")
      .select("id")
      .eq("venue_id", venueId)
      .eq("invoice_id", invoiceId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (!scheduleRow) return { ok: true } as PaymentActionResult;
    const schedule = await repo.getSchedule(supabase, venueId, scheduleRow.id);
    if (!schedule) return { ok: true } as PaymentActionResult;

    const pending = schedule.lineItems.filter((l) => l.status === "pending" || l.status === "overdue");
    const lineSum = pending.reduce((s, l) => s + l.amount, 0);
    const decision = classifyCommitmentReconcile({
      scheduleTotal: lineSum,
      commitmentTotal,
      lineAmounts: pending.map((l) => l.amount),
      hasActivity: scheduleHasPaymentActivity(schedule.lineItems, invoice.status),
    });
    if (decision.kind === "current" && Math.abs(schedule.totalAmount - commitmentTotal) > 0.02) {
      await repo.updateScheduleTotalAmount(supabase, venueId, schedule.id, commitmentTotal);
      return { ok: true } as PaymentActionResult;
    }
    if (decision.kind !== "auto_recalc") return { ok: true } as PaymentActionResult;

    const nextAmounts = recalculateLineAmounts({
      previousAmounts: pending.map((l) => l.amount),
      previousTotal: decision.previousTotal,
      nextTotal: decision.nextTotal,
    });
    for (let i = 0; i < pending.length; i++) {
      const line = pending[i]!;
      await repo.updateLineItem(supabase, venueId, line.id, {
        label: line.label,
        amount: String(nextAmounts[i] ?? line.amount),
        dueDate: line.dueDate ?? "",
        obligationKind: line.obligationKind ?? undefined,
      });
    }
    await repo.updateScheduleTotalAmount(supabase, venueId, schedule.id, commitmentTotal);
    await repo.insertPaymentActivity(
      supabase, venueId, schedule.id, "schedule_recalculated",
      `Payment plan recalculated for the new commitment of ${commitmentTotal}.`,
    );
    return { ok: true } as PaymentActionResult;
  });
}

/**
 * Adjust remaining unpaid installments on an issued invoice's plan.
 * Preserves paid / refunded / cancelled / processing rows and recorded receipts.
 * Closes partially_paid shortfalls (amount → paid_amount, status → paid) so the
 * outstanding balance can be redistributed without inventing collections.
 */
export async function adjustRemainingPaymentPlan(
  scheduleId: string,
  proposedRemaining: AdjustableDraftLine[],
): Promise<PaymentActionResult & { preview?: ReturnType<typeof previewAdjustRemainingPlan> }> {
  const schedule = await getPaymentSchedule(scheduleId);
  if (!schedule) return { ok: false, message: "Payment schedule not found." };
  if (!schedule.invoiceId) {
    return { ok: false, message: "This payment plan isn't linked to an invoice." };
  }
  const invoice = await getInvoice(schedule.invoiceId);
  if (!invoice) return { ok: false, message: "Linked invoice not found." };
  if (invoice.status !== "sent" && invoice.status !== "partially_paid") {
    return {
      ok: false,
      message:
        invoice.status === "void"
          ? "A voided invoice's payment plan cannot be adjusted."
          : "Adjust the remaining plan only on a sent or partially paid invoice.",
    };
  }

  const preview = previewAdjustRemainingPlan({
    invoiceTotal: invoice.total,
    balanceDue: invoice.balanceDue,
    lines: schedule.lineItems,
    proposedRemaining,
  });
  if (!preview.ok) {
    return { ok: false, message: preview.message ?? "Remaining installments do not reconcile.", preview };
  }

  const result = await withVenue(async (supabase, venueId) => {
    const partialIds = schedule.lineItems
      .filter((l) => l.status === "partially_paid")
      .map((l) => l.id);
    const closed = await repo.closePartialInstallmentShortfalls(supabase, venueId, scheduleId);
    for (const itemId of partialIds) {
      await cancelRemindersForPaymentLineItem(supabase, venueId, itemId);
    }
    await repo.deleteUnresolvedLineItems(supabase, venueId, scheduleId);

    const { data: maxSort } = await supabase.from("payment_line_items")
      .select("sort_order")
      .eq("schedule_id", scheduleId)
      .order("sort_order", { ascending: false })
      .limit(1);
    let nextSort = ((maxSort?.[0] as { sort_order?: number } | undefined)?.sort_order ?? -1) + 1;

    for (const line of preview.proposedRemaining) {
      const item = await repo.insertLineItem(supabase, venueId, scheduleId, {
        label: line.label,
        amount: String(line.amount),
        dueDate: line.dueDate ?? "",
        obligationKind: line.obligationKind ?? undefined,
      }, nextSort++);
      await bindFinalPaymentTaskToLine(
        supabase, venueId, schedule.eventId, item.id, line.obligationKind,
      );
      if (line.dueDate) {
        const cadence = await getReminderCadence();
        await createRemindersForPaymentLineItem(supabase, venueId, item.id, line.dueDate, cadence);
      }
    }

    await repo.updateScheduleTotalAmount(supabase, venueId, scheduleId, invoice.total);
    await repo.setAcknowledgedInvoiceTotal(supabase, venueId, scheduleId, invoice.total);
    await repo.insertPaymentActivity(
      supabase,
      venueId,
      scheduleId,
      "remaining_plan_adjusted",
      closed > 0
        ? `Remaining payment plan adjusted. $${closed.toFixed(2)} of partial-installment shortfall redistributed. Recorded payments unchanged.`
        : `Remaining payment plan adjusted across ${preview.proposedRemaining.length} installment(s). Recorded payments unchanged.`,
    );
    return { ok: true, preview } as PaymentActionResult & { preview: typeof preview };
  });
  return result as PaymentActionResult & { preview?: typeof preview };
}

/** Load adjust preview without writing — for the venue dialog. */
export async function previewRemainingPaymentPlanAdjustment(
  scheduleId: string,
  proposedRemaining: AdjustableDraftLine[],
): Promise<
  | { ok: true; preview: ReturnType<typeof previewAdjustRemainingPlan> }
  | { ok: false; message: string; preview?: ReturnType<typeof previewAdjustRemainingPlan> }
> {
  const schedule = await getPaymentSchedule(scheduleId);
  if (!schedule) return { ok: false, message: "Payment schedule not found." };
  if (!schedule.invoiceId) {
    return { ok: false, message: "This payment plan isn't linked to an invoice." };
  }
  const invoice = await getInvoice(schedule.invoiceId);
  if (!invoice) return { ok: false, message: "Linked invoice not found." };
  const preview = previewAdjustRemainingPlan({
    invoiceTotal: invoice.total,
    balanceDue: invoice.balanceDue,
    lines: schedule.lineItems,
    proposedRemaining,
  });
  if (!preview.ok) {
    return { ok: false, message: preview.message ?? "Could not preview.", preview };
  }
  return { ok: true, preview };
}
