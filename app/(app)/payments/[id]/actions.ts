"use server";

import { revalidatePath } from "next/cache";

import type { AdjustableDraftLine } from "@/lib/payments/adjust-remaining-plan";
import {
  addLineItem,
  addReviewInstallment,
  adjustRemainingPaymentPlan,
  cancelLineItem_,
  collectRemainingBalanceManually,
  deleteLineItem_,
  keepExistingSchedule,
  markLineItemPaid,
  previewRemainingPaymentPlanAdjustment,
  refundLineItem_,
  regeneratePaymentSchedule,
  replacePendingScheduleLines,
  updateLineItem_,
} from "@/lib/payments/service";
import type {
  AddLineItemResult,
  LineItemInput,
  MarkPaidInput,
  PaymentActionResult,
} from "@/lib/payments/types";

function revalidate(scheduleId: string) {
  revalidatePath(`/payments/${scheduleId}`);
  revalidatePath("/payments");
}

export async function disableScheduleAutopayAction(scheduleId: string): Promise<PaymentActionResult> {
  const { getCurrentUserRole, getCurrentVenue } = await import("@/lib/venue/service");
  const role = await getCurrentUserRole();
  if (role === "staff") return { ok: false, message: "Staff cannot change autopay." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Venue not found." };
  const { disableAutopay } = await import("@/lib/payments/autopay-service");
  const result = await disableAutopay({ venueId: venue.id, scheduleId, by: "venue" });
  if (result.ok) revalidate(scheduleId);
  return result;
}

export async function addLineItemAction(scheduleId: string, input: LineItemInput): Promise<AddLineItemResult> {
  const result = await addLineItem(scheduleId, input);
  if (result.ok) revalidate(scheduleId);
  return result;
}

export async function updateLineItemAction(itemId: string, scheduleId: string, input: LineItemInput): Promise<PaymentActionResult> {
  const result = await updateLineItem_(itemId, scheduleId, input);
  if (result.ok) revalidate(scheduleId);
  return result;
}

export async function markPaidAction(itemId: string, scheduleId: string, input: MarkPaidInput): Promise<PaymentActionResult> {
  const result = await markLineItemPaid(itemId, scheduleId, input);
  if (result.ok) {
    revalidate(scheduleId);
    // Payment received = commitment milestone — find lead and refresh
    void (async () => {
      try {
        const { createClient } = await import("@/integrations/supabase/server");
        const supabase = await createClient();
        const { data: sched } = await supabase.from("payment_schedules")
          .select("client_id").eq("id", scheduleId).maybeSingle<{ client_id: string | null }>();
        if (!sched?.client_id) return;
        const { data: client } = await supabase.from("clients")
          .select("lead_id").eq("id", sched.client_id).maybeSingle<{ lead_id: string | null }>();
        if (!client?.lead_id) return;
        const { refreshLeadScore } = await import("@/lib/leads/scores");
        await refreshLeadScore(client.lead_id);
      } catch { /* non-blocking */ }
    })();
  }
  return result;
}

export async function cancelItemAction(itemId: string, scheduleId: string): Promise<PaymentActionResult> {
  const result = await cancelLineItem_(itemId);
  if (result.ok) revalidate(scheduleId);
  return result;
}

export async function deleteItemAction(itemId: string, scheduleId: string): Promise<PaymentActionResult> {
  const result = await deleteLineItem_(itemId);
  if (result.ok) revalidate(scheduleId);
  return result;
}

export async function refundItemAction(
  itemId: string,
  scheduleId: string,
  refundAmount: number,
  reason?: string,
  stillOwed = true,
): Promise<PaymentActionResult> {
  const result = await refundLineItem_(itemId, scheduleId, refundAmount, reason, stillOwed);
  if (result.ok) {
    revalidate(scheduleId);
    revalidatePath("/invoices");
    revalidatePath("/dashboard");
  }
  return result;
}

// ---- Phase 3c: Payment Plan review resolutions -------------------------------

export async function keepExistingScheduleAction(scheduleId: string): Promise<PaymentActionResult> {
  const result = await keepExistingSchedule(scheduleId);
  if (result.ok) revalidate(scheduleId);
  return result;
}

export async function collectRemainingBalanceManuallyAction(scheduleId: string): Promise<PaymentActionResult> {
  const result = await collectRemainingBalanceManually(scheduleId);
  if (result.ok) revalidate(scheduleId);
  return result;
}

export async function regeneratePaymentScheduleAction(scheduleId: string, presetId: string): Promise<PaymentActionResult> {
  const result = await regeneratePaymentSchedule(scheduleId, presetId);
  if (result.ok) revalidate(scheduleId);
  return result;
}

export async function addReviewInstallmentAction(scheduleId: string, input: LineItemInput): Promise<AddLineItemResult> {
  const result = await addReviewInstallment(scheduleId, input);
  if (result.ok) revalidate(scheduleId);
  return result;
}

export async function replacePendingScheduleLinesAction(
  scheduleId: string,
  lines: { label: string; amount: string; dueDate: string; obligationKind: import("@/lib/payments/types").PaymentObligationKind }[],
  invoiceId?: string,
): Promise<PaymentActionResult> {
  const result = await replacePendingScheduleLines(scheduleId, lines);
  if (result.ok) {
    revalidate(scheduleId);
    revalidatePath("/invoices");
    if (invoiceId) revalidatePath(`/invoices/${invoiceId}`);
  }
  return result;
}

export async function previewRemainingPaymentPlanAdjustmentAction(
  scheduleId: string,
  proposedRemaining: AdjustableDraftLine[],
) {
  return previewRemainingPaymentPlanAdjustment(scheduleId, proposedRemaining);
}

export async function adjustRemainingPaymentPlanAction(
  scheduleId: string,
  proposedRemaining: AdjustableDraftLine[],
  invoiceId?: string,
): Promise<PaymentActionResult> {
  const result = await adjustRemainingPaymentPlan(scheduleId, proposedRemaining);
  if (result.ok) {
    revalidate(scheduleId);
    revalidatePath("/invoices");
    if (invoiceId) revalidatePath(`/invoices/${invoiceId}`);
  }
  return result;
}
