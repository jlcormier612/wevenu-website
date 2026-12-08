import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import { getCurrentVenue } from "@/lib/venue/service";

/**
 * reminder engines write notification_log.source_type = task_reminder
 * for task, tour, payment, and contract reminder sends. System digests
 * and venue-notification emails use source_type = system and must not
 * count as reminder metrics.
 */
export const REMINDER_LOG_SOURCE_TYPE = "task_reminder";

export type NotificationStats = {
  /** Pending reminders scheduled in the future (not yet due). */
  waitingFuture: number;
  /** Pending reminders due now and eligible to send (next_attempt_at <= now). */
  dueNow: number;
  /** Pending reminders due by schedule but deferred by lease or retry backoff. */
  deferredNow: number;
  /** Convenience: waitingFuture + dueNow + deferredNow. */
  pendingReminders: number;
  sentLast24h: number;
  failedLast24h: number;
  lastSentAt: string | null;
  /** Next future pending reminder, if any. */
  nextScheduledFor: string | null;
};

export const EMPTY_NOTIFICATION_STATS: NotificationStats = {
  waitingFuture: 0,
  dueNow: 0,
  deferredNow: 0,
  pendingReminders: 0,
  sentLast24h: 0,
  failedLast24h: 0,
  lastSentAt: null,
  nextScheduledFor: null,
};

/** Pure helper for tests — classify a pending reminder vs now. */
export function classifyPendingReminder(
  scheduledForIso: string,
  nowMs: number = Date.now(),
  nextAttemptAtIso?: string | null,
): "waiting_future" | "due_now" | "deferred" {
  if (new Date(scheduledForIso).getTime() > nowMs) return "waiting_future";
  if (nextAttemptAtIso && new Date(nextAttemptAtIso).getTime() > nowMs) return "deferred";
  return "due_now";
}

export async function getNotificationStats(): Promise<NotificationStats> {
  if (!isSupabaseConfigured) return { ...EMPTY_NOTIFICATION_STATS };
  const venue = await getCurrentVenue();
  if (!venue) return { ...EMPTY_NOTIFICATION_STATS };
  const supabase = await createClient();
  const since24h = new Date(Date.now() - 86_400_000).toISOString();
  const nowIso = new Date().toISOString();

  const [
    futureResult,
    dueResult,
    deferredResult,
    sentResult,
    failedResult,
    lastResult,
    nextResult,
  ] = await Promise.all([
    supabase.from("task_reminders").select("id", { count: "exact", head: true })
      .eq("venue_id", venue.id).eq("status", "pending").gt("scheduled_for", nowIso),
    supabase.from("task_reminders").select("id", { count: "exact", head: true })
      .eq("venue_id", venue.id).eq("status", "pending")
      .lte("scheduled_for", nowIso).lte("next_attempt_at", nowIso),
    supabase.from("task_reminders").select("id", { count: "exact", head: true })
      .eq("venue_id", venue.id).eq("status", "pending")
      .lte("scheduled_for", nowIso).gt("next_attempt_at", nowIso),
    supabase.from("notification_log").select("id", { count: "exact", head: true })
      .eq("venue_id", venue.id).eq("source_type", REMINDER_LOG_SOURCE_TYPE)
      .eq("status", "sent").gte("sent_at", since24h),
    supabase.from("notification_log").select("id", { count: "exact", head: true })
      .eq("venue_id", venue.id).eq("source_type", REMINDER_LOG_SOURCE_TYPE)
      .eq("status", "failed").gte("sent_at", since24h),
    supabase.from("notification_log").select("sent_at")
      .eq("venue_id", venue.id).eq("source_type", REMINDER_LOG_SOURCE_TYPE)
      .eq("status", "sent")
      .order("sent_at", { ascending: false }).limit(1).maybeSingle<{ sent_at: string }>(),
    supabase.from("task_reminders").select("scheduled_for")
      .eq("venue_id", venue.id).eq("status", "pending").gt("scheduled_for", nowIso)
      .order("scheduled_for", { ascending: true }).limit(1)
      .maybeSingle<{ scheduled_for: string }>(),
  ]);

  const waitingFuture = futureResult.count ?? 0;
  const dueNow = dueResult.count ?? 0;
  const deferredNow = deferredResult.count ?? 0;

  return {
    waitingFuture,
    dueNow,
    deferredNow,
    pendingReminders: waitingFuture + dueNow + deferredNow,
    sentLast24h: sentResult.count ?? 0,
    failedLast24h: failedResult.count ?? 0,
    lastSentAt: lastResult.data?.sent_at ?? null,
    nextScheduledFor: nextResult.data?.scheduled_for ?? null,
  };
}
