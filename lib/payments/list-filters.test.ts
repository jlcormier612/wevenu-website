import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { deriveScheduleStatus } from "@/lib/payments/constants";
import {
  DEFAULT_PAYMENT_LIST_FILTER,
  PAYMENT_LIST_FILTERS,
  isPartiallyPaidSchedule,
  isVenueActionRequiredSchedule,
  parsePaymentListFilter,
  paymentMatchesListFilter,
  paymentMatchesListSearch,
  paymentScheduleFilterKey,
} from "@/lib/payments/list-filters";
import type { PaymentScheduleSummary } from "@/lib/payments/types";

const TODAY = "2026-12-15";

function schedule(
  overrides: Partial<PaymentScheduleSummary> = {},
): PaymentScheduleSummary {
  return {
    id: "s1",
    venueId: "v1",
    clientId: "c1",
    eventId: null,
    invoiceId: "i1",
    title: "Essential Wedding payments",
    totalAmount: 32000,
    currency: "USD",
    notes: null,
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
    clientName: "Minnie Mouse & Mickey Mouse",
    eventDate: "2027-10-01",
    bookedAt: null,
    acknowledgedInvoiceTotal: null,
    totalPaid: 0,
    balance: 32000,
    overdueCount: 0,
    refundedCount: 0,
    partiallyRefundedCount: 0,
    pendingCount: 4,
    scheduleStatus: "on_track",
    overpaid: 0,
    ...overrides,
  };
}

describe("payment list filters", () => {
  it("J/K — All is first; Action Required is second; default is All", () => {
    assert.equal(PAYMENT_LIST_FILTERS[0]?.value, "all");
    assert.equal(PAYMENT_LIST_FILTERS[0]?.label, "All");
    assert.equal(PAYMENT_LIST_FILTERS[1]?.value, "action_required");
    assert.equal(DEFAULT_PAYMENT_LIST_FILTER, "all");
    assert.equal(parsePaymentListFilter(undefined), "all");
    assert.equal(parsePaymentListFilter("attention"), "action_required");
  });

  it("J — All matches every schedule including paid and ordinary", () => {
    const rows = [
      schedule({ scheduleStatus: "complete", totalPaid: 32000, balance: 0 }),
      schedule({ scheduleStatus: "on_track" }),
      schedule({ scheduleStatus: "attention", overdueCount: 1 }),
      schedule({ scheduleStatus: "no_payments", pendingCount: 0, balance: 0, totalAmount: 0 }),
    ];
    assert.equal(rows.filter((s) => paymentMatchesListFilter(s, "all", TODAY)).length, 4);
  });

  it("L — Action Required shows only attention schedules (not reporting-excluded)", () => {
    const overdue = schedule({ scheduleStatus: "attention", overdueCount: 1 });
    const excluded = schedule({
      id: "ex",
      scheduleStatus: "attention",
      overdueCount: 1,
      excludeFromBusinessReporting: true,
    });
    const onTrack = schedule({ scheduleStatus: "on_track" });
    assert.equal(isVenueActionRequiredSchedule(overdue), true);
    assert.equal(isVenueActionRequiredSchedule(excluded), false);
    assert.equal(paymentMatchesListFilter(overdue, "action_required", TODAY), true);
    assert.equal(paymentMatchesListFilter(excluded, "action_required", TODAY), false);
    assert.equal(paymentMatchesListFilter(onTrack, "action_required", TODAY), false);
  });

  it("M — lifecycle filters use authoritative scheduleStatus + paid/balance", () => {
    const unpaid = schedule({ scheduleStatus: "on_track", totalPaid: 0, balance: 32000 });
    const partial = schedule({
      scheduleStatus: "on_track",
      totalPaid: 8000,
      balance: 24000,
    });
    const paid = schedule({
      scheduleStatus: "complete",
      totalPaid: 32000,
      balance: 0,
    });
    const empty = schedule({
      scheduleStatus: "no_payments",
      totalPaid: 0,
      balance: 0,
      pendingCount: 0,
    });
    assert.equal(paymentScheduleFilterKey(unpaid), "on_track");
    assert.equal(paymentScheduleFilterKey(partial), "partially_paid");
    assert.equal(isPartiallyPaidSchedule(partial), true);
    assert.equal(paymentScheduleFilterKey(paid), "paid_in_full");
    assert.equal(paymentScheduleFilterKey(empty), "no_payments");
    assert.equal(paymentMatchesListFilter(partial, "partially_paid", TODAY), true);
    assert.equal(paymentMatchesListFilter(partial, "on_track", TODAY), false);
    assert.equal(paymentMatchesListFilter(paid, "paid_in_full", TODAY), true);
  });

  it("N — search works within filtered population", () => {
    const a = schedule({ clientName: "Minnie Mouse", title: "Garden payments" });
    const b = schedule({ id: "s2", clientName: "Wilma", title: "Essential Wedding payments" });
    const pool = [a, b].filter((s) => paymentMatchesListFilter(s, "all", TODAY));
    const found = pool.filter((s) => paymentMatchesListSearch(s, "minnie"));
    assert.equal(found.length, 1);
    assert.equal(found[0]?.id, "s1");
    assert.equal(paymentMatchesListSearch(b, "essential"), true);
  });

  it("a voided plan is only under All, never On Track or Action Required", () => {
    const items = [{ status: "pending" }, { status: "overdue" }] as never;
    assert.equal(deriveScheduleStatus(items, "sent"), "attention");
    assert.equal(deriveScheduleStatus(items, "void"), "voided");
    const voided = schedule({ scheduleStatus: "voided", totalPaid: 500, balance: 0 });
    assert.equal(paymentMatchesListFilter(voided, "all", TODAY), true);
    for (const f of ["on_track", "action_required", "partially_paid", "paid_in_full", "no_payments"] as const) {
      assert.equal(paymentMatchesListFilter(voided, f, TODAY), false, f);
    }
  });

  it("a partly paid installment past its date needs attention, until nothing is owed", () => {
    const line = { status: "partially_paid", amount: 10, paidAmount: 4, dueDate: "2026-12-14" };
    const status = (overrides: object, invoice = "partially_paid") =>
      deriveScheduleStatus([{ ...line, ...overrides }] as never, invoice, TODAY);
    assert.equal(status({}), "attention");
    assert.equal(status({ dueDate: TODAY }), "attention");
    assert.equal(status({ dueDate: null }), "on_track");
    assert.equal(status({}, "paid"), "complete");
    assert.equal(status({}, "void"), "voided");
    assert.equal(status({ dueDate: TODAY }), "attention");
    assert.equal(status({ dueDate: TODAY }, "draft"), "on_track");
    assert.equal(status({ status: "overdue", dueDate: "2026-12-14" }, "draft"), "on_track");
    // The list, the plan page and the menu badge must agree.
    assert.match(readFileSync("lib/payments/service.ts", "utf8"), /deriveScheduleStatus\(items, s\.invoiceStatus, today\)/);
    assert.match(readFileSync("lib/payments/service.ts", "utf8"), /repo\.getSchedule\(supabase, venue\.id, id, venueToday\(venue\.timezone\)\)/);
    assert.match(readFileSync("lib/navigation/attention-service.ts", "utf8"), /isInstallmentOverdue\(/);
  });

  it("the plan and invoice screens show no next payment once voided", () => {
    const detail = readFileSync("components/payments/payment-schedule-detail.tsx", "utf8");
    assert.match(detail, /\{!invoiceVoid && \(\(\) => \{\s*const next = items/);
    assert.match(readFileSync("components/invoices/invoice-detail.tsx", "utf8"), /\{status === "void" \? \([\s\S]{0,250}Nothing due/);
  });

  it("On Track excludes overdue attention schedules", () => {
    const overdue = schedule({
      scheduleStatus: "attention",
      overdueCount: 1,
      totalPaid: 0,
      balance: 32000,
    });
    assert.equal(paymentMatchesListFilter(overdue, "on_track", TODAY), false);
    assert.equal(paymentMatchesListFilter(overdue, "action_required", TODAY), true);
    assert.equal(paymentMatchesListFilter(overdue, "all", TODAY), true);
    const future = schedule({ scheduleStatus: "on_track", totalPaid: 0, balance: 32000 });
    assert.equal(paymentMatchesListFilter(future, "on_track", TODAY), true);
    const partialOverdue = schedule({
      scheduleStatus: "attention",
      overdueCount: 1,
      totalPaid: 8000,
      balance: 24000,
    });
    assert.equal(paymentMatchesListFilter(partialOverdue, "partially_paid", TODAY), true);
    assert.equal(paymentMatchesListFilter(partialOverdue, "on_track", TODAY), false);
    assert.equal(paymentMatchesListFilter(partialOverdue, "paid_in_full", TODAY), false);
    assert.equal(paymentMatchesListFilter(partialOverdue, "action_required", TODAY), true);
  });

  it("G-compatible — $8k of $32k is Partially Paid, not Paid in Full", () => {
    const s = schedule({ totalPaid: 8000, balance: 24000, scheduleStatus: "on_track" });
    assert.equal(paymentMatchesListFilter(s, "partially_paid", TODAY), true);
    assert.equal(paymentMatchesListFilter(s, "paid_in_full", TODAY), false);
  });

  it("All is current/upcoming only; Past is its own historical bucket", () => {
    assert.equal(PAYMENT_LIST_FILTERS.at(-1)?.value, "past");
    const current = schedule({ eventDate: "2027-06-01" });
    const past = schedule({ id: "past", eventDate: "2026-05-01" });
    assert.equal(paymentMatchesListFilter(current, "all", TODAY), true);
    assert.equal(paymentMatchesListFilter(past, "all", TODAY), false);
    assert.equal(paymentMatchesListFilter(past, "past", TODAY), true);
    assert.equal(paymentMatchesListFilter(current, "past", TODAY), false);
    assert.equal(paymentMatchesListFilter(past, "on_track", TODAY), false);
  });
});
