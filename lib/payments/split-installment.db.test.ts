/**
 * Paying the rest of a partly paid installment online keeps the earlier payment,
 * its fee and its QuickBooks record on their own line.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { depositFact } from "@/lib/booking-journey/commercial-facts";
import { markItemPaidFromStripe } from "@/lib/payments/repository";
import { checkoutReturnLines, SECOND_PAYMENT_SUFFIX } from "@/lib/payments/split-installment";
import { resolveCheckoutNotice } from "@/lib/portal/checkout-return-notice";
import { withLocalDbSchemaLock } from "@/lib/test/local-db-schema-lock";

const FIRST_MIGRATION = readFileSync("supabase/migrations/20270503020000_split_online_payment_on_partial_installment.sql", "utf8");
const RENAME = readFileSync("supabase/migrations/20270504020000_second_payment_line_name.sql", "utf8");
const MIGRATION = `${FIRST_MIGRATION}\n${RENAME}`;
const LOCAL_DB = process.env.HTC_LOCAL_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const id = (n: number) => `5b117000-0000-4000-8000-00000000000${n}`;

function psql(sql: string) {
  return spawnSync("psql", [LOCAL_DB, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"], {
    input: sql, encoding: "utf8", timeout: 30_000,
  });
}

describe("online payment on a partly paid installment", () => {
  it("confirms the payment when the client comes back from checkout", () => {
    const nowMs = Date.parse("2026-12-28T06:00:00Z");
    const lines = [
      { id: "a", label: "Deposit", status: "paid", amount: 2, paidAmount: 2, paidAt: "2026-12-28T00:00:00Z" },
      { id: "b", label: `Deposit${SECOND_PAYMENT_SUFFIX}`, status: "paid", amount: 4, paidAmount: 4, paidAt: "2026-12-28T05:59:00Z" },
    ];
    const notice = resolveCheckoutNotice({
      checkoutReturn: "success", lineItems: checkoutReturnLines("a", lines), baseline: null, nowMs,
    });
    assert.equal(notice, "confirmed");
    assert.deepEqual(checkoutReturnLines("b", lines).map((line) => line.id), ["b"]);
    assert.match(readFileSync("components/portal/payment-access-shell.tsx", "utf8"), /checkoutReturnLines\(requestedItemId, lines\)/);
  });

  it("goes through the split and reports the new line", async () => {
    const calls: unknown[] = [];
    const row = { status: "partially_paid", amount: 1000, paid_amount: 400, pending_method_fee_amount: 18 };
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: row }) };
    const client = {
      from: () => query,
      rpc: async (name: string, args: unknown) => {
        calls.push({ name, args });
        return { data: { outcome: "split", item_id: "new-line" }, error: null };
      },
    };
    const result = await markItemPaidFromStripe(client as never, "v1", "i1", {
      paidAmount: 618, installmentCollected: 600, stripePaymentIntentId: "pi_1", stripePaymentMethodType: "card",
    });
    assert.deepEqual(result, { ok: true, alreadyPaid: false, splitItemId: "new-line" });
    assert.deepEqual(calls, [{
      name: "record_online_payment_on_partial_installment",
      args: {
        p_venue_id: "v1", p_item_id: "i1", p_collected: 600, p_payment_intent_id: "pi_1",
        p_method_type: "card", p_checkout_session_id: null,
      },
    }]);
    assert.match(readFileSync("lib/stripe/webhook-handlers.ts", "utf8"), /"payment", marked\.splitItemId \?\? itemId/);
    assert.equal(SECOND_PAYMENT_SUFFIX, " (second payment)");
    assert.ok(RENAME.includes(`'${SECOND_PAYMENT_SUFFIX}'`));
  });

  it("the deposit summary counts both parts", () => {
    const base = { scheduleId: "s1", obligationKind: "deposit" as const, status: "paid" as const };
    const fact = depositFact({
      selection: null,
      lines: [
        { ...base, label: "Deposit", amount: 400, paidAmount: 400 },
        { ...base, label: `Deposit${SECOND_PAYMENT_SUFFIX}`, amount: 600, paidAmount: 600 },
      ],
    });
    assert.equal(fact?.state, "Paid");
    assert.match(fact?.detail ?? "", /1,000/);
  });

  it("keeps the Venmo payment and its fee, and saves the card payment beside it", async (t) => {
    if (psql("select 1").status !== 0) {
      t.skip("local Postgres is not running");
      return;
    }
    await withLocalDbSchemaLock(async () => {
      const out = psql(`
        begin;
        ${MIGRATION}
        insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
          raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change,
          email_change_token_new, recovery_token)
        values ('00000000-0000-0000-0000-000000000000', '${id(1)}', 'authenticated', 'authenticated',
          'split-owner@example.test', 'x', now(), '{}', '{}', now(), now(), '', '', '', '');
        insert into public.venues (id, owner_user_id, name, timezone) values ('${id(2)}', '${id(1)}', 'Split Venue', 'America/New_York');
        insert into public.clients (id, venue_id, first_name, last_name, email, status)
          values ('${id(3)}', '${id(2)}', 'Sam', 'Lee', 'split@example.com', 'confirmed');
        insert into public.invoices (id, venue_id, client_id, invoice_number, status, total, balance_due)
          values ('${id(4)}', '${id(2)}', '${id(3)}', 'INV-SPLIT-1', 'sent', 1500, 1500);
        insert into public.payment_schedules (id, venue_id, client_id, invoice_id, title, total_amount)
          values ('${id(5)}', '${id(2)}', '${id(3)}', '${id(4)}', 'Plan', 1500);
        insert into public.payment_line_items (id, venue_id, schedule_id, label, amount, due_date, status, obligation_kind,
          sort_order, paid_at, paid_amount, payment_method, method_fee_amount, method_fee_kind, quickbooks_payment_id,
          stripe_checkout_session_id, pending_method_fee_amount, pending_method_fee_kind, pending_method_fee_tax_amount)
        values ('${id(6)}', '${id(2)}', '${id(5)}', 'Deposit', 1000, '2027-01-01', 'partially_paid', 'deposit',
          0, '2026-12-01', 400, 'venmo', 12, 'venmo_zelle', 'QB-1', 'cs_1', 18, 'card', 1.08);
        insert into public.payment_line_items (venue_id, schedule_id, label, amount, sort_order)
          values ('${id(2)}', '${id(5)}', 'Final', 500, 1);

        select 'first:' || (public.record_online_payment_on_partial_installment('${id(2)}', '${id(6)}', 600, 'pi_split', 'card')->>'outcome');
        select 'again:' || (public.record_online_payment_on_partial_installment('${id(2)}', '${id(6)}', 600, 'pi_split', 'card')->>'outcome');
        select 'line:' || concat_ws('|', label, amount, status, coalesce(paid_amount::text, '-'), coalesce(payment_method, '-'),
          method_fee_amount, coalesce(method_fee_kind, '-'), method_fee_tax_amount, coalesce(quickbooks_payment_id, '-'),
          coalesce(stripe_payment_intent_id, '-'), sort_order)
        from public.payment_line_items where schedule_id = '${id(5)}' order by sort_order;
        select 'balance:' || balance_due from public.invoices where id = '${id(4)}';
        update public.payment_line_items set label = 'Deposit (remaining balance)' where stripe_payment_intent_id = 'pi_split';
        ${RENAME}
        select 'renamed:' || label from public.payment_line_items where stripe_payment_intent_id = 'pi_split';
        select 'anon:' || has_function_privilege('anon', 'public.record_online_payment_on_partial_installment(uuid, uuid, numeric, text, text, text)', 'execute');
        rollback;
      `);
      assert.equal(out.status, 0, out.stderr);
      const lines = out.stdout.split("\n").filter((line) => /^(first|again|line|balance|renamed|anon):/.test(line));
      assert.deepEqual(lines.map((line) => line.replace(/(\d+)\.0+(?=\||$)/g, "$1")), [
        "first:split",
        "again:already_paid",
        "line:Deposit|400|paid|400|venmo|12|venmo_zelle|0|QB-1|-|0",
        "line:Deposit (second payment)|600|paid|600|stripe|18|card|1.08|-|pi_split|1",
        "line:Final|500|pending|-|-|0|-|0|-|-|2",
        "balance:500",
        "renamed:Deposit (second payment)",
        "anon:false",
      ]);
    });
  });
});
