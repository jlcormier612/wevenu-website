import {
  CADENCE_DEFAULTS,
  cadenceIntervalDays,
  type AfterDueCadenceLabel,
} from "@/lib/notifications/reminder-cadence";

/**
 * The venue's current "overdue" reminder setting, in days. null = don't send.
 *
 * A repeating reminder keeps the interval it was created with, so the setting
 * has to be read again at send time. Otherwise "Don't send" would only affect
 * reminders that haven't started yet.
 */
export async function currentAfterDueIntervalDays(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  venueId: string,
  kind: "payment" | "task",
): Promise<number | null> {
  const { data, error } = await supabase.from("venue_reminder_cadence")
    .select("payment_after_due_cadence, task_after_due_cadence")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error) throw new Error(`Could not read reminder settings: ${error.message}`);
  const label = (kind === "payment" ? data?.payment_after_due_cadence : data?.task_after_due_cadence) as
    | AfterDueCadenceLabel
    | undefined;
  return cadenceIntervalDays(
    label ?? (kind === "payment" ? CADENCE_DEFAULTS.paymentAfterDueCadence : CADENCE_DEFAULTS.taskAfterDueCadence),
  );
}
