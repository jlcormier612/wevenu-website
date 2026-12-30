/**
 * Day-before tour reminders for the venue and, when there is an email, the client.
 * Booking, reschedule, and a restored tour all use this same schedule.
 */

export const TOUR_REMINDER_LEAD_MS = 24 * 3600 * 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClient = any;

export type TourReminderTarget = {
  venueId: string;
  appointmentId: string;
  scheduledAt: string;
  contactEmail: string | null;
};

export function tourReminderAt(scheduledAt: string): string {
  return new Date(new Date(scheduledAt).getTime() - TOUR_REMINDER_LEAD_MS).toISOString();
}

/** True when this reminder was scheduled for the tour's current time. */
export function tourReminderMatchesSchedule(scheduledFor: string, scheduledAt: string): boolean {
  const reminderAt = new Date(scheduledFor).getTime();
  const expectedAt = new Date(tourReminderAt(scheduledAt)).getTime();
  return Number.isFinite(reminderAt) && Number.isFinite(expectedAt) && Math.abs(reminderAt - expectedAt) <= 60_000;
}

export function buildTourReminderRows(target: TourReminderTarget): Array<Record<string, unknown>> {
  const scheduledFor = tourReminderAt(target.scheduledAt);
  const rows: Array<Record<string, unknown>> = [
    {
      venue_id: target.venueId,
      tour_appointment_id: target.appointmentId,
      reminder_type: "upcoming",
      notify_role: "coordinator",
      scheduled_for: scheduledFor,
      status: "pending",
    },
  ];
  if (target.contactEmail) {
    rows.push({
      venue_id: target.venueId,
      tour_appointment_id: target.appointmentId,
      reminder_type: "upcoming",
      notify_role: "couple",
      scheduled_for: scheduledFor,
      status: "pending",
    });
  }
  return rows;
}

export async function cancelPendingTourReminders(client: DbClient, appointmentId: string): Promise<void> {
  await client
    .from("task_reminders")
    .update({ status: "cancelled" })
    .eq("tour_appointment_id", appointmentId)
    .eq("status", "pending");
}

export async function tourRemindersEnabledForVenue(client: DbClient, venueId: string): Promise<boolean> {
  const { data } = await client
    .from("venue_reminder_cadence")
    .select("tour_reminders_enabled")
    .eq("venue_id", venueId)
    .maybeSingle();
  if (!data) return true;
  return (data as { tour_reminders_enabled?: boolean | null }).tour_reminders_enabled !== false;
}

export async function scheduleTourRemindersForAppointment(
  client: DbClient,
  target: TourReminderTarget,
): Promise<void> {
  if (!target.appointmentId || !target.scheduledAt || !target.venueId) return;
  if (!(await tourRemindersEnabledForVenue(client, target.venueId))) return;
  await client.from("task_reminders").insert(buildTourReminderRows(target));
}

/** Drop reminders for the old time and schedule the day before the new time. */
export async function replaceTourReminders(client: DbClient, target: TourReminderTarget): Promise<void> {
  await cancelPendingTourReminders(client, target.appointmentId);
  await scheduleTourRemindersForAppointment(client, target);
}

/**
 * After a tour is restored to scheduled or confirmed, put the reminder back
 * unless one is already waiting or this tour time was already reminded.
 */
export async function restoreTourRemindersIfNeeded(
  client: DbClient,
  target: TourReminderTarget,
): Promise<void> {
  const { data } = await client
    .from("task_reminders")
    .select("id, status, scheduled_for")
    .eq("tour_appointment_id", target.appointmentId);
  const rows = (data ?? []) as { status: string; scheduled_for: string }[];
  if (rows.some((row) => row.status === "pending")) return;
  if (rows.some((row) => row.status === "sent" && tourReminderMatchesSchedule(row.scheduled_for, target.scheduledAt))) {
    return;
  }
  await scheduleTourRemindersForAppointment(client, target);
}
