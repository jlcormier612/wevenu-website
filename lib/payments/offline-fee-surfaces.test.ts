/** Recording a Venmo / Zelle payment adds the fee from every place it can be recorded. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { markItemPaid } from "@/lib/payments/repository";

const plan = readFileSync("components/payments/payment-schedule-detail.tsx", "utf8");
const invoice = readFileSync("components/invoices/record-offline-payment-dialog.tsx", "utf8");
const page = readFileSync("app/(app)/payments/[id]/page.tsx", "utf8");

type Row = Record<string, unknown>;

/** Just enough of the database client for markItemPaid: one row, read then updated. */
function fakeClient(row: Row) {
  const saved: { patch: Row | null } = { patch: null };
  const query = {
    select: () => query,
    eq: () => query,
    update: (patch: Row) => { saved.patch = patch; return query; },
    maybeSingle: async () => ({ data: saved.patch ? { id: row.id } : row, error: null }),
  };
  return { client: { from: () => query }, saved };
}

const input = {
  paidAmount: "6", paymentMethod: "venmo", referenceNumber: "", paidDate: "2026-12-27", notes: "",
  methodFeeAmount: 0.12, methodFeeKind: "venmo_zelle" as const, methodFeeTaxAmount: 0.01,
};

describe("Venmo / Zelle fee when a venue records a payment", () => {
  it("shows and saves the fee on both the plan page and the invoice", () => {
    for (const source of [plan, invoice]) {
      assert.match(source, /<OfflineFeePreview fees=\{fees\}/);
      assert.match(source, /methodFeeAmount: fee\.feeAmount/);
      assert.match(source, /methodFeeKind: fee\.feeKind/);
    }
    assert.match(page, /paymentFees=\{venue\?\.commercialBookingPrefs\?\.paymentFees \?\? null\}/);
  });

  it("keeps the first part's fee when the rest is paid later", async () => {
    const { client, saved } = fakeClient({
      id: "i1", schedule_id: "s1", status: "partially_paid", amount: 10, paid_amount: 4, label: "Planning Payment 1",
      method_fee_amount: 0.08, method_fee_kind: "venmo_zelle", method_fee_tax_amount: 0.01,
    });
    const result = await markItemPaid(client as never, "v1", "i1", input);
    assert.equal(result.ok, true);
    assert.equal(saved.patch?.method_fee_amount, 0.2);
    assert.equal(saved.patch?.method_fee_tax_amount, 0.02);
  });

  it("saves just the new fee on a first payment", async () => {
    const { client, saved } = fakeClient({
      id: "i1", schedule_id: "s1", status: "pending", amount: 6, paid_amount: null, label: "Planning Payment 1",
      method_fee_amount: 0, method_fee_kind: null, method_fee_tax_amount: 0,
    });
    await markItemPaid(client as never, "v1", "i1", input);
    assert.equal(saved.patch?.method_fee_amount, 0.12);
    assert.equal(saved.patch?.method_fee_tax_amount, 0.01);
  });
});
