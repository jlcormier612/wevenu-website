/**
 * Contract payment terms before a payment schedule exists: the venue's Settings
 * payment plan applied to the contracted total — the same seed Set up payments
 * pre-fills, so the contract and the later schedule agree.
 */
import type { VenueCommercialBookingPrefs } from "@/lib/booking-journey/venue-prefs";
import { resolveConfiguredPlanSeed } from "@/lib/payments/configured-plan-seed";
import type { PaymentTiming } from "@/lib/payments/constants";
import { formatTimingLabel } from "@/lib/payments/starters";

function contractDueLabel(timing: PaymentTiming): string {
  if (timing.type === "due_today" || timing.type === "at_booking") return "at signing";
  const label = formatTimingLabel(timing);
  return label.charAt(0).toLowerCase() + label.slice(1);
}

export function configuredPaymentTermsSummary(input: {
  prefs: Pick<
    VenueCommercialBookingPrefs,
    "remainingBalanceMode" | "defaultSchedulePresetId" | "defaultCustomSchedule"
  > & {
    /** When false, initial payment is a non-crediting booking retainer. */
    initialPaymentAppliesToBalance?: boolean;
  };
  contractedTotal: number;
  depositAmount: number;
  formatAmount: (n: number) => string;
}): string | null {
  if (!(input.contractedTotal > 0)) return null;
  // Booking retainer is a separate obligation — do not seed it as a deposit that
  // shrinks the rental payment plan (Oehme: $1,000 retainer + 100% rental plan).
  const appliesToBalance = input.prefs.initialPaymentAppliesToBalance !== false;
  const scheduleDeposit = appliesToBalance ? input.depositAmount : 0;
  const seed = resolveConfiguredPlanSeed({
    remainingBalanceMode: input.prefs.remainingBalanceMode,
    defaultSchedulePresetId: input.prefs.defaultSchedulePresetId,
    customSchedule: input.prefs.defaultCustomSchedule,
    invoiceTotal: input.contractedTotal,
    defaultDeposit: scheduleDeposit,
  });
  const rentalLines = seed.lines.filter((l) => l.amount > 0);
  const parts: string[] = [];
  if (!appliesToBalance && input.depositAmount > 0) {
    parts.push(
      `• Booking retainer: ${input.formatAmount(input.depositAmount)} — due at signing (does not apply toward venue rental)`,
    );
  }
  for (const l of rentalLines) {
    parts.push(`• ${l.label}: ${input.formatAmount(l.amount)} — due ${contractDueLabel(l.timing)}`);
  }
  if (parts.length === 0) return null;
  return parts.join("\n");
}
