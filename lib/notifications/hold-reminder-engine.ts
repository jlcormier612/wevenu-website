/**
 * Process Wave 1 hold-release reminders (date_hold_id rows on task_reminders).
 * Ownership: never claimed by processReminders / processObligationReminders.
 */
import { createClient } from "@supabase/supabase-js";

import { recordExternalClientOutbound } from "@/lib/conversations/record-external-outbound";
import { sendEmail } from "@/lib/email/send";
import { emailBrandFromVenue, VENUE_EMAIL_BRAND_SELECT } from "@/lib/email/venue-brand";
import { applyReminderDeliveryFailure } from "@/lib/notifications/apply-email-delivery-failure";
import { emailDeliveryLeaseUntil } from "@/lib/notifications/email-delivery-retry";
import { buildHoldReleaseProspectEmail } from "@/lib/notifications/hold-reminder-email";
import {
  HOLD_RELEASE_VENUE_NOTIFY_TYPE,
  holdReleaseCalendarDate,
} from "@/lib/notifications/hold-reminders";
import {
  applyReminderScope,
  countLeasedDueReminders,
  type ReminderScope,
} from "@/lib/notifications/reminder-scope";
import { emptyProcessResult, type ProcessResult } from "@/lib/notifications/types";
import { getVenueTimezone } from "@/lib/venue/timezone";

const BATCH_SIZE = 50;

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY for notification engine.");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

function formatHoldDateLabel(holdDate: string, endDate: string | null): string {
  const end = endDate && endDate > holdDate ? endDate : null;
  if (!end) return holdDate;
  return `${holdDate} – ${end}`;
}

export async function processHoldReminders(scope?: ReminderScope): Promise<ProcessResult> {
  const result: ProcessResult = emptyProcessResult();
  const supabase = getServiceClient();
  const now = new Date().toISOString();

  let query = supabase
    .from("task_reminders")
    .select(`
      id, venue_id, date_hold_id, reminder_type, notify_role, scheduled_for,
      attempt_count, next_attempt_at,
      date_hold:date_holds (
        id, status, expires_at, hold_date, end_date, title, lead_id,
        leads ( id, first_name, last_name, email )
      )
    `)
    .eq("status", "pending")
    .not("date_hold_id", "is", null)
    .lte("scheduled_for", now)
    .lte("next_attempt_at", now)
    .order("scheduled_for")
    .limit(BATCH_SIZE);

  query = applyReminderScope(query, scope);

  const { data: reminders, error } = await query;
  if (error) {
    result.errors.push(`Hold reminder fetch error: ${error.message}`);
    return result;
  }
  result.deferred += await countLeasedDueReminders(supabase, now, "hold", scope);
  if (!reminders?.length) return result;

  for (const reminder of reminders as Record<string, unknown>[]) {
    result.processed++;
    const reminderId = String(reminder.id);
    const venueId = String(reminder.venue_id);

    const { data: claimed } = await supabase
      .from("task_reminders")
      .update({ next_attempt_at: emailDeliveryLeaseUntil() })
      .eq("id", reminderId)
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
    if (await venueIsClosedWithClient(supabase, venueId)) {
      await supabase.from("task_reminders").update({ next_attempt_at: now }).eq("id", reminderId);
      result.skipped++;
      continue;
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const hold = (reminder as any).date_hold;
      if (!hold || hold.status !== "active") {
        await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminderId);
        result.skipped++;
        continue;
      }
      if (hold.expires_at && Date.parse(hold.expires_at) <= Date.now()) {
        await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminderId);
        result.skipped++;
        continue;
      }

      const role = String(reminder.notify_role);
      const tz = await getVenueTimezone(supabase, venueId);
      const releaseDate = holdReleaseCalendarDate(hold.expires_at, tz);
      const holdDateLabel = formatHoldDateLabel(hold.hold_date, hold.end_date ?? null);
      const releaseDateLabel = releaseDate ?? "soon";
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const lead = (hold as any).leads;
      const leadName = lead
        ? [lead.first_name, lead.last_name].filter(Boolean).join(" ").trim() || "Prospect"
        : "Prospect";

      if (role === "lead") {
        const recipientEmail =
          typeof lead?.email === "string" && lead.email.trim() ? lead.email.trim() : null;
        if (!recipientEmail) {
          await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminderId);
          result.skipped++;
          continue;
        }

        const { data: venueRow } = await supabase
          .from("venues")
          .select(VENUE_EMAIL_BRAND_SELECT)
          .eq("id", venueId)
          .maybeSingle();
        const brand = emailBrandFromVenue(venueRow);
        const email = buildHoldReleaseProspectEmail({
          brand,
          holdDateLabel,
          releaseDateLabel,
        });
        const { resolveVenueCoupleThreadId } = await import(
          "@/lib/conversations/resolve-couple-thread"
        );
        const venueEmail =
          (venueRow as { email?: string | null } | null)?.email ?? undefined;
        const leadId = typeof lead?.id === "string" ? lead.id : hold.lead_id ?? null;
        const threadId = await resolveVenueCoupleThreadId(supabase, venueId, {
          leadId,
        });
        const sendResult = await sendEmail({
          to: recipientEmail,
          subject: email.subject,
          text: email.text,
          html: email.html,
          replyTo: venueEmail,
          threadId: threadId ?? undefined,
          venueId,
        });
        if (!sendResult.ok) {
          throw new Error(sendResult.message ?? "Hold prospect email send failed");
        }

        const providerId =
          sendResult.method === "resend" ? sendResult.providerId ?? null : null;
        await supabase.from("notification_log").insert({
          venue_id: venueId,
          source_type: "task_reminder",
          source_id: reminderId,
          recipient_role: "lead",
          recipient_email: recipientEmail,
          channel: "email",
          status: "sent",
          subject: email.subject,
          body_preview: email.text.slice(0, 200),
          provider_message_id: providerId,
          sent_at: new Date().toISOString(),
        });
        // Prospect hold emails must appear in the lead conversation, same as
        // tour and payment reminders. Staff hold alerts stay internal-only.
        await recordExternalClientOutbound(supabase, {
          venueId,
          leadId,
          channel: "email",
          body: email.text,
          providerId,
          status: "accepted",
          sourceType: "hold_reminder",
          sourceId: reminderId,
        });
        await supabase
          .from("task_reminders")
          .update({ status: "sent", sent_at: new Date().toISOString() })
          .eq("id", reminderId);
        result.sent++;
        continue;
      }

      if (role === "coordinator") {
        const link = hold.lead_id ? `/leads/${hold.lead_id}` : "/calendar";
        const title = "Hold releases tomorrow";
        const body =
          `${leadName} — hold on ${holdDateLabel} auto-releases ${releaseDateLabel}.`;
        const { error: notifyError } = await supabase.rpc("create_venue_notification", {
          p_venue_id: venueId,
          p_event_id: null,
          p_type: HOLD_RELEASE_VENUE_NOTIFY_TYPE,
          p_title: title,
          p_body: body,
          p_link: link,
          p_emoji: "📅",
        });
        if (notifyError) {
          throw new Error(notifyError.message);
        }
        await supabase
          .from("task_reminders")
          .update({ status: "sent", sent_at: new Date().toISOString() })
          .eq("id", reminderId);
        result.sent++;
        continue;
      }

      await supabase.from("task_reminders").update({ status: "skipped" }).eq("id", reminderId);
      result.skipped++;
    } catch (err) {
      const disposition = await applyReminderDeliveryFailure(supabase, {
        reminderId,
        venueId,
        notifyRole: String(reminder.notify_role),
        channel: "email",
        attemptCountBefore,
        err,
      });
      result.errors.push(`Hold reminder ${reminderId}: ${disposition.message}`);
      result.failed++;
    }
  }

  return result;
}
