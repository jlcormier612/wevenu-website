import { paymentDay } from "@/lib/payments/payment-day";

/**
 * Couple Payments date labels.
 * Due dates are date-only YYYY-MM-DD. paidAt arrives as a full ISO timestamp.
 * Both must format as a calendar date without producing "Invalid Date".
 */
export function formatPortalPaymentDate(value: string | null | undefined, timeZone?: string | null): string {
  const day = paymentDay(value, timeZone);
  if (!day) return "—";
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
