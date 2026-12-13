/**
 * Optional reminder selection. Cron and Settings pass no scope.
 * A non-empty reminderIds list and a venueId are independent filters:
 * when both are set, a row must match both.
 * An empty reminderIds array does not filter by id.
 */
export type ReminderScope = {
  reminderIds?: string[];
  venueId?: string;
};

/**
 * The Supabase filter builder's own generics recurse if this helper is
 * generic over that builder. Keep the parameter wide so `next build`
 * can typecheck the call.
 */
export function applyReminderScope(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query: any,
  scope?: ReminderScope,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any {
  let next = query;
  if (scope?.reminderIds?.length) {
    next = query.in("id", scope.reminderIds);
  }
  if (scope?.venueId) {
    next = next.eq("venue_id", scope.venueId);
  }
  return next;
}

export type ReminderOwnerFilter = "task_tour" | "payment" | "contract" | "hold";

/**
 * Count due reminders that this processor owns but cannot claim yet
 * because of an active lease or retry backoff. Counted before claiming
 * so Send Now can distinguish "nothing due" from "waiting to retry".
 */
export async function countLeasedDueReminders(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  now: string,
  owner: ReminderOwnerFilter,
  scope?: ReminderScope,
): Promise<number> {
  let query = supabase
    .from("task_reminders")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending")
    .lte("scheduled_for", now)
    .gt("next_attempt_at", now);
  if (owner === "task_tour") {
    query = query
      .is("payment_line_item_id", null)
      .is("contract_id", null)
      .is("date_hold_id", null);
  } else if (owner === "payment") {
    query = query.not("payment_line_item_id", "is", null);
  } else if (owner === "contract") {
    query = query.not("contract_id", "is", null);
  } else {
    query = query.not("date_hold_id", "is", null);
  }
  query = applyReminderScope(query, scope);
  const { count } = await query;
  return count ?? 0;
}
