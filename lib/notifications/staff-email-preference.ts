/**
 * Whether the venue currently wants an email for this staff notification type.
 *
 * The preference is stamped onto the notification when it is created. A venue
 * can turn the toggle off after that, so the current setting has to be read
 * again before the email goes out. Defaults match create_venue_notification.
 */

const PREF_COLUMN: Record<string, string> = {
  new_lead: "pref_new_lead",
  possible_duplicate_inquiry: "pref_new_lead",
  rsvp_received: "pref_rsvp_received",
  task_completed_couple: "pref_task_completed",
  task_completed_vendor: "pref_task_completed",
  vendor_checked_in: "pref_vendor_checked_in",
  feedback_received: "pref_feedback_received",
  referral_received: "pref_referral_received",
  message_received: "pref_message_received",
  questionnaire_submitted: "pref_client_submitted_info",
  contract_signed: "pref_contract_signed",
  final_guest_count_submitted: "pref_final_guest_count_submitted",
  payment_failed: "pref_payment_failed",
  payment_received: "pref_payment_received",
  payment_overdue: "pref_payment_overdue",
  contract_requires_attention: "pref_contract_requires_attention",
  tour_scheduled: "pref_tour_scheduled",
  tour_reminder: "pref_tour_scheduled",
  tour_confirmed: "pref_tour_confirmed",
  proposal_accepted: "pref_proposal_accepted",
};

/** Brand-new venue with no preferences row: these stay off until Settings is opened. */
const OFF_WHEN_NO_PREFS_ROW = new Set([
  "questionnaire_submitted",
  "payment_received",
  "contract_signed",
  "final_guest_count_submitted",
]);

export async function currentStaffEmailEnabled(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  venueId: string,
  type: string,
): Promise<boolean> {
  const column = PREF_COLUMN[type];
  // Unknown types are emailed, same as create_venue_notification's else branch.
  if (!column) return true;

  const { data, error } = await supabase
    .from("venue_notification_preferences")
    .select(column)
    .eq("venue_id", venueId)
    .maybeSingle();
  if (error) throw new Error(`Could not read notification settings: ${error.message}`);
  if (!data) return !OFF_WHEN_NO_PREFS_ROW.has(type);
  return Boolean((data as Record<string, unknown>)[column]);
}
