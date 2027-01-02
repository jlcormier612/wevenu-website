/**
 * Payment/contract reminder processing + overdue/attention detection +
 * venue email dispatch — the client- and venue-facing halves of the
 * "set it and forget it" product promise, both extending the existing
 * task_reminders / venue_notifications tables and the existing cron tick
 * (app/api/notifications/process/route.ts), not a second engine.
 *
 * Uses lib/email/send.ts's sendEmail() (the correct shared path — respects
 * COMMUNICATION_MODE sandbox/disabled, sets reply-to) rather than
 * duplicating lib/notifications/engine.ts's older direct-fetch bypass.
 */
import { createClient } from "@supabase/supabase-js";

import { sendEmail } from "@/lib/email/send";
import { currentAfterDueIntervalDays } from "@/lib/notifications/after-due-cadence";
import { currentStaffEmailEnabled } from "@/lib/notifications/staff-email-preference";
import { buildVenueNotificationEmail } from "@/lib/notifications/venue-notification-email";
import { wrapConversationMessageHtml } from "@/lib/email/conversation-brand";
import { appendEmailSignatureText, emailBrandFromVenue } from "@/lib/email/venue-brand";
import { recordExternalClientOutbound } from "@/lib/conversations/record-external-outbound";
import {
  applyReminderDeliveryFailure,
  applyVenueNotificationDeliveryFailure,
} from "@/lib/notifications/apply-email-delivery-failure";
import {
  EmailDeliveryFailure,
  emailDeliveryLeaseUntil,
} from "@/lib/notifications/email-delivery-retry";
import { applyReminderScope, countLeasedDueReminders } from "@/lib/notifications/reminder-scope";
import { nextRecurringReminderAt } from "@/lib/notifications/schedule-times";
import { resolveMessageReceivedRecipients } from "@/lib/notifications/message-received-recipients";
import {
  isPaymentLineEligibleForReminder,
  pastDueOverdueStart,
  paymentLineStillOwes,
  paymentReminderAmount,
} from "@/lib/notifications/payment-reminder-eligibility";
import { emptyProcessResult, type ProcessResult } from "@/lib/notifications/types";
import { cadenceIntervalDays, type CadenceLabel } from "@/lib/notifications/obligations";
import { getVenueTimezone, venueToday } from "@/lib/venue/timezone";

function throwIfSendFailed(
  sendResult: Awaited<ReturnType<typeof sendEmail>>,
): asserts sendResult is Extract<Awaited<ReturnType<typeof sendEmail>>, { ok: true }> {
  if (!sendResult.ok) {
    throw new EmailDeliveryFailure({
      message: sendResult.message,
      code: sendResult.code,
      retryAfterSeconds: sendResult.retryAfterSeconds,
      retryUnsafe: sendResult.retryUnsafe,
    });
  }
}

async function claimReminderForSend(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  reminderId: string,
  now: string,
): Promise<{ id: string; attempt_count: number } | null> {
  const { data } = await supabase
    .from("task_reminders")
    .update({ next_attempt_at: emailDeliveryLeaseUntil() })
    .eq("id", reminderId)
    .eq("status", "pending")
    .lte("next_attempt_at", now)
    .select("id, attempt_count")
    .maybeSingle();
  return data ?? null;
}

const BATCH_SIZE = 50;

async function paymentReminderPayUrl(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  input: { venueId: string; clientId: string; invoiceId: string | null; itemId: string },
): Promise<string | null> {
  try {
    const { data: existing } = await supabase
      .from("client_portal_sessions")
      .select("access_token")
      .eq("venue_id", input.venueId)
      .eq("client_id", input.clientId)
      .eq("access_level", "financial")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    let token = typeof existing?.access_token === "string" ? existing.access_token : null;
    if (!token) {
      const { data: created } = await supabase
        .from("client_portal_sessions")
        .insert({
          client_id: input.clientId,
          venue_id: input.venueId,
          label: "Payment",
          access_level: "financial",
        })
        .select("access_token")
        .maybeSingle();
      token = typeof created?.access_token === "string" ? created.access_token : null;
    }
    if (!token) return null;
    const { publicAppOrigin } = await import("@/lib/env");
    const params = new URLSearchParams();
    if (input.invoiceId) params.set("invoice", input.invoiceId);
    params.set("item", input.itemId);
    return `${publicAppOrigin()}/p/${token}?${params.toString()}`;
  } catch {
    return null;
  }
}

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY for obligation engine.");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

// ── Client-facing: payment/contract reminder sends + recurrence ────────────

type PaymentReminderRow = {
  id: string; venue_id: string; payment_line_item_id: string; reminder_type: string;
  scheduled_for: string; after_due_recur_interval_days: number | null;
  attempt_count?: number;
  payment_line_items: {
    id: string; label: string; amount: number; due_date: string | null; status: string; schedule_id: string;
    paid_amount?: number | null; refunded_amount?: number | null;
  } | null;
};

type ContractReminderRow = {
  id: string; venue_id: string; contract_id: string; reminder_type: string;
  scheduled_for: string; after_due_recur_interval_days: number | null;
  attempt_count?: number;
  contracts: { id: string; title: string; status: string; expires_at: string | null; client_id: string | null; sign_token: string } | null;
};

/**
 * Same scope as task reminders. Cron calls with no args. When both
 * reminderIds and venueId are set, a row must match both. An empty
 * reminderIds array does not filter by id.
 */
export type ObligationReminderScope = {
  reminderIds?: string[];
  venueId?: string;
};

export async function processObligationReminders(
  scope?: ObligationReminderScope,
  // Tests pass a stub. Cron omits it and keeps the service client.
  supabase: ReturnType<typeof getServiceClient> = getServiceClient(),
): Promise<ProcessResult> {
  const result: ProcessResult = emptyProcessResult();
  const now = new Date().toISOString();

  await processPaymentReminders(supabase, now, result, scope);
  await processContractReminders(supabase, now, result, scope);

  return result;
}

type OverdueInvoiceRow = { status: string; balance_due: number | null };
type OverdueScheduleRow = {
  event_id: string | null;
  invoices?: OverdueInvoiceRow[] | OverdueInvoiceRow | null;
};

async function processPaymentReminders(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  now: string,
  result: ProcessResult,
  scope?: ObligationReminderScope,
): Promise<void> {
  let query = supabase
    .from("task_reminders")
    .select(`
      id, venue_id, payment_line_item_id, reminder_type, scheduled_for, after_due_recur_interval_days,
      attempt_count, next_attempt_at,
      payment_line_items ( id, label, amount, due_date, status, schedule_id, paid_amount, refunded_amount )
    `)
    .eq("status", "pending")
    .not("payment_line_item_id", "is", null)
    .lte("scheduled_for", now)
    .lte("next_attempt_at", now)
    .order("scheduled_for")
    .limit(BATCH_SIZE);

  query = applyReminderScope(query, scope);

  const { data: reminders, error } = await query;

  if (error) { result.errors.push(`Payment reminder fetch error: ${error.message}`); return; }
  result.deferred += await countLeasedDueReminders(supabase, now, "payment", scope);
  if (!reminders?.length) return;

  for (const reminder of reminders as PaymentReminderRow[]) {
    result.processed++;
    const claimed = await claimReminderForSend(supabase, reminder.id, now);
    if (!claimed) {
      result.deferred++;
      continue;
    }
    const attemptCountBefore = claimed.attempt_count ?? 0;
    const { venueIsClosedWithClient } = await import("@/lib/venue/closed-venue");
    if (await venueIsClosedWithClient(supabase, reminder.venue_id)) {
      await supabase.from("task_reminders").update({ next_attempt_at: now }).eq("id", reminder.id);
      result.skipped++;
      continue;
    }
    let recipientEmail: string | null = null;
    try {
      const item = reminder.payment_line_items;
      const eligibility = isPaymentLineEligibleForReminder(item, reminder.reminder_type);
      if (!eligibility.eligible) {
        if (eligibility.terminalSkip) {
          await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminder.id);
        } else {
          await supabase.from("task_reminders").update({ next_attempt_at: now }).eq("id", reminder.id);
        }
        result.skipped++;
        continue;
      }
      if (!item) {
        await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminder.id);
        result.skipped++;
        continue;
      }

      // The venue may have changed this setting since the reminder was queued.
      const repeatDays = reminder.after_due_recur_interval_days
        ? await currentAfterDueIntervalDays(supabase, reminder.venue_id, "payment")
        : null;
      if (reminder.after_due_recur_interval_days && !repeatDays) {
        await supabase.from("task_reminders").update({ status: "cancelled" }).eq("id", reminder.id);
        result.skipped++;
        continue;
      }

      const { data: schedule } = await supabase.from("payment_schedules")
        .select("client_id, event_id, invoice_id").eq("id", item.schedule_id).maybeSingle();
      if (!schedule?.client_id) {
        await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminder.id);
        result.skipped++;
        continue;
      }
      let invoiceBalanceDue: number | null = null;
      if (schedule.invoice_id) {
        const { data: invoice } = await supabase.from("invoices")
          .select("status, is_couple_visible, balance_due").eq("id", schedule.invoice_id).maybeSingle();
        const { invoiceAllowsPaymentReminder } = await import("@/lib/notifications/payment-reminder-eligibility");
        if (!invoiceAllowsPaymentReminder(invoice?.status, invoice?.is_couple_visible, invoice?.balance_due)) {
          await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminder.id);
          result.skipped++;
          continue;
        }
        invoiceBalanceDue = invoice?.balance_due ?? null;
      }

      const { data: client } = await supabase.from("clients")
        .select("first_name, partner_first_name, email").eq("id", schedule.client_id).maybeSingle();
      if (!client?.email) {
        await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminder.id);
        result.skipped++;
        continue;
      }
      recipientEmail = client.email;

      const { VENUE_EMAIL_BRAND_SELECT } = await import("@/lib/email/venue-brand");
      const { data: venue } = await supabase.from("venues")
        .select(VENUE_EMAIL_BRAND_SELECT)
        .eq("id", reminder.venue_id)
        .maybeSingle();
      const brand = emailBrandFromVenue(venue);
      const venueName = brand.name;
      const dueLabel = item.due_date
        ? new Date(item.due_date + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
        : "soon";
      const amountLabel = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
        .format(paymentReminderAmount(item, invoiceBalanceDue));
      const isOverdueReminder = reminder.reminder_type === "overdue";
      const subject = isOverdueReminder
        ? `Payment overdue: ${item.label} — ${venueName}`
        : `Upcoming payment due ${dueLabel}: ${item.label} — ${venueName}`;
      const payUrl = await paymentReminderPayUrl(supabase, {
        venueId: reminder.venue_id,
        clientId: schedule.client_id,
        invoiceId: schedule.invoice_id,
        itemId: item.id,
      });
      const payLine = payUrl ? ` Pay this payment: ${payUrl}` : "";
      const text = isOverdueReminder
        ? `Your payment of ${amountLabel} for ${item.label} was due ${dueLabel} and hasn't been received yet. Please reach out to ${venueName} to take care of this.${payLine}`
        : `This is a reminder that your payment of ${amountLabel} for ${item.label} is due ${dueLabel}.${payLine}`;

      const html = wrapConversationMessageHtml(brand, text);
      const { resolveVenueCoupleThreadId } = await import("@/lib/conversations/resolve-couple-thread");
      const threadId = await resolveVenueCoupleThreadId(supabase, reminder.venue_id, {
        clientId: schedule.client_id,
      });
      const sendResult = await sendEmail({
        to: client.email,
        subject,
        text: appendEmailSignatureText(text, brand),
        html,
        replyTo: venue?.email ?? undefined,
        threadId: threadId ?? undefined,
        venueName,
        venueId: reminder.venue_id,
        category: "payment_notice",
        priority: "critical",
        idempotencyKey: `obligation-payment/${reminder.id}/${attemptCountBefore}`,
        pacingMaxWaitMs: 0,
      });
      throwIfSendFailed(sendResult);

      const providerId = sendResult.method === "resend" ? sendResult.providerId ?? null : null;
      await supabase.from("notification_log").insert({
        venue_id: reminder.venue_id, source_type: "task_reminder", source_id: reminder.id,
        recipient_role: "couple", recipient_email: client.email, channel: "email",
        status: "sent", subject, body_preview: text.slice(0, 500),
        provider_message_id: providerId,
        sent_at: new Date().toISOString(),
      });
      await recordExternalClientOutbound(supabase, {
        venueId: reminder.venue_id,
        clientId: schedule.client_id,
        channel: "email",
        body: text,
        providerId,
        status: "accepted",
        sourceType: "payment_reminder",
        sourceId: reminder.id,
      });
      await supabase.from("task_reminders").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", reminder.id);
      result.sent++;

      // Recurrence: only "overdue"-phase rows carry an interval, and only
      // while the item is still genuinely unpaid (pending, overdue, or partial).
      if (repeatDays && item && paymentLineStillOwes(item)) {
        const timezone = await getVenueTimezone(supabase, reminder.venue_id);
        await supabase.from("task_reminders").insert({
          venue_id: reminder.venue_id, payment_line_item_id: item.id,
          reminder_type: "overdue", notify_role: "couple",
          scheduled_for: nextRecurringReminderAt(
            reminder.scheduled_for,
            repeatDays,
            timezone,
          ),
          after_due_recur_interval_days: repeatDays,
        });
      }
    } catch (err) {
      const disposition = await applyReminderDeliveryFailure(supabase, {
        reminderId: reminder.id,
        venueId: reminder.venue_id,
        notifyRole: "couple",
        channel: "email",
        attemptCountBefore,
        err,
        recipientEmail,
      });
      result.errors.push(`Payment reminder ${reminder.id}: ${disposition.message}`);
      result.failed++;
    }
  }
}

async function processContractReminders(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  now: string,
  result: ProcessResult,
  scope?: ObligationReminderScope,
): Promise<void> {
  let query = supabase
    .from("task_reminders")
    .select(`
      id, venue_id, contract_id, reminder_type, scheduled_for, after_due_recur_interval_days,
      attempt_count, next_attempt_at,
      contracts ( id, title, status, expires_at, client_id, sign_token )
    `)
    .eq("status", "pending")
    .not("contract_id", "is", null)
    .lte("scheduled_for", now)
    .lte("next_attempt_at", now)
    .order("scheduled_for")
    .limit(BATCH_SIZE);

  query = applyReminderScope(query, scope);

  const { data: reminders, error } = await query;

  if (error) { result.errors.push(`Contract reminder fetch error: ${error.message}`); return; }
  result.deferred += await countLeasedDueReminders(supabase, now, "contract", scope);
  if (!reminders?.length) return;

  for (const reminder of reminders as ContractReminderRow[]) {
    result.processed++;
    const claimed = await claimReminderForSend(supabase, reminder.id, now);
    if (!claimed) {
      result.deferred++;
      continue;
    }
    const attemptCountBefore = claimed.attempt_count ?? 0;
    const { venueIsClosedWithClient } = await import("@/lib/venue/closed-venue");
    if (await venueIsClosedWithClient(supabase, reminder.venue_id)) {
      await supabase.from("task_reminders").update({ next_attempt_at: now }).eq("id", reminder.id);
      result.skipped++;
      continue;
    }
    let recipientEmail: string | null = null;
    try {
      const contract = reminder.contracts;
      if (!contract || contract.status !== "sent") {
        // Signed, cancelled, or expired — nothing left to remind about.
        await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminder.id);
        result.skipped++;
        continue;
      }
      if (!contract.client_id) {
        await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminder.id);
        result.skipped++;
        continue;
      }

      const { data: client } = await supabase.from("clients").select("email").eq("id", contract.client_id).maybeSingle();
      if (!client?.email) {
        await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminder.id);
        result.skipped++;
        continue;
      }
      recipientEmail = client.email;

      const { VENUE_EMAIL_BRAND_SELECT } = await import("@/lib/email/venue-brand");
      const { data: venue } = await supabase.from("venues")
        .select(VENUE_EMAIL_BRAND_SELECT)
        .eq("id", reminder.venue_id)
        .maybeSingle();
      const brand = emailBrandFromVenue(venue);
      const venueName = brand.name;
      const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
      const signUrl = `${baseUrl}/sign/${contract.sign_token}`;
      const subject = `Please sign: ${contract.title} — ${venueName}`;
      const text = `${venueName} is waiting on your signature for "${contract.title}". You can review and sign here: ${signUrl}`;

      const html = wrapConversationMessageHtml(brand, text);
      const { resolveVenueCoupleThreadId } = await import("@/lib/conversations/resolve-couple-thread");
      const threadId = await resolveVenueCoupleThreadId(supabase, reminder.venue_id, {
        clientId: contract.client_id,
      });
      const sendResult = await sendEmail({
        to: client.email,
        subject,
        text: appendEmailSignatureText(text, brand),
        html,
        replyTo: venue?.email ?? undefined,
        threadId: threadId ?? undefined,
        venueName,
        venueId: reminder.venue_id,
        category: "contract_signature",
        priority: "critical",
        idempotencyKey: `obligation-contract/${reminder.id}/${attemptCountBefore}`,
        pacingMaxWaitMs: 0,
      });
      throwIfSendFailed(sendResult);

      const providerId = sendResult.method === "resend" ? sendResult.providerId ?? null : null;
      await supabase.from("notification_log").insert({
        venue_id: reminder.venue_id, source_type: "task_reminder", source_id: reminder.id,
        recipient_role: "couple", recipient_email: client.email, channel: "email",
        status: "sent", subject, body_preview: text.slice(0, 500),
        provider_message_id: providerId,
        sent_at: new Date().toISOString(),
      });
      await recordExternalClientOutbound(supabase, {
        venueId: reminder.venue_id,
        clientId: contract.client_id,
        channel: "email",
        body: text,
        providerId,
        status: "accepted",
        sourceType: "contract_reminder",
        sourceId: reminder.id,
      });
      await supabase.from("task_reminders").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", reminder.id);
      result.sent++;
    } catch (err) {
      const disposition = await applyReminderDeliveryFailure(supabase, {
        reminderId: reminder.id,
        venueId: reminder.venue_id,
        notifyRole: "couple",
        channel: "email",
        attemptCountBefore,
        err,
        recipientEmail,
      });
      result.errors.push(`Contract reminder ${reminder.id}: ${disposition.message}`);
      result.failed++;
    }
  }
}

function addCalendarDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

// ── Overdue / attention detection — fires the venue notification + first recurring reminder ──

export async function processObligationTransitions(
  // Tests pass a stub. Cron and Settings omit it and keep the service client.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any = getServiceClient(),
  now: Date = new Date(),
): Promise<ProcessResult> {
  const result: ProcessResult = emptyProcessResult();
  const nowIso = now.toISOString();
  // Query a 1-day-wide UTC candidate window so no timezone (UTC-12..UTC+14) is
  // missed, then enforce the exact calendar-date check in each venue's own zone.
  const utcToday = nowIso.slice(0, 10);
  const utcPaymentCandidateCutoff = addCalendarDays(utcToday, 1);
  const utcContractCandidateCutoff = addCalendarDays(utcToday, 4);

  const venueTodayCache = new Map<string, string>();
  async function getLocalToday(venueId: string): Promise<string> {
    const cached = venueTodayCache.get(venueId);
    if (cached) return cached;
    const tz = await getVenueTimezone(supabase, venueId);
    const localDate = venueToday(tz, now);
    venueTodayCache.set(venueId, localDate);
    return localDate;
  }

  // Pending lines flip to overdue. Partially paid lines keep that status and
  // start the same overdue reminder series once. The existing reminder row is
  // the idempotency guard for a partial line; the status flip is the guard
  // for a pending line.
  const { data: overdueItems, error: paymentError } = await supabase
    .from("payment_line_items")
    .select("id, venue_id, schedule_id, label, amount, paid_amount, refunded_amount, due_date, status, payment_schedules ( event_id, invoices!payment_schedules_invoice_id_fkey ( status, balance_due ) )")
    .in("status", ["pending", "partially_paid"])
    // A credited or revised line can be $0. It owes nothing, and left in it
    // would hold a place in every batch.
    .gt("amount", 0)
    .lt("due_date", utcPaymentCandidateCutoff)
    .order("due_date", { ascending: true })
    .limit(BATCH_SIZE);

  if (paymentError) { result.errors.push(`Overdue payment fetch error: ${paymentError.message}`); }

  for (const item of (overdueItems ?? []) as unknown as {
    id: string; venue_id: string; schedule_id: string; label: string; amount: number;
    paid_amount: number | null; refunded_amount: number | null; due_date: string; status: string;
    payment_schedules: OverdueScheduleRow[] | OverdueScheduleRow | null;
  }[]) {
    const localToday = await getLocalToday(item.venue_id);
    if (!(item.due_date < localToday)) continue;
    const scheduleRow = Array.isArray(item.payment_schedules) ? item.payment_schedules[0] : item.payment_schedules;
    const invoiceRow = Array.isArray(scheduleRow?.invoices) ? scheduleRow.invoices[0] : scheduleRow?.invoices;
    // A credit can settle the invoice while an installment still looks open.
    // Void and draft invoices are history, not money still owed.
    if (invoiceRow && (
      invoiceRow.status === "paid"
      || invoiceRow.status === "void"
      || invoiceRow.status === "draft"
      || (invoiceRow.balance_due != null && Number(invoiceRow.balance_due) <= 0.009)
    )) continue;
    let hasExistingOverdueReminder = false;
    if (item.status === "partially_paid") {
      const { data: existingOverdue } = await supabase
        .from("task_reminders")
        .select("id")
        .eq("payment_line_item_id", item.id)
        .eq("reminder_type", "overdue")
        .limit(1);
      hasExistingOverdueReminder = Boolean(existingOverdue?.length);
    }
    const start = pastDueOverdueStart(item, hasExistingOverdueReminder);
    if (start === "none") continue;

    result.processed++;
    try {
      if (start === "pending_flip") {
        await supabase.from("payment_line_items").update({ status: "overdue", updated_at: new Date().toISOString() }).eq("id", item.id);
      } else {
        // Stale "upcoming" rows would still be eligible while status stays
        // partially_paid. Cancel them so only the overdue series continues.
        await supabase.from("task_reminders").update({ status: "cancelled" })
          .eq("payment_line_item_id", item.id)
          .eq("venue_id", item.venue_id)
          .eq("reminder_type", "upcoming")
          .eq("status", "pending");
      }

      const scheduleEventId = Array.isArray(item.payment_schedules)
        ? item.payment_schedules[0]?.event_id ?? null
        : item.payment_schedules?.event_id ?? null;
      const amountLabel = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
        .format(paymentReminderAmount(item, invoiceRow?.balance_due));
      const { error: notifyError } = await supabase.rpc("create_venue_notification", {
        p_venue_id: item.venue_id,
        p_event_id: scheduleEventId,
        p_type: "payment_overdue",
        p_title: "Payment overdue",
        p_body: `${item.label} (${amountLabel}) was due ${new Date(item.due_date + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" })} and hasn't been received.`,
        p_link: "/payments",
        p_emoji: "⏰",
      });
      if (notifyError) throw new Error(notifyError.message);

      // First recurring client reminder for the after-due phase, per the
      // venue's cadence. If cadence is "none", no sendable reminder.
      const { data: cadenceRow } = await supabase.from("venue_reminder_cadence")
        .select("payment_after_due_cadence").eq("venue_id", item.venue_id).maybeSingle();
      const cadenceLabel = (cadenceRow?.payment_after_due_cadence ?? "daily") as CadenceLabel;
      const interval = cadenceIntervalDays(cadenceLabel);
      if (interval) {
        await supabase.from("task_reminders").insert({
          venue_id: item.venue_id, payment_line_item_id: item.id,
          reminder_type: "overdue", notify_role: "couple",
          scheduled_for: new Date().toISOString(),
          after_due_recur_interval_days: interval,
        });
      } else if (start === "partial_keep_status") {
        // No client send. The row is only the once-only guard, because this
        // line does not change status.
        await supabase.from("task_reminders").insert({
          venue_id: item.venue_id, payment_line_item_id: item.id,
          reminder_type: "overdue", notify_role: "couple",
          scheduled_for: new Date().toISOString(),
          status: "cancelled",
        });
      }
      result.sent++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`Overdue payment ${item.id}: ${msg}`);
      result.failed++;
    }
  }

  // Contracts: sent + unsigned + expires within 3 days (or already expired).
  // attention_notified_at is the idempotency guard — fires exactly once.
  const { data: attentionContracts, error: contractError } = await supabase
    .from("contracts")
    .select("id, venue_id, event_id, title, expires_at")
    .eq("status", "sent")
    .is("attention_notified_at", null)
    .not("expires_at", "is", null)
    .lte("expires_at", utcContractCandidateCutoff)
    .order("expires_at", { ascending: true })
    .limit(BATCH_SIZE);

  if (contractError) { result.errors.push(`Contract attention fetch error: ${contractError.message}`); }

  for (const contract of (attentionContracts ?? []) as { id: string; venue_id: string; event_id: string | null; title: string; expires_at: string }[]) {
    const localToday = await getLocalToday(contract.venue_id);
    const localAttentionThreshold = addCalendarDays(localToday, 3);
    if (contract.expires_at > localAttentionThreshold) continue;
    result.processed++;
    try {
      const expired = contract.expires_at < localToday;
      const { error: notifyError } = await supabase.rpc("create_venue_notification", {
        p_venue_id: contract.venue_id,
        p_event_id: contract.event_id,
        p_type: "contract_requires_attention",
        p_title: expired ? "Contract expired unsigned" : "Contract needs a signature soon",
        p_body: expired
          ? `"${contract.title}" expired on ${new Date(contract.expires_at + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" })} without a signature.`
          : `"${contract.title}" is due to expire on ${new Date(contract.expires_at + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" })} and hasn't been signed yet.`,
        p_link: `/contracts/${contract.id}`,
        p_emoji: "✍️",
      });
      if (notifyError) throw new Error(notifyError.message);

      await supabase.from("contracts").update({ attention_notified_at: new Date().toISOString() }).eq("id", contract.id);
      result.sent++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`Contract attention ${contract.id}: ${msg}`);
      result.failed++;
    }
  }

  return result;
}

// ── Venue-facing: dispatch real emails for preference-enabled notifications ──

type VenueNotificationEmailRow = {
  id: string;
  venue_id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  email_attempt_count?: number;
  email_next_attempt_at?: string | null;
};

async function alreadyLoggedRecipient(
  supabase: ReturnType<typeof getServiceClient>,
  notificationId: string,
  recipientEmail: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("notification_log")
    .select("id")
    .eq("source_type", "system")
    .eq("source_id", notificationId)
    .eq("recipient_email", recipientEmail)
    .eq("channel", "email")
    .eq("status", "sent")
    .limit(1)
    .maybeSingle();
  return Boolean(data?.id);
}

async function dispatchMessageReceivedEmail(
  supabase: ReturnType<typeof getServiceClient>,
  row: VenueNotificationEmailRow,
  result: ProcessResult,
  attemptCountBefore: number,
): Promise<void> {
  const recipients = await resolveMessageReceivedRecipients(supabase as never, row);
  if (recipients.length === 0) {
    // No inventable owner/assignee email — mark done (same safe skip as missing venues.email).
    await supabase.from("venue_notifications").update({ emailed_at: new Date().toISOString() }).eq("id", row.id);
    result.skipped++;
    return;
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const email = buildVenueNotificationEmail({
    title: row.title,
    body: row.body,
    link: row.link,
    appOrigin: baseUrl,
  });
  const text = email.text;

  let lastRecipientEmail: string | null = null;
  let lastRecipientRole = "coordinator";
  try {
    for (const recipient of recipients) {
      if (await alreadyLoggedRecipient(supabase, row.id, recipient.email)) {
        continue;
      }
      lastRecipientEmail = recipient.email;
      lastRecipientRole = recipient.role === "owner" ? "team" : "coordinator";
      const sendResult = await sendEmail({
        to: recipient.email,
        subject: email.subject,
        text,
        html: email.html,
        category: "venue_notification",
        priority: "bulk",
        venueId: row.venue_id,
        idempotencyKey: `venue-notif/${row.id}/${recipient.email}/${attemptCountBefore}`,
        pacingMaxWaitMs: 0,
      });
      throwIfSendFailed(sendResult);

      await supabase.from("notification_log").insert({
        venue_id: row.venue_id,
        source_type: "system",
        source_id: row.id,
        // notification_log.recipient_role check: coordinator | couple | vendor | team
        recipient_role: lastRecipientRole,
        recipient_email: recipient.email,
        channel: "email",
        status: "sent",
        subject: row.title,
        body_preview: text.slice(0, 500),
        provider_message_id: sendResult.method === "resend" ? sendResult.providerId ?? null : null,
        sent_at: new Date().toISOString(),
      });
    }

    await supabase.from("venue_notifications").update({ emailed_at: new Date().toISOString() }).eq("id", row.id);
    result.sent++;
  } catch (err) {
    const disposition = await applyVenueNotificationDeliveryFailure(supabase, {
      notificationId: row.id,
      venueId: row.venue_id,
      attemptCountBefore,
      err,
      recipientEmail: lastRecipientEmail,
      recipientRole: lastRecipientRole,
      subject: row.title,
    });
    result.errors.push(`Venue notification ${row.id}: ${disposition.message}`);
    result.failed++;
  }
}

export async function processVenueNotificationEmails(
  options?: {
    /** When set, only process this venue (prompt inbound dispatch). */
    venueId?: string;
    /** When set, only these notification types (e.g. message_received). */
    types?: string[];
  },
  // Tests pass a stub. Cron omits it and keeps the service client.
  supabase: ReturnType<typeof getServiceClient> = getServiceClient(),
): Promise<ProcessResult> {
  const result: ProcessResult = emptyProcessResult();
  const now = new Date().toISOString();

  let query = supabase
    .from("venue_notifications")
    .select("id, venue_id, type, title, body, link, email_attempt_count, email_next_attempt_at")
    .eq("needs_email", true)
    .is("emailed_at", null)
    .lte("email_next_attempt_at", now)
    .limit(BATCH_SIZE);

  if (options?.venueId) query = query.eq("venue_id", options.venueId);
  if (options?.types?.length) query = query.in("type", options.types);

  const { data: rows, error } = await query;

  if (error) { result.errors.push(`Venue notification fetch error: ${error.message}`); return result; }
  if (!rows?.length) return result;

  for (const row of rows as VenueNotificationEmailRow[]) {
    result.processed++;

    const { data: claimed } = await supabase
      .from("venue_notifications")
      .update({ email_next_attempt_at: emailDeliveryLeaseUntil() })
      .eq("id", row.id)
      .eq("needs_email", true)
      .is("emailed_at", null)
      .lte("email_next_attempt_at", now)
      .select("id, email_attempt_count")
      .maybeSingle<{ id: string; email_attempt_count: number }>();
    if (!claimed) {
      result.deferred++;
      continue;
    }
    const attemptCountBefore = claimed.email_attempt_count ?? 0;
    const { venueIsClosedWithClient } = await import("@/lib/venue/closed-venue");
    if (await venueIsClosedWithClient(supabase, row.venue_id)) {
      await supabase.from("venue_notifications").update({ email_next_attempt_at: now }).eq("id", row.id);
      result.skipped++;
      continue;
    }

    try {
      if (row.type === "message_received") {
        await dispatchMessageReceivedEmail(supabase, row, result, attemptCountBefore);
        continue;
      }

      // The venue may have turned this email off after the notification was queued.
      const emailEnabled = await currentStaffEmailEnabled(supabase, row.venue_id, row.type);
      if (!emailEnabled) {
        // Leave the in-app notification. Mark the email done so it is not retried.
        await supabase.from("venue_notifications").update({ emailed_at: new Date().toISOString() }).eq("id", row.id);
        result.skipped++;
        continue;
      }

      const { data: venue } = await supabase.from("venues").select("email, name").eq("id", row.venue_id).maybeSingle();
      if (!venue?.email) {
        // Nothing to email — mark done so this row doesn't get retried forever.
        await supabase.from("venue_notifications").update({ emailed_at: new Date().toISOString() }).eq("id", row.id);
        result.skipped++;
        continue;
      }

      const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
      const email = buildVenueNotificationEmail({
        title: row.title,
        body: row.body,
        link: row.link,
        appOrigin: baseUrl,
      });
      const text = email.text;

      const sendResult = await sendEmail({
        to: venue.email,
        subject: email.subject,
        text,
        html: email.html,
        category: "venue_notification",
        priority: "bulk",
        venueId: row.venue_id,
        idempotencyKey: `venue-notif/${row.id}/${attemptCountBefore}`,
        pacingMaxWaitMs: 0,
      });
      throwIfSendFailed(sendResult);

      await supabase.from("notification_log").insert({
        venue_id: row.venue_id, source_type: "system", source_id: row.id,
        recipient_role: "coordinator", recipient_email: venue.email, channel: "email",
        status: "sent", subject: row.title, body_preview: text.slice(0, 500),
        provider_message_id: sendResult.method === "resend" ? sendResult.providerId ?? null : null,
        sent_at: new Date().toISOString(),
      });
      await supabase.from("venue_notifications").update({ emailed_at: new Date().toISOString() }).eq("id", row.id);
      result.sent++;
    } catch (err) {
      // message_received handles its own failure path inside dispatch.
      if (row.type === "message_received") continue;
      const disposition = await applyVenueNotificationDeliveryFailure(supabase, {
        notificationId: row.id,
        venueId: row.venue_id,
        attemptCountBefore,
        err,
        recipientRole: "coordinator",
        subject: row.title,
      });
      result.errors.push(`Venue notification ${row.id}: ${disposition.message}`);
      result.failed++;
    }
  }

  return result;
}

/**
 * Decision B — prompt processing for inbound New Message emails.
 * Same dispatcher as the cron path; scoped to one venue's pending
 * message_received rows so the 30-minute cron is catch-up only.
 */
export async function dispatchPendingMessageReceivedEmails(venueId: string): Promise<ProcessResult> {
  return processVenueNotificationEmails({ venueId, types: ["message_received"] });
}
