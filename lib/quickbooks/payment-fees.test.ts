/**
 * Fees reach QuickBooks as their own income and expense, once, at the real
 * amounts. Runs the real sync against an in-memory database and QuickBooks.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";

import { refsForCompany } from "@/lib/quickbooks/fee-accounts";
import { syncPaymentWithFees, syncRefundWithFees } from "@/lib/quickbooks/sync/payment-fees";
import { processingChargeFrom } from "@/lib/stripe/processing-charge";

type Row = Record<string, unknown>;
type Doc = Row & { Id: string; SyncToken: string; TotalAmt?: number };

const VENUE = "11111111-1111-4111-8111-111111111111";
const ITEM = "22222222-2222-4222-8222-222222222222";
const DB = "http://db.test";

let tables: Record<string, Row[]>;
let books: Record<string, Doc[]>;
let failNext: string | null;
const realFetch = globalThis.fetch;
const realEnv = { ...process.env };

const charge = async () => ({ ok: true as const, amount: 30.17 });

function docs(entity: string): Doc[] {
  return (books[entity] ??= []);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function database(url: URL, init?: RequestInit): Response {
  const table = url.pathname.split("/").pop()!;
  const rows = (tables[table] ?? []).filter((row) =>
    [...url.searchParams].every(([key, value]) => !value.startsWith("eq.") || String(row[key]) === value.slice(3)));
  if (init?.method === "PATCH") {
    for (const row of rows) Object.assign(row, JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  }
  return json(rows);
}

const ENTITY: Record<string, string> = {
  payment: "Payment", salesreceipt: "SalesReceipt", purchase: "Purchase", account: "Account", item: "Item",
};

function quickBooks(url: URL, init?: RequestInit): Response {
  const [, resource, id] = url.pathname.match(/\/company\/[^/]+\/([^/]+)(?:\/(.+))?/)!;
  if (resource === "preferences") {
    return json({ Preferences: { TaxPrefs: { UsingSalesTax: true, TaxGroupCodeRef: { value: "7" } } } });
  }
  if (resource === "query") {
    const [, entity, field, value] =
      url.searchParams.get("query")!.match(/from (\w+)(?: where (\w+) = '(.*)')?/)!;
    const found = docs(entity!).filter((doc) => !field || doc[field] === value);
    return json({ QueryResponse: found.length ? { [entity!]: found } : {} });
  }
  const entity = ENTITY[resource!]!;
  if (init?.method !== "POST") return json({ [entity]: docs(entity).find((doc) => doc.Id === id) });
  const body = JSON.parse(String(init.body)) as Row;
  if (url.searchParams.get("include") === "void") {
    const doc = docs(entity).find((row) => row.Id === body.Id)!;
    Object.assign(doc, { TotalAmt: 0, Line: [] });
    return json({ [entity]: doc });
  }
  if (body.Id) {
    const doc = docs(entity).find((row) => row.Id === body.Id)!;
    const tax = Number((body.TxnTaxDetail as { TotalTax?: number } | undefined)?.TotalTax ?? 0);
    const total = (body.Line as { Amount: number }[]).reduce((sum, line) => sum + line.Amount, tax);
    Object.assign(doc, body, { TotalAmt: Math.round(total * 100) / 100 });
    return json({ [entity]: doc });
  }
  if (failNext === entity) {
    failNext = null;
    return json({ Fault: {} }, 503);
  }
  const lines = (body.Line ?? []) as { Amount: number }[];
  const tax = Number((body.TxnTaxDetail as { TotalTax?: number } | undefined)?.TotalTax ?? 0);
  const doc: Doc = {
    TotalAmt: Math.round((lines.reduce((sum, line) => sum + line.Amount, 0) + tax) * 100) / 100,
    ...body, Id: `${entity}-${docs(entity).length + 1}`, SyncToken: "0",
  };
  docs(entity).push(doc);
  return json({ [entity]: doc });
}

function payment(overrides: Row = {}): Row {
  return {
    id: ITEM, venue_id: VENUE, schedule_id: "s1", paid_amount: 1000, refunded_amount: 0,
    stripe_payment_intent_id: "pi_1", method_fee_amount: 30, method_fee_kind: "card",
    method_fee_refunded_amount: 0, method_fee_tax_amount: 0, method_fee_tax_refunded_amount: 0,
    quickbooks_payment_id: null, quickbooks_refund_net_synced: null, quickbooks_fees_status: null,
    quickbooks_fee_receipt_id: null, quickbooks_stripe_charge_id: null, ...overrides,
  };
}

function start(row: Row = payment()): Row {
  tables = {
    payment_line_items: [row],
    payment_schedules: [{ id: "s1", invoice_id: "i1" }],
    invoices: [{ id: "i1", client_id: "c1", invoice_number: "INV-1", quickbooks_invoice_id: "Invoice-9" }],
    clients: [{ id: "c1", quickbooks_customer_id: "Customer-9" }],
    venues: [{ id: VENUE, stripe_account_id: "acct_1" }],
    quickbooks_connections: [{
      id: "q1", venue_id: VENUE, realm_id: "company-1", access_token: "a", refresh_token: "r",
      access_token_expires_at: "2099-01-01T00:00:00Z", refresh_token_expires_at: "2099-01-01T00:00:00Z",
      status: "connected", fee_account_refs: null,
    }],
  };
  return row;
}

beforeEach(() => {
  books = {};
  failNext = null;
  process.env.NEXT_PUBLIC_SUPABASE_URL = DB;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return url.origin === DB ? database(url, init) : quickBooks(url, init);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  process.env = { ...realEnv };
});

const account = (name: string) => docs("Account").find((doc) => doc.Name === name)?.Id;
const ref = (value: unknown) => (value as { value?: string } | undefined)?.value;

describe("payment fees in QuickBooks", () => {
  it("a $1,000 payment with a 3% fee leaves what Stripe pays out", async () => {
    const row = start();
    const result = await syncPaymentWithFees(VENUE, ITEM, charge);
    assert.equal(result.ok, true, JSON.stringify(result));

    const [paid] = docs("Payment");
    const [fee] = docs("SalesReceipt");
    const [kept] = docs("Purchase");
    assert.equal(paid!.TotalAmt, 1000);
    assert.equal(fee!.TotalAmt, 30);
    assert.equal(kept!.TotalAmt, 30.17);

    const stripe = account("Stripe (Hello to Cheers)");
    assert.ok(stripe);
    assert.equal(ref(paid!.DepositToAccountRef), stripe);
    assert.equal(ref(fee!.DepositToAccountRef), stripe);
    assert.equal(ref(kept!.AccountRef), stripe);
    assert.equal(Math.round((1000 + 30 - 30.17) * 100) / 100, 999.83);
    assert.equal(row.quickbooks_fees_status, "done");
  });

  it("the payment, its fee and Stripe's charge carry the day the venue received it", async () => {
    // 8:40 PM on Dec 20 in New York.
    start(payment({ paid_at: "2026-12-21T01:40:00.000+00:00" }));
    tables.venues![0]!.timezone = "America/New_York";
    assert.equal((await syncPaymentWithFees(VENUE, ITEM, charge)).ok, true);
    for (const entity of ["Payment", "SalesReceipt", "Purchase"]) {
      assert.equal(docs(entity)[0]!.TxnDate, "2026-12-20", entity);
    }
  });

  it("a payment recorded by hand keeps the date that was entered", async () => {
    start(payment({
      paid_at: "2026-12-15T00:00:00+00:00", stripe_payment_intent_id: null, method_fee_kind: "venmo_zelle",
    }));
    tables.venues![0]!.timezone = "America/Los_Angeles";
    assert.equal((await syncPaymentWithFees(VENUE, ITEM, charge)).ok, true);
    assert.equal(docs("Payment")[0]!.TxnDate, "2026-12-15");
    assert.equal(docs("SalesReceipt")[0]!.TxnDate, "2026-12-15");
  });

  it("a refund leaves the payment's date alone", async () => {
    const row = start(payment({ paid_at: "2026-12-20T15:00:00+00:00" }));
    await syncPaymentWithFees(VENUE, ITEM, charge);
    Object.assign(row, { refunded_amount: 200, method_fee_refunded_amount: 6 });
    assert.equal((await syncRefundWithFees(VENUE, ITEM, charge)).ok, true);
    assert.equal(docs("Payment")[0]!.TxnDate, "2026-12-20");
    assert.equal(docs("SalesReceipt")[0]!.TxnDate, "2026-12-20");
  });

  it("tax on the fee is recorded as tax, not income", async () => {
    start(payment({ method_fee_tax_amount: 2.4 }));
    assert.equal((await syncPaymentWithFees(VENUE, ITEM, charge)).ok, true);
    const [fee] = docs("SalesReceipt");
    assert.equal((fee!.Line as { Amount: number }[])[0]!.Amount, 30);
    assert.equal(fee!.TotalAmt, 32.4);
  });

  it("a retry finishes what failed without repeating anything", async () => {
    const row = start();
    failNext = "Purchase";
    const first = await syncPaymentWithFees(VENUE, ITEM, charge);
    assert.equal(first.ok, false);
    assert.match(first.ok ? "" : first.error, /payment is in QuickBooks, but its fees/);
    assert.equal(row.quickbooks_payment_id, "Payment-1");

    // The receipt's id never reached our database; it has to be found, not repeated.
    row.quickbooks_fee_receipt_id = null;
    assert.equal((await syncPaymentWithFees(VENUE, ITEM, charge)).ok, true);
    await syncPaymentWithFees(VENUE, ITEM, charge);
    for (const entity of ["Payment", "SalesReceipt", "Purchase"]) assert.equal(docs(entity).length, 1, entity);
    assert.equal(docs("Account").length, 3);
  });

  it("a full refund voids the fee and keeps Stripe's charge", async () => {
    const row = start();
    await syncPaymentWithFees(VENUE, ITEM, charge);
    Object.assign(row, { refunded_amount: 1000, method_fee_refunded_amount: 30 });
    assert.equal((await syncRefundWithFees(VENUE, ITEM, charge)).ok, true);
    assert.equal(docs("Payment")[0]!.TotalAmt, 0);
    assert.equal(docs("SalesReceipt")[0]!.TotalAmt, 0);
    assert.equal(docs("Purchase")[0]!.TotalAmt, 30.17);
  });

  it("a partial refund lowers the fee to what the venue kept, and repeating it changes nothing", async () => {
    const row = start(payment({ method_fee_tax_amount: 2.4 }));
    await syncPaymentWithFees(VENUE, ITEM, charge);
    Object.assign(row, { refunded_amount: 200, method_fee_refunded_amount: 6, method_fee_tax_refunded_amount: 0.48 });
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await syncRefundWithFees(VENUE, ITEM, charge);
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(docs("Payment")[0]!.TotalAmt, 800);
      assert.equal(docs("SalesReceipt").length, 1);
      assert.equal(docs("SalesReceipt")[0]!.TotalAmt, 25.92);
      assert.equal((docs("SalesReceipt")[0]!.Line as { Amount: number }[])[0]!.Amount, 24);
      assert.equal(docs("Purchase")[0]!.TotalAmt, 30.17);
    }
  });

  it("a refund before the receipt's id was saved still corrects that receipt", async () => {
    const row = start();
    await syncPaymentWithFees(VENUE, ITEM, charge);
    Object.assign(row, {
      quickbooks_fee_receipt_id: null, quickbooks_fees_status: "pending",
      refunded_amount: 200, method_fee_refunded_amount: 6,
    });
    const result = await syncRefundWithFees(VENUE, ITEM, charge);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(docs("SalesReceipt").length, 1);
    assert.equal(docs("SalesReceipt")[0]!.TotalAmt, 24);
  });

  it("a payment recorded by hand has no Stripe entries", async () => {
    start(payment({ stripe_payment_intent_id: null, method_fee_amount: 0, method_fee_kind: null }));
    assert.equal((await syncPaymentWithFees(VENUE, ITEM, charge)).ok, true);
    assert.equal(docs("Payment")[0]!.DepositToAccountRef, undefined);
    assert.equal(docs("Account").length + docs("SalesReceipt").length + docs("Purchase").length, 0);
  });

  it("a payment already in QuickBooks before this is left as it is", async () => {
    start(payment({ quickbooks_payment_id: "Payment-old" }));
    assert.equal((await syncPaymentWithFees(VENUE, ITEM, charge)).ok, true);
    assert.deepEqual(books, {});
  });
});

describe("amounts and accounts", () => {
  it("uses Stripe's posted charge, and waits when it isn't posted", () => {
    const intent = (balance: unknown) =>
      ({ currency: "usd", latest_charge: { balance_transaction: balance } }) as never;
    assert.deepEqual(processingChargeFrom(intent({ fee: 3017, currency: "usd" })), { ok: true, amount: 30.17 });
    const waiting = processingChargeFrom(intent(null));
    assert.equal(waiting.ok === false && waiting.retryable, true);
  });

  it("never reuses another company's accounts after reconnecting", () => {
    const first = { ...refsForCompany(null, "company-1"), stripeAccount: "35" };
    assert.equal(refsForCompany(first, "company-1").stripeAccount, "35");
    assert.equal(refsForCompany(first, "company-2").stripeAccount, undefined);
  });
});
