import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { SCHEDULE_PRESETS } from "@/lib/payments/constants";
import { planRegeneratedLines } from "@/lib/payments/regenerate-plan";

const TODAY = "2026-12-28";
const four = SCHEDULE_PRESETS.find((p) => p.id === "wedding_four")!.items;

type Line = Parameters<typeof planRegeneratedLines>[0]["existing"][number];
const line = (overrides: Partial<Line>): Line => ({
  status: "pending",
  amount: 5,
  paidAmount: null,
  dueDate: null,
  obligationKind: "installment",
  sortOrder: 0,
  ...overrides,
});

const plan = (overrides: Partial<Parameters<typeof planRegeneratedLines>[0]> = {}) =>
  planRegeneratedLines({
    presetItems: four,
    invoiceTotal: 19,
    alreadyCollected: 4,
    existing: [],
    eventDate: null,
    bookingDate: null,
    today: TODAY,
    ...overrides,
  });

const sum = (lines: { amount: number }[]) =>
  Math.round(lines.reduce((total, l) => total + l.amount, 0) * 100) / 100;

describe("regenerating a payment plan", () => {
  // The $20 test invoice: $5 received, $1 of it refunded, then a $1 credit.
  const afterCredit = [
    line({ status: "paid", amount: 2, paidAmount: 2, dueDate: TODAY, obligationKind: "deposit", sortOrder: 0 }),
    line({ status: "partially_refunded", amount: 3, paidAmount: 3, dueDate: TODAY, obligationKind: "deposit", sortOrder: 1 }),
    line({ dueDate: "2027-02-01", sortOrder: 2 }),
    line({ dueDate: "2027-03-01", sortOrder: 3 }),
    line({ amount: 6, dueDate: "2027-04-01", obligationKind: "final", sortOrder: 4 }),
  ];

  it("asks for nothing today and adds no second initial payment once money was received", () => {
    const lines = plan({ existing: afterCredit });
    assert.deepEqual(lines.map((l) => l.label), ["Planning Payment 1", "Planning Payment 2", "Final Payment"]);
    assert.ok(lines.every((l) => l.dueDate !== TODAY));
    assert.equal(sum(lines), 15);
  });

  it("keeps the later due dates when the event has no date", () => {
    assert.deepEqual(
      plan({ existing: afterCredit }).map((l) => l.dueDate),
      ["2027-02-01", "2027-03-01", "2027-04-01"],
    );
  });

  it("uses the event date when there is one", () => {
    assert.deepEqual(
      plan({ existing: afterCredit, eventDate: "2027-09-01" }).map((l) => l.dueDate),
      ["2027-05-04", "2027-07-03", "2027-08-02"],
    );
  });

  it("lists new installments after the ones already on record", () => {
    assert.deepEqual(plan({ existing: afterCredit }).map((l) => l.sortOrder), [2, 3, 4]);
  });

  it("does not ask twice for the rest of a partly paid or processing installment", () => {
    const partly = [line({ status: "partially_paid", amount: 5, paidAmount: 4, obligationKind: "deposit" })];
    assert.equal(sum(plan({ existing: partly })), 14);
    const processing = [line({ status: "processing", amount: 5, obligationKind: "deposit" })];
    const lines = plan({ alreadyCollected: 0, existing: processing });
    assert.equal(sum(lines), 14);
    assert.ok(!lines.some((l) => l.label === "Initial Payment"));
  });

  it("never gives a later payment the initial payment's date", () => {
    // Only the initial payment still has a date; the others lost theirs.
    const lines = plan({
      existing: [
        line({ dueDate: TODAY, obligationKind: "deposit" }),
        line({ sortOrder: 1 }),
        line({ sortOrder: 2, obligationKind: "final" }),
      ],
    });
    assert.deepEqual(lines.map((l) => l.dueDate), [null, null, null]);
  });

  it("adds nothing when nothing is left to split", () => {
    assert.deepEqual(plan({ alreadyCollected: 19 }), []);
    assert.deepEqual(plan({ alreadyCollected: 25 }), []);
  });

  it("still starts with an initial payment today when nothing was received", () => {
    const lines = plan({ alreadyCollected: 0, existing: [line({ dueDate: "2027-02-01" })] });
    assert.equal(lines.length, 4);
    assert.equal(lines[0]!.label, "Initial Payment");
    assert.equal(lines[0]!.dueDate, TODAY);
    assert.equal(sum(lines), 19);
  });

  it("is what the regenerate action uses, on the venue's own date", () => {
    const service = readFileSync("lib/payments/service.ts", "utf8");
    const start = service.indexOf("export async function regeneratePaymentSchedule");
    const body = service.slice(start, service.indexOf("\nexport async function", start + 1));
    assert.match(body, /planRegeneratedLines\(/);
    assert.match(body, /venueToday\(await getVenueTimezone\(supabase, venueId\)\)/);
    assert.doesNotMatch(body, /new Date\(\)/);
  });
});
