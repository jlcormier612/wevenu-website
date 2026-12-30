/**
 * Payments list filters — Clients/Bookings time model + Contracts-pattern status row.
 *
 * All / Action Required / lifecycle pills are the **current & upcoming** working
 * list (event date ≥ today, or undated). Past is its own historical bucket —
 * same idea as Bookings “All Bookings” vs “Past”.
 */
import { eventDateBucket } from "@/lib/lists/event-date-buckets";
import type { PaymentScheduleSummary } from "@/lib/payments/types";

export type PaymentListFilterKey =
  | "all"
  | "action_required"
  | "on_track"
  | "partially_paid"
  | "paid_in_full"
  | "no_payments"
  | "past";

/**
 * Order: working list first (All + status), Past last as history.
 */
export const PAYMENT_LIST_FILTERS: { value: PaymentListFilterKey; label: string }[] = [
  { value: "all", label: "All" },
  { value: "action_required", label: "Action Required" },
  { value: "on_track", label: "On Track" },
  { value: "partially_paid", label: "Partially Paid" },
  { value: "paid_in_full", label: "Paid in Full" },
  { value: "no_payments", label: "No Payments" },
  { value: "past", label: "Past" },
];

/** Default: All — current/upcoming working list (not history). */
export const DEFAULT_PAYMENT_LIST_FILTER: PaymentListFilterKey = "all";

export function isPastPaymentSchedule(
  s: Pick<PaymentScheduleSummary, "eventDate">,
  today: string,
): boolean {
  return eventDateBucket(s.eventDate, today) === "past";
}

/** Needs venue attention: overdue / refunded / partially refunded (exclude reporting-excluded). */
export function isVenueActionRequiredSchedule(s: PaymentScheduleSummary): boolean {
  return s.scheduleStatus === "attention" && !s.excludeFromBusinessReporting;
}

/** Money received and balance remains — authoritative from aggregates. */
export function isPartiallyPaidSchedule(s: PaymentScheduleSummary): boolean {
  return s.totalPaid > 0.009 && s.balance > 0.009;
}

export function paymentScheduleFilterKey(
  s: PaymentScheduleSummary,
): Exclude<PaymentListFilterKey, "all" | "action_required" | "past"> | null {
  if (s.scheduleStatus === "voided") return null;
  if (s.scheduleStatus === "complete") return "paid_in_full";
  if (s.scheduleStatus === "no_payments") return "no_payments";
  if (isPartiallyPaidSchedule(s)) return "partially_paid";
  return "on_track";
}

/**
 * @param today Venue-local YYYY-MM-DD — required so Past vs working list stay consistent.
 */
export function paymentMatchesListFilter(
  s: PaymentScheduleSummary,
  filter: PaymentListFilterKey,
  today: string,
): boolean {
  const past = isPastPaymentSchedule(s, today);
  if (filter === "past") return past;
  // Working-list pills never include past event dates.
  if (past) return false;

  if (filter === "all") return true;
  if (filter === "action_required") return isVenueActionRequiredSchedule(s);
  // Overdue / refunded plans are Action Required. They are not On Track,
  // even when no money has been received yet. Partially paid stays in
  // Partially Paid (and also Action Required when a line is overdue).
  if (filter === "on_track") {
    return s.scheduleStatus === "on_track" && !isPartiallyPaidSchedule(s);
  }
  return paymentScheduleFilterKey(s) === filter;
}

export function paymentMatchesListSearch(
  s: Pick<PaymentScheduleSummary, "title" | "clientName" | "invoiceNumber">,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [s.title, s.clientName, s.invoiceNumber].some((v) => v?.toLowerCase().includes(q));
}

export function parsePaymentListFilter(raw: string | undefined): PaymentListFilterKey {
  if (!raw) return DEFAULT_PAYMENT_LIST_FILTER;
  // Back-compat: prior ?filter=attention → Action Required
  if (raw === "attention") return "action_required";
  if (PAYMENT_LIST_FILTERS.some((f) => f.value === raw)) {
    return raw as PaymentListFilterKey;
  }
  return DEFAULT_PAYMENT_LIST_FILTER;
}

export function countVenueActionRequiredSchedules(
  schedules: readonly PaymentScheduleSummary[],
  today: string,
): number {
  return schedules.filter((s) => paymentMatchesListFilter(s, "action_required", today)).length;
}
