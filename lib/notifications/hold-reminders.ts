/**
 * Wave 1 hold-release reminders — schedule/cancel T-1 rows on task_reminders.
 * Delivery lives in processHoldReminders (hold-reminder-engine.ts).
 */
import { scheduledReminderAt } from "@/lib/notifications/schedule-times";
import { venueCalendarDateFromValue } from "@/lib/venue/timezone";

export const HOLD_RELEASE_REMINDER_TYPE = "upcoming" as const;
export const HOLD_RELEASE_VENUE_NOTIFY_TYPE = "hold_release_upcoming" as const;
/** Fixed Wave 1 cadence: one day before auto-release. */
export const HOLD_RELEASE_BEFORE_OFFSET_DAYS = -1;

export type HoldReleaseReminderFlags = {
  remindProspectBeforeRelease: boolean;
  remindVenueBeforeRelease: boolean;
};

export type HoldForReminderSync = {
  id: string;
  venueId: string;
  leadId: string | null;
  status: string;
  expiresAt: string | null;
  remindProspectBeforeRelease: boolean;
  remindVenueBeforeRelease: boolean;
};

/** Normalize flags: no auto-release → both false; no lead email → prospect off. */
export function normalizeHoldReleaseReminderFlags(input: {
  expiresAt: string | null | undefined;
  remindProspectBeforeRelease?: boolean;
  remindVenueBeforeRelease?: boolean;
  /** When false, prospect flag is forced off. Omit to leave prospect as requested. */
  leadHasEmail?: boolean;
}): HoldReleaseReminderFlags {
  const expires = typeof input.expiresAt === "string" ? input.expiresAt.trim() : "";
  if (!expires) {
    return { remindProspectBeforeRelease: false, remindVenueBeforeRelease: false };
  }
  const wantProspect = input.remindProspectBeforeRelease === true;
  const prospectOk = wantProspect && input.leadHasEmail !== false;
  return {
    remindProspectBeforeRelease: prospectOk,
    remindVenueBeforeRelease: input.remindVenueBeforeRelease === true,
  };
}

/** Release calendar date (YYYY-MM-DD) in venue TZ from stored expires_at. */
export function holdReleaseCalendarDate(
  expiresAt: string | null | undefined,
  timezone: string | null,
): string | null {
  if (!expiresAt?.trim()) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(expiresAt.trim())) return expiresAt.trim();
  return venueCalendarDateFromValue(expiresAt, timezone);
}

export type HoldReminderInsertRow = {
  venue_id: string;
  date_hold_id: string;
  reminder_type: typeof HOLD_RELEASE_REMINDER_TYPE;
  notify_role: "lead" | "coordinator";
  scheduled_for: string;
  status: "pending";
};

/**
 * Build T-1 insert rows. Skips channels that are off.
 * Drops rows whose scheduled_for is not strictly in the future.
 */
export function buildHoldReleaseReminderRows(input: {
  venueId: string;
  holdId: string;
  releaseDate: string;
  timezone: string | null;
  remindProspect: boolean;
  remindVenue: boolean;
  now?: Date;
}): HoldReminderInsertRow[] {
  const now = input.now ?? new Date();
  const scheduledFor = scheduledReminderAt(
    input.releaseDate,
    HOLD_RELEASE_BEFORE_OFFSET_DAYS,
    input.timezone,
  );
  if (!(new Date(scheduledFor) > now)) return [];

  const rows: HoldReminderInsertRow[] = [];
  if (input.remindProspect) {
    rows.push({
      venue_id: input.venueId,
      date_hold_id: input.holdId,
      reminder_type: HOLD_RELEASE_REMINDER_TYPE,
      notify_role: "lead",
      scheduled_for: scheduledFor,
      status: "pending",
    });
  }
  if (input.remindVenue) {
    rows.push({
      venue_id: input.venueId,
      date_hold_id: input.holdId,
      reminder_type: HOLD_RELEASE_REMINDER_TYPE,
      notify_role: "coordinator",
      scheduled_for: scheduledFor,
      status: "pending",
    });
  }
  return rows;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbClient = any;

/** Cancel pending hold-release reminders for one hold. */
export async function cancelPendingHoldReleaseReminders(
  client: DbClient,
  holdId: string,
): Promise<void> {
  await client
    .from("task_reminders")
    .update({ status: "cancelled" })
    .eq("date_hold_id", holdId)
    .eq("status", "pending");
}

/**
 * Reschedule Wave 1 hold-release reminders from the hold's current flags.
 * Always cancels pending first (idempotent).
 */
export async function syncHoldReleaseReminders(
  client: DbClient,
  hold: HoldForReminderSync,
  timezone: string | null,
  opts?: { leadHasEmail?: boolean; now?: Date },
): Promise<{ cancelled: boolean; inserted: number }> {
  await cancelPendingHoldReleaseReminders(client, hold.id);

  if (hold.status !== "active") {
    return { cancelled: true, inserted: 0 };
  }

  const flags = normalizeHoldReleaseReminderFlags({
    expiresAt: hold.expiresAt,
    remindProspectBeforeRelease: hold.remindProspectBeforeRelease,
    remindVenueBeforeRelease: hold.remindVenueBeforeRelease,
    leadHasEmail: opts?.leadHasEmail,
  });

  if (!flags.remindProspectBeforeRelease && !flags.remindVenueBeforeRelease) {
    return { cancelled: true, inserted: 0 };
  }

  const releaseDate = holdReleaseCalendarDate(hold.expiresAt, timezone);
  if (!releaseDate) {
    return { cancelled: true, inserted: 0 };
  }

  const rows = buildHoldReleaseReminderRows({
    venueId: hold.venueId,
    holdId: hold.id,
    releaseDate,
    timezone,
    remindProspect: flags.remindProspectBeforeRelease,
    remindVenue: flags.remindVenueBeforeRelease,
    now: opts?.now,
  });

  if (rows.length === 0) {
    return { cancelled: true, inserted: 0 };
  }

  const { error } = await client.from("task_reminders").insert(rows);
  if (error) throw error;
  return { cancelled: true, inserted: rows.length };
}
