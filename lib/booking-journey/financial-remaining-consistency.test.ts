/**
 * Regression: outstanding remaining must follow payment-plan / invoice obligation
 * after discount/tax, not package selection.totalAmount alone (Grace $6200 vs $6168.75).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildBookingJourney,
  obligationTotalFromPlanOrSelection,
  recordedPaidFromLines,
  type JourneyPaymentLine,
} from "@/lib/booking-journey/model";
import type { CommercialSelection } from "@/lib/commercial-selections/types";
import { DEFAULT_COMMERCIAL_BOOKING_PREFS } from "@/lib/booking-journey/venue-prefs";

function selection(total: number, deposit: number): CommercialSelection {
  return {
    id: "sel-1",
    venueId: "v1",
    leadId: null,
    clientId: "c1",
    eventId: null,
    name: "Signature Wedding",
    packageAmount: total,
    totalAmount: total,
    depositAmount: deposit,
    depositPercent: null,
    status: "selected",
    taxApplied: false,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  } as unknown as CommercialSelection;
}


describe("financial remaining consistency", () => {
  it("uses plan total 7968.75 − paid 1800 = 6168.75, not package 8000 − 1800", () => {
    const lines: JourneyPaymentLine[] = [
      {
        obligationKind: "deposit",
        status: "paid",
        amount: 1800,
        paidAmount: 1800,
        label: "Initial Payment",
      },
      { obligationKind: null, status: "pending", amount: 2056.25, label: "Installment 1" },
      { obligationKind: null, status: "pending", amount: 2056.25, label: "Installment 2" },
      { obligationKind: "final", status: "pending", amount: 2056.25, label: "Final" },
    ];
    assert.equal(obligationTotalFromPlanOrSelection(lines, 8000), 7968.75);
    assert.equal(recordedPaidFromLines(lines), 1800);

    const j = buildBookingJourney({
      selection: selection(8000, 1800),
      contract: { id: "ct", status: "signed", venueSigned: true, requiredClientTotal: 2, requiredClientSigned: 2 },
      paymentLines: lines,
      portalInvited: false,
      planningStarted: false,
      prefs: {
        ...DEFAULT_COMMERCIAL_BOOKING_PREFS,
        agreementMethod: "contract",
        collectInitialPayment: true,
        initialPaymentRequired: true,
        remainingBalanceMode: "plan",
      },
    });
    assert.match(j.direction, /\$6,168\.75/);
    assert.doesNotMatch(j.direction, /\$6,200/);
    assert.equal(j.remainingSummary, "$6,168.75");
    assert.match(j.packageSummary ?? "", /\$8,000/);
  });
});
