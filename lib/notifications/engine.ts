/**
 * Notification Delivery Engine — Sprint 44
 *
 * Channel-agnostic: email | sms | in_app | push
 * Sprint 44 implements: email only via Resend
 *
 * Called by:
 *   - POST /api/notifications/process (manual trigger, future cron target)
 *   - Future: Supabase pg_cron or Vercel cron job
 *
 * Per-run behavior:
 *   1. Query task_reminders WHERE status='pending' AND scheduled_for <= now()
 *   2. For each reminder: fetch context → determine channel → build message → send → log → update status
 *   3. Recurring: if reminder_interval_days set and task still pending, create next reminder
 *   4. Return ProcessResult summary
 */

import { createClient } from "@supabase/supabase-js";

import { recordExternalClientOutbound } from "@/lib/conversations/record-external-outbound";
import { sendEmail } from "@/lib/email/send";
import { appendEmailSignatureText, emailBrandFromVenue, escapeHtml } from "@/lib/email/venue-brand";
import { currentAfterDueIntervalDays } from "@/lib/notifications/after-due-cadence";
import { applyReminderDeliveryFailure } from "@/lib/notifications/apply-email-delivery-failure";
import {
  EmailDeliveryFailure,
  emailDeliveryLeaseUntil,
} from "@/lib/notifications/email-delivery-retry";
import { applyReminderScope, countLeasedDueReminders } from "@/lib/notifications/reminder-scope";
import { nextRecurringReminderAt } from "@/lib/notifications/schedule-times";
import { tourReminderMatchesSchedule } from "@/lib/tours/tour-reminders";
import {
  buildTourReminderCoordinatorEmail,
  buildTourReminderCoupleEmail,
} from "@/lib/notifications/tour-reminder-email";
import { buildReminderEmail } from "@/lib/notifications/templates";
import { determineChannel, emptyProcessResult, type NotificationRole, type ProcessResult } from "@/lib/notifications/types";
import { getVenueTimezone, venueToday } from "@/lib/venue/timezone";

const BATCH_SIZE = 50;  // reminders per run

// Use service role for the delivery engine — needs to write notification_log
// bypassing RLS (the engine runs as a system process, not as an authenticated user)
function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY for notification engine.");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

function getBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}

/**
 * Optional scope for Sandbox/QA isolation. Cron and Settings call with no
 * args — selection stays global. A non-empty reminderIds list and venueId
 * each narrow the query. When both are set, a reminder must match both.
 * An empty reminderIds array does not filter by id.
 */
export type ReminderProcessScope = {
  reminderIds?: string[];
  venueId?: string;
};

export async function processReminders(
  scope?: ReminderProcessScope,
  // Tests pass a stub. Cron omits it and keeps the service client.
  supabase: ReturnType<typeof getServiceClient> = getServiceClient(),
): Promise<ProcessResult> {
  const result: ProcessResult = emptyProcessResult();
  const now = new Date().toISOString();

  // Fetch batch of due reminders (both task and tour reminders)
  let query = supabase
    .from("task_reminders")
    .select(`
      id, venue_id, event_task_id, tour_appointment_id, reminder_type, notify_role, scheduled_for, after_due_recur_interval_days,
      attempt_count, next_attempt_at,
      event_tasks (
        id, title, event_id, visibility, owner_type, status, due_date,
        event_tasks_event:events ( id, name, event_date, client_id,
          clients ( id, first_name, partner_first_name, email )
        )
      ),
      tour_appointment:tour_appointments (
        id, scheduled_at, duration_minutes, contact_name, contact_email, status, lead_id
      )
    `)
    .eq("status", "pending")
    .is("payment_line_item_id", null)
    .is("contract_id", null)
    .is("date_hold_id", null)
    .lte("scheduled_for", now)
    .lte("next_attempt_at", now)
    .order("scheduled_for")
    .limit(BATCH_SIZE);

  query = applyReminderScope(query, scope);

  const { data: reminders, error } = await query;

  if (error) { result.errors.push(`Fetch error: ${error.message}`); return result; }
  result.deferred += await countLeasedDueReminders(supabase, now, "task_tour", scope);
  if (!reminders?.length) return result;

  for (const reminder of reminders as unknown as ReminderRow[]) {
    result.processed++;

    // Claim lease so concurrent cron workers do not double-send.
    const { data: claimed } = await supabase
      .from("task_reminders")
      .update({ next_attempt_at: emailDeliveryLeaseUntil() })
      .eq("id", reminder.id)
      .eq("status", "pending")
      .lte("next_attempt_at", now)
      .select("id, attempt_count")
      .maybeSingle<{ id: string; attempt_count: number }>();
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

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tourAppt = (reminder as any).tour_appointment;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const isTourReminder = !!tourAppt || !!(reminder as any).tour_appointment_id;

      const task = isTourReminder ? null : reminder.event_tasks;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const event = (task as any)?.event_tasks_event;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const client = (event as any)?.clients;

      // Skip if task is already complete or waived
      if (task?.status === "complete" || task?.status === "waived") {
        await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminder.id);
        result.skipped++;
        continue;
      }
      // Skip if the tour is no longer upcoming, or this reminder is for an old time.
      if (isTourReminder) {
        const tourFinished = !tourAppt
          || tourAppt.status === "cancelled"
          || tourAppt.status === "completed"
          || tourAppt.status === "no_show";
        const staleTime = !tourAppt?.scheduled_at
          || !tourReminderMatchesSchedule(reminder.scheduled_for, tourAppt.scheduled_at);
        if (tourFinished || staleTime) {
          await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminder.id);
          result.skipped++;
          continue;
        }
        const { tourRemindersEnabledForVenue } = await import("@/lib/tours/tour-reminders");
        if (!(await tourRemindersEnabledForVenue(supabase, reminder.venue_id))) {
          await supabase.from("task_reminders").update({ status: "cancelled" }).eq("id", reminder.id);
          result.skipped++;
          continue;
        }
      }

      if (!isTourReminder && (!event || !task)) {
        await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminder.id);
        result.skipped++;
        continue;
      }

      // The venue may have changed this setting since the reminder was queued.
      const repeatDays = reminder.after_due_recur_interval_days && !isTourReminder
        ? await currentAfterDueIntervalDays(supabase, reminder.venue_id, "task")
        : null;
      if (reminder.after_due_recur_interval_days && !isTourReminder && !repeatDays) {
        await supabase.from("task_reminders").update({ status: "cancelled" }).eq("id", reminder.id);
        result.skipped++;
        continue;
      }

      const role = reminder.notify_role as NotificationRole;
      const channel = determineChannel(role, "task_reminder");

      // Route to appropriate delivery method
      let sent = false;
      let providerMessageId: string | null = null;
      let recipientEmail: string | null = null;
      let subject = "";
      let bodyPreview = "";
      let outboundBody = "";

      if (channel === "email") {
        // Determine recipient email
        // Determine recipient email
        if (role === "coordinator") {
          const { data: venue } = await supabase.from("venues").select("email").eq("id", reminder.venue_id).maybeSingle<{ email: string | null }>();
          recipientEmail = venue?.email ?? null;
        } else if (role === "couple") {
          recipientEmail = isTourReminder ? (tourAppt?.contact_email ?? null) : (client?.email ?? null);
        }

        if (!recipientEmail) {
          await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminder.id);
          result.skipped++;
          continue;
        }

        // Get portal token for couple links (task reminders only)
        let portalToken: string | undefined;
        if (!isTourReminder && role === "couple" && event?.client_id) {
          const { data: sessions } = await supabase.from("client_portal_sessions").select("access_token, access_level").eq("client_id", event.client_id).eq("venue_id", reminder.venue_id).eq("access_level", "couple").order("created_at", { ascending: false }).limit(1);
          portalToken = sessions?.[0]?.access_token;
        }

        const { VENUE_EMAIL_BRAND_SELECT } = await import("@/lib/email/venue-brand");
        const { data: venueRow } = await supabase.from("venues")
          .select(VENUE_EMAIL_BRAND_SELECT)
          .eq("id", reminder.venue_id)
          .maybeSingle();
        const brand = emailBrandFromVenue(venueRow);
        const venueName = brand.name;
        const venueColor = brand.primaryColor;

        let emailContent: { subject: string; html: string; text: string };
        let coupleHtmlAlreadyBranded = false;
        if (isTourReminder && tourAppt) {
          // Tour reminder email — venue timezone, human 12h clock.
          const { getVenueTimezone, formatVenueLocalTourDisplay } = await import("@/lib/venue/timezone");
          const tz = await getVenueTimezone(supabase, reminder.venue_id);
          const { dateLabel, timeLabel } = formatVenueLocalTourDisplay(tourAppt.scheduled_at, tz);
          if (role === "couple") {
            // Customer-facing: shared venue-branded shell (logo when logo_url set).
            emailContent = buildTourReminderCoupleEmail({ brand, dateLabel, timeLabel });
            coupleHtmlAlreadyBranded = true;
          } else {
            // Staff: shared HTC venue-notification shell + Sage CTA (unchanged subject).
            emailContent = buildTourReminderCoordinatorEmail({
              contactName: tourAppt.contact_name ?? null,
              dateLabel,
              timeLabel,
              durationMinutes: tourAppt.duration_minutes,
              venueName,
              leadId: tourAppt.lead_id ?? null,
              appOrigin: getBaseUrl(),
            });
          }
        } else {
          // Task reminder email
          const coupleName = [client?.first_name, client?.partner_first_name].filter(Boolean).join(" & ");
          emailContent = buildReminderEmail({
            taskTitle: task!.title,
            eventName: event?.name ?? `${coupleName} — Event`,
            eventDate: event?.event_date ?? "",
            dueDate: task!.due_date,
            role, reminderType: reminder.reminder_type,
            portalToken, venueBaseUrl: getBaseUrl(), venueName, venueColor, brand,
          });
          if (role === "couple") coupleHtmlAlreadyBranded = true;
        }

        // Couple-facing emails get the venue signature; coordinator alerts stay internal-shaped.
        // Tour reminder couple HTML already includes signature via the branded shell.
        if (role === "couple" && !coupleHtmlAlreadyBranded) {
          emailContent.text = appendEmailSignatureText(emailContent.text, brand);
          const sig = brand.emailSignature?.trim();
          const contact = brand.replyContact?.trim();
          if (sig || contact) {
            const sigHtml = [
              sig ? `<p style="white-space:pre-line;margin:0 0 8px;color:#6b7280;font-size:13px">${escapeHtml(sig)}</p>` : "",
              contact ? `<p style="margin:0;color:#9ca3af;font-size:12px">${escapeHtml(contact)}</p>` : "",
            ].join("");
            emailContent.html += `<div style="margin-top:24px;padding-top:16px;border-top:1px solid #e5e7eb">${sigHtml}</div>`;
          }
        }

        subject = emailContent.subject;
        bodyPreview = emailContent.html.replace(/<[^>]+>/g, "").slice(0, 500);
        outboundBody = emailContent.text;

        // All roles use sendEmail so Resend failures classify + honor Retry-After.
        const { resolveVenueCoupleThreadId } = await import(
          "@/lib/conversations/resolve-couple-thread"
        );
        const venueEmail =
          (venueRow as { email?: string | null } | null)?.email ?? undefined;
        const threadId =
          role === "couple"
            ? await resolveVenueCoupleThreadId(supabase, reminder.venue_id, {
                clientId: event?.client_id ?? null,
                leadId: tourAppt?.lead_id ?? null,
              })
            : null;
        const sendResult = await sendEmail({
          to: recipientEmail,
          subject: emailContent.subject,
          text: emailContent.text,
          html: emailContent.html,
          replyTo: venueEmail,
          threadId: threadId ?? undefined,
          category: isTourReminder ? "tour_reminder" : "task_reminder",
          priority: "bulk",
          venueId: reminder.venue_id,
          idempotencyKey: `task-reminder/${reminder.id}/${attemptCountBefore}`,
          pacingMaxWaitMs: 0,
        });
        if (!sendResult.ok) {
          throw new EmailDeliveryFailure({
            message: sendResult.message,
            code: sendResult.code,
            retryAfterSeconds: sendResult.retryAfterSeconds,
            retryUnsafe: sendResult.retryUnsafe,
          });
        }
        providerMessageId =
          sendResult.method === "resend" ? sendResult.providerId ?? null : null;
        sent = true;
      } else {
        // SMS / in_app / push — not yet implemented. Release the lease so
        // a later channel implementation can claim without waiting out a skip lease.
        await supabase.from("task_reminders").update({ next_attempt_at: now }).eq("id", reminder.id);
        result.skipped++;
        continue;
      }

      if (!sent) { result.failed++; continue; }

      // Log the notification
      await supabase.from("notification_log").insert({
        venue_id: reminder.venue_id,
        source_type: "task_reminder",
        source_id: reminder.id,
        recipient_role: role,
        recipient_email: recipientEmail,
        channel,
        status: "sent",
        subject,
        body_preview: bodyPreview,
        provider_message_id: providerMessageId,
        sent_at: new Date().toISOString(),
      });

      // External client sends must appear in relationship conversation history.
      // Coordinator alerts are internal-only and stay out of the client thread.
      if (role === "couple" && channel === "email") {
        await recordExternalClientOutbound(supabase, {
          venueId: reminder.venue_id,
          clientId: event?.client_id ?? null,
          leadId: tourAppt?.lead_id ?? null,
          channel: "email",
          body: outboundBody || bodyPreview,
          providerId: providerMessageId,
          status: "accepted",
          sourceType: isTourReminder ? "tour_reminder" : "task_reminder",
          sourceId: reminder.id,
        });
      }

      if (isTourReminder && role === "coordinator" && tourAppt?.lead_id) {
        await supabase.rpc("create_venue_notification", {
          p_venue_id: reminder.venue_id,
          p_event_id: null,
          p_type: "tour_reminder",
          p_title: "Tour reminder sent",
          p_body: `A day-before reminder went out for ${tourAppt.contact_name ?? "a tour"}.`,
          p_link: `/leads/${tourAppt.lead_id}`,
          p_emoji: "⏰",
        });
      }

      // Mark reminder as sent
      await supabase.from("task_reminders")
        .update({ status: "sent", sent_at: new Date().toISOString() })
        .eq("id", reminder.id);

      // Recurrence — only rows created with after_due_recur_interval_days
      // set (couple-facing overdue task chases; see lib/playbooks/
      // repository.ts) opt into this. Only continues while the task is
      // still genuinely open — the same status re-check already used above
      // to skip complete/waived tasks.
      if (
        repeatDays &&
        !isTourReminder &&
        task &&
        task.status !== "complete" &&
        task.status !== "waived"
      ) {
        const timezone = await getVenueTimezone(supabase, reminder.venue_id);
        await supabase.from("task_reminders").insert({
          venue_id: reminder.venue_id, event_task_id: reminder.event_task_id,
          reminder_type: "overdue", notify_role: role,
          scheduled_for: nextRecurringReminderAt(
            reminder.scheduled_for,
            repeatDays,
            timezone,
          ),
          after_due_recur_interval_days: repeatDays,
        });
      }

      result.sent++;
    } catch (err) {
      const disposition = await applyReminderDeliveryFailure(supabase, {
        reminderId: reminder.id,
        venueId: reminder.venue_id,
        notifyRole: reminder.notify_role,
        channel: determineChannel(reminder.notify_role as NotificationRole, "task_reminder"),
        attemptCountBefore,
        err,
      });
      result.errors.push(`Reminder ${reminder.id}: ${disposition.message}`);
      result.failed++;
    }
  }

  return result;
}

function addCalendarDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * Escalation sweep (Planning Release Readiness Fixes, Fix #2).
 *
 * escalation_after_days has been settable on a Planning task for a while,
 * but nothing ever read it. This finds tasks that are N days past due
 * (N = escalation_after_days), still not complete/waived, and not yet
 * escalated — and raises one venue-wide notification per task via the
 * existing coordinator inbox (create_venue_notification), the same
 * mechanism Automation and the Platform Event framework already use.
 * escalated_at makes this idempotent: a task escalates exactly once.
 */
export async function processEscalations(
  // Tests pass a stub. Cron omits it and keeps the service client.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any = getServiceClient(),
  now: Date = new Date(),
): Promise<ProcessResult> {
  const result: ProcessResult = emptyProcessResult();

  const venueTodayCache = new Map<string, string>();
  async function getLocalToday(venueId: string): Promise<string> {
    const cached = venueTodayCache.get(venueId);
    if (cached) return cached;
    const tz = await getVenueTimezone(supabase, venueId);
    const localDate = venueToday(tz, now);
    venueTodayCache.set(venueId, localDate);
    return localDate;
  }

  const { data: tasks, error } = await supabase
    .from("event_tasks")
    .select("id, venue_id, event_id, title, due_date, escalation_after_days")
    .not("escalation_after_days", "is", null)
    .not("due_date", "is", null)
    .is("escalated_at", null)
    .not("status", "in", "(complete,waived)")
    .order("due_date", { ascending: true })
    .limit(BATCH_SIZE);

  if (error) { result.errors.push(`Fetch error: ${error.message}`); return result; }
  if (!tasks?.length) return result;

  for (const task of tasks as EscalationTaskRow[]) {
    result.processed++;
    try {
      if (!task.due_date) { result.skipped++; continue; }
      const localToday = await getLocalToday(task.venue_id);
      const escalateOn = addCalendarDays(task.due_date.slice(0, 10), task.escalation_after_days);
      if (escalateOn > localToday) { result.skipped++; continue; }

      const { error: notifyError } = await supabase.rpc("create_venue_notification", {
        p_venue_id: task.venue_id,
        p_event_id: task.event_id,
        p_type: "task_escalated",
        p_title: "Task overdue and escalated",
        p_body: `"${task.title}" is still open ${task.escalation_after_days} day${task.escalation_after_days === 1 ? "" : "s"} past its due date.`,
        p_link: `/events/${task.event_id}`,
        p_emoji: "⏰",
      });
      if (notifyError) throw new Error(notifyError.message);

      await supabase.from("event_tasks").update({ escalated_at: new Date().toISOString() }).eq("id", task.id);
      result.sent++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`Escalation ${task.id}: ${msg}`);
      result.failed++;
    }
  }

  return result;
}

type EscalationTaskRow = {
  id: string;
  venue_id: string;
  event_id: string;
  title: string;
  due_date: string | null;
  escalation_after_days: number;
};

// Type helpers for the reminder query shape
type ReminderRow = {
  id: string;
  venue_id: string;
  event_task_id: string;
  reminder_type: string;
  notify_role: string;
  scheduled_for: string;
  after_due_recur_interval_days: number | null;
  event_tasks: {
    id: string; title: string; event_id: string;
    visibility: string; owner_type: string; status: string;
    due_date: string;
  } | null;
};
