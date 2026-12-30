"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { createClient } from "@/integrations/supabase/server";
import {
  cancelLeftoverUpcomingRemindersOnClosedPaymentLines,
  getReminderCadence,
  normalizeBeforeDueOffsets,
  reconcileVenueBeforeDueReminders,
  type ReminderCadence,
} from "@/lib/notifications/obligations";

export async function updateReminderCadenceAction(
  patch: Partial<ReminderCadence>,
): Promise<{ ok: boolean }> {
  const supabase = await createClient();

  const paymentOffsets =
    patch.paymentBeforeDueOffsets !== undefined
      ? normalizeBeforeDueOffsets(patch.paymentBeforeDueOffsets)
      : null;
  const contractOffsets =
    patch.contractBeforeDueOffsets !== undefined
      ? normalizeBeforeDueOffsets(patch.contractBeforeDueOffsets)
      : null;

  const { data, error } = await supabase.rpc("update_reminder_cadence", {
    p_payment_before_due_offsets: paymentOffsets,
    p_payment_after_due_cadence: patch.paymentAfterDueCadence ?? null,
    p_contract_before_due_offsets: contractOffsets,
    p_task_after_due_cadence: patch.taskAfterDueCadence ?? null,
    p_tour_reminders_enabled: patch.tourRemindersEnabled ?? null,
  });
  if (error) return { ok: false };
  const ok = (data as { ok: boolean } | null)?.ok ?? false;
  if (!ok) return { ok: false };

  // Cadence row is saved — return immediately so the Settings checkboxes stay
  // snappy. Rescheduling pending reminders can touch every open payment /
  // contract for the venue; do that (and revalidate) after the response.
  const needsReconcile = paymentOffsets !== null || contractOffsets !== null || patch.tourRemindersEnabled !== undefined;
  const needsClosedLineCleanup = patch.paymentAfterDueCadence !== undefined;
  after(() => {
    void (async () => {
      try {
        if (needsReconcile || needsClosedLineCleanup) {
          const { data: venueId } = await supabase.rpc("current_user_venue_id");
          if (venueId) {
            if (needsReconcile) {
              const cadence = await getReminderCadence();
              await reconcileVenueBeforeDueReminders(supabase, venueId as string, cadence);
            } else {
              await cancelLeftoverUpcomingRemindersOnClosedPaymentLines(supabase, venueId as string);
            }
          }
        }
        revalidatePath("/settings/communications");
      } catch (err) {
        console.error(
          JSON.stringify({
            event: "reminder_cadence_reconcile_failed",
            message: err instanceof Error ? err.message : "unknown",
          }),
        );
      }
    })();
  });

  return { ok: true };
}
