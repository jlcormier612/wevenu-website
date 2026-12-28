/**
 * A revised invoice updates QuickBooks and a voided one is voided there, but an
 * edit made in QuickBooks is never overwritten.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { QuickBooksInvoiceLinePayload } from "@/lib/quickbooks/sync/invoice-line-payload";
import {
  EDITED_IN_QUICKBOOKS_MESSAGE,
  invoiceFingerprint,
  UNKNOWN_HISTORY_MESSAGE,
  UNMATCHED_VOID_MESSAGE,
  VOID_EDITED_IN_QUICKBOOKS_MESSAGE,
  type QboInvoice,
} from "@/lib/quickbooks/sync/invoice-remote";
import { updateInvoiceInQuickBooks, voidInvoiceInQuickBooks } from "@/lib/quickbooks/sync/invoice-update";

const line = (amount: number, description: string) => ({
  DetailType: "SalesItemLineDetail",
  Amount: amount,
  Description: description,
  SalesItemLineDetail: { ItemRef: { value: "1" }, Qty: 1, UnitPrice: amount },
});

const inQuickBooks = (patch: Partial<QboInvoice> = {}): QboInvoice => ({
  Id: "183",
  SyncToken: "0",
  TotalAmt: 4,
  DueDate: "2026-12-26",
  Line: [line(4, "Room"), { DetailType: "SubTotalLineDetail", Amount: 4 }],
  ...patch,
});

const revised = {
  Line: [line(4, "Room"), line(3, "Chairs")],
  expectedTotal: 7,
  GlobalTaxCalculation: "NotApplicable",
} as unknown as QuickBooksInvoiceLinePayload;

function quickBooks(...replies: Array<unknown>) {
  const calls: Array<{ path: string; body: Record<string, unknown> | null }> = [];
  const request = (async (_venueId: string, path: string, init?: RequestInit) => {
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
    const reply = replies.shift();
    if (reply && typeof reply === "object" && "ok" in reply) return reply;
    return { ok: true, response: Response.json(reply) };
  }) as unknown as Parameters<typeof updateInvoiceInQuickBooks>[2];
  return { calls, request };
}

const update = (storedFingerprint: string | null, request: ReturnType<typeof quickBooks>["request"]) =>
  updateInvoiceInQuickBooks("venue", {
    quickbooksId: "183", storedFingerprint, dueDate: "2026-12-26", mapped: revised, txnTaxDetail: undefined,
  }, request);

describe("revised invoice", () => {
  it("updates the same QuickBooks invoice and records what it now holds", async () => {
    const before = inQuickBooks({ SyncToken: "2" });
    const after = inQuickBooks({ SyncToken: "3", TotalAmt: 7, Line: revised.Line as QboInvoice["Line"] });
    const qbo = quickBooks({ Invoice: before }, { Invoice: after });
    const result = await update(invoiceFingerprint(before), qbo.request);
    assert.deepEqual(result, { ok: true, quickbooksId: "183", invoiceFingerprint: invoiceFingerprint(after) });
    assert.equal(qbo.calls[1]!.path, "/invoice");
    assert.equal(qbo.calls[1]!.body!.Id, "183");
    assert.equal(qbo.calls[1]!.body!.SyncToken, "2");
    assert.equal(qbo.calls[1]!.body!.sparse, true);
  });

  it("still updates after a payment, which changes the balance but not the contents", async () => {
    const synced = inQuickBooks();
    const paid = { ...synced, SyncToken: "1", Balance: 0, LinkedTxn: [{ TxnId: "9" }] } as QboInvoice;
    const qbo = quickBooks({ Invoice: paid }, { Invoice: inQuickBooks({ TotalAmt: 7 }) });
    assert.equal((await update(invoiceFingerprint(synced), qbo.request)).ok, true);
  });

  it("does not overwrite an edit made in QuickBooks", async () => {
    const stored = invoiceFingerprint(inQuickBooks());
    const edits: Partial<QboInvoice>[] = [
      { Line: [line(4, "Room, renamed by the bookkeeper")] },
      { DueDate: "2027-01-15" },
      { TotalAmt: 5, Line: [line(5, "Room")] },
    ];
    for (const edit of edits) {
      const qbo = quickBooks({ Invoice: inQuickBooks(edit) });
      assert.deepEqual(await update(stored, qbo.request), {
        ok: false, error: EDITED_IN_QUICKBOOKS_MESSAGE, retryable: false,
      });
      assert.equal(qbo.calls.length, 1, "nothing was written");
    }
  });

  it("updates an invoice synced before edits were tracked only if nobody has touched it", async () => {
    const untouched = quickBooks({ Invoice: inQuickBooks() }, { Invoice: inQuickBooks({ TotalAmt: 7 }) });
    assert.equal((await update(null, untouched.request)).ok, true);
    const touched = quickBooks({ Invoice: inQuickBooks({ SyncToken: "1" }) });
    assert.deepEqual(await update(null, touched.request), {
      // A payment also raises SyncToken, so this must not say someone edited it.
      ok: false, error: UNKNOWN_HISTORY_MESSAGE, retryable: false,
    });
    assert.equal(touched.calls.length, 1);
  });

  it("accepts an invoice corrected in QuickBooks once it matches, without writing", async () => {
    const corrected = inQuickBooks({ SyncToken: "5", TotalAmt: 7, Line: revised.Line as QboInvoice["Line"] });
    const qbo = quickBooks({ Invoice: corrected });
    assert.equal((await update("something else", qbo.request)).ok, true);
    assert.equal(qbo.calls.length, 1);
  });

  it("tries again when QuickBooks changed between the read and the write", async () => {
    const qbo = quickBooks(
      { Invoice: inQuickBooks() },
      { ok: false, error: "Stale Object Error : You and another user were working on this", retryable: false },
    );
    const result = await update(null, qbo.request);
    assert.equal(!result.ok && result.retryable, true);
  });
});

describe("voided invoice", () => {
  const voidIt = (quickbooksId: string | null, stored: string | null, request: ReturnType<typeof quickBooks>["request"]) =>
    voidInvoiceInQuickBooks("venue", { quickbooksId, storedFingerprint: stored, invoiceNumber: "INV-1" }, request);

  it("is voided in QuickBooks", async () => {
    const qbo = quickBooks(
      { Invoice: inQuickBooks() },
      { Invoice: inQuickBooks({ TotalAmt: 0, PrivateNote: "Voided", SyncToken: "1" }) },
    );
    assert.equal((await voidIt("183", null, qbo.request)).ok, true);
    assert.equal(qbo.calls[1]!.path, "/invoice?operation=void");
    assert.deepEqual(qbo.calls[1]!.body, { Id: "183", SyncToken: "0" });
  });

  it("is left alone when already voided there, and stops when edited there", async () => {
    const already = quickBooks({ Invoice: inQuickBooks({ TotalAmt: 0, PrivateNote: "Voided", SyncToken: "4" }) });
    assert.equal((await voidIt("183", "old", already.request)).ok, true);
    assert.equal(already.calls.length, 1);
    const edited = quickBooks({ Invoice: inQuickBooks({ TotalAmt: 9 }) });
    assert.deepEqual(await voidIt("183", invoiceFingerprint(inQuickBooks()), edited.request), {
      ok: false, error: VOID_EDITED_IN_QUICKBOOKS_MESSAGE, retryable: false,
    });
    assert.equal(edited.calls.length, 1);
  });

  it("needs nothing when it never reached QuickBooks, and is flagged when it may have", async () => {
    const none = quickBooks({ QueryResponse: {} });
    assert.deepEqual(await voidIt(null, null, none.request), { ok: true, quickbooksId: null });
    const found = quickBooks({ QueryResponse: { Invoice: [inQuickBooks()] } });
    assert.deepEqual(await voidIt(null, null, found.request), {
      ok: false, error: UNMATCHED_VOID_MESSAGE, retryable: false,
    });
  });
});
