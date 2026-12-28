import type { SupabaseClient } from "@supabase/supabase-js";

import { pickNextOpenPaymentLine } from "@/lib/invoices/amount-due-now";

type Line = {
  schedule_id: string;
  amount: number;
  paid_amount: number | null;
  due_date: string | null;
  status: string;
  sort_order: number | null;
};

/** Invoice ids whose next installment is a bank payment that has not settled. */
export function pickProcessingInvoices(
  invoiceByPlan: Map<string, string>,
  lines: Line[],
): Set<string> {
  const byInvoice = new Map<string, Line[]>();
  for (const line of lines) {
    const invoiceId = invoiceByPlan.get(line.schedule_id);
    if (invoiceId) byInvoice.set(invoiceId, [...(byInvoice.get(invoiceId) ?? []), line]);
  }
  const result = new Set<string>();
  for (const [invoiceId, own] of byInvoice) {
    const next = pickNextOpenPaymentLine(
      own.map((l) => ({
        label: "",
        amount: Number(l.amount),
        paidAmount: l.paid_amount == null ? null : Number(l.paid_amount),
        dueDate: l.due_date,
        status: l.status,
        sortOrder: l.sort_order ?? 0,
      })),
    );
    if (next?.status === "processing") result.add(invoiceId);
  }
  return result;
}

/**
 * Starts from the venue's processing installments, which are few, so a long
 * document list costs nothing extra. A failed read keeps the ordinary label.
 */
export async function invoicesWithNextPaymentProcessing(
  supabase: SupabaseClient,
  venueId: string,
  invoiceIds: string[],
): Promise<Set<string>> {
  if (invoiceIds.length === 0) return new Set();
  const inFlight = await supabase
    .from("payment_line_items")
    .select("schedule_id, payment_schedules!inner(invoice_id, venue_id)")
    .eq("payment_schedules.venue_id", venueId)
    .eq("status", "processing");
  if (inFlight.error) {
    console.error("[invoicesWithNextPaymentProcessing]", inFlight.error.message);
    return new Set();
  }
  const shown = new Set(invoiceIds);
  const invoiceByPlan = new Map<string, string>();
  for (const row of (inFlight.data ?? []) as unknown as {
    schedule_id: string;
    payment_schedules: { invoice_id: string | null };
  }[]) {
    const invoiceId = row.payment_schedules?.invoice_id;
    if (invoiceId && shown.has(invoiceId)) invoiceByPlan.set(row.schedule_id, invoiceId);
  }
  if (invoiceByPlan.size === 0) return new Set();
  const { data, error } = await supabase
    .from("payment_line_items")
    .select("schedule_id, amount, paid_amount, due_date, status, sort_order")
    .in("schedule_id", [...invoiceByPlan.keys()]);
  if (error) {
    console.error("[invoicesWithNextPaymentProcessing]", error.message);
    return new Set();
  }
  return pickProcessingInvoices(invoiceByPlan, (data ?? []) as Line[]);
}
