/**
 * A credit lowered an invoice from $10 to $6 while its plan still listed $10.
 * The client paid $6 and the invoice was paid in full, but the installment
 * stayed partly paid and an overdue reminder for $10 went out.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { createClient } from "@supabase/supabase-js";

import { getPaymentObservations } from "@/lib/luv/portal-observations";
import { invoiceAllowsPaymentReminder, paymentReminderAmount } from "@/lib/notifications/payment-reminder-eligibility";
import { deriveScheduleStatus, paymentPlanBalance } from "@/lib/payments/constants";
import { getSchedule } from "@/lib/payments/repository";
import { closePlanOnceInvoiceIsPaid } from "@/lib/payments/service";
import { isNothingDueLine, portalLineDue, portalLineStatus, portalPaymentMethodLabel } from "@/lib/portal/payment-line-display";
import { closeSettledPlanLines, isInstallmentStillOwed } from "@/lib/portal/payment-schedules";
import { withLocalDbSchemaLock } from "@/lib/test/local-db-schema-lock";
import { LOCAL_SUPABASE_SERVICE_KEY, localSupabaseUrl } from "@/lib/test/local-supabase";
import { removeTestVenueSql } from "@/lib/test/remove-test-venue";

const read = (path: string) => readFileSync(path, "utf8");
const leftover = { id: "l1", label: "Deposit", amount: 10, paidAmount: 6, status: "partially_paid", dueDate: "2026-12-01" };

describe("a paid invoice with an installment left open", () => {
  it("sends no reminder, and asks only for what is left otherwise", () => {
    assert.equal(invoiceAllowsPaymentReminder("paid", true, 0), false);
    assert.equal(invoiceAllowsPaymentReminder("sent", true, 0), false);
    assert.equal(invoiceAllowsPaymentReminder("partially_paid", true, 4), true);
    const line = { status: "partially_paid", amount: 10, paid_amount: 6, refunded_amount: 0 };
    assert.equal(paymentReminderAmount(line, 4), 4);
    assert.equal(paymentReminderAmount(line, 2.5), 2.5);
    assert.equal(paymentReminderAmount(line, null), 4);
    assert.equal(paymentReminderAmount({ status: "pending", amount: 10, paid_amount: 0 }, 10), 10);
    const engine = read("lib/notifications/obligation-engine.ts");
    assert.match(engine, /invoiceAllowsPaymentReminder\(invoice\?\.status, invoice\?\.is_couple_visible, invoice\?\.balance_due\)/);
    assert.match(engine, /format\(paymentReminderAmount\(item, invoiceBalanceDue\)\)/);
    assert.doesNotMatch(engine, /format\(item\.amount\)/);
  });

  it("shows the client what was paid and nothing still due", () => {
    const plan = {
      id: "s1", title: "Plan", invoiceId: "i1",
      lineItems: [leftover, { id: "l2", label: "Final", amount: 5, paidAmount: 0, status: "overdue", dueDate: "2026-12-02" }],
    };
    const [closed] = closeSettledPlanLines([plan], [{ id: "i1", status: "paid", balanceDue: 0 }]);
    assert.deepEqual(closed!.lineItems.map((l) => [l.status, l.amount]), [["paid", 6], ["pending", 0]]);
    assert.equal(closed!.lineItems.some(isInstallmentStillOwed), false);
    assert.equal(isNothingDueLine(closed!.lineItems[1]!), true);
    assert.deepEqual(getPaymentObservations(closed!.lineItems).map((o) => o.id), ["all-paid"]);
    // An invoice that still owes money is untouched.
    assert.deepEqual(closeSettledPlanLines([plan], [{ id: "i1", status: "partially_paid", balanceDue: 9 }]), [plan]);
    const [voided] = closeSettledPlanLines([plan], [{ id: "i1", status: "void", balanceDue: 0 }]);
    assert.deepEqual(voided!.lineItems.map((l) => [l.status, l.amount]), [["paid", 6], ["pending", 0]]);
    assert.equal(voided!.lineItems.some(isInstallmentStillOwed), false);
    assert.equal(getPaymentObservations(voided!.lineItems).some((o) => o.id === "overdue"), false);
    assert.match(read("app/api/portal/payments/route.ts"), /closeSettledPlanLines\(/);
    assert.match(read("lib/luv/portal-context/load.ts"), /closeSettledPlanLines\(/);
  });

  it("names only the next payment that is still owed", () => {
    assert.equal(portalLineDue(leftover, 0), 0);
    assert.equal(portalLineDue(leftover, 3), 3);
    assert.equal(portalLineDue(leftover, null), 4);
    const section = read("components/portal/payment-section.tsx");
    assert.match(section, /\.filter\(\(item\) => portalLineDue\(item, balanceFor\(row\)\) > 0\)/);
    assert.match(section, /amount: portalLineDue\(item, balanceFor\(row\)\)/);
  });

  it("shows staff the invoice balance and offers no more payments", () => {
    assert.equal(paymentPlanBalance(10, 6, 0), 0);
    assert.equal(paymentPlanBalance(10, 2, 4), 4);
    assert.equal(paymentPlanBalance(10, 2, null), 8);
    assert.equal(paymentPlanBalance(10, 2, 8), 8);
    const closedPlan = [
      { status: "paid", amount: 6, paidAmount: 6, dueDate: "2026-12-01" },
      { status: "overdue", amount: 0, paidAmount: 0, dueDate: "2026-12-02" },
    ] as never;
    assert.equal(deriveScheduleStatus(closedPlan, "paid", "2026-12-28"), "complete");
    const detail = read("components/payments/payment-schedule-detail.tsx");
    assert.match(detail, /paymentPlanBalance\(schedule\.totalAmount, totalPaid, invoice\?\.balanceDue\)/);
    assert.match(detail, /const isPaid = item\.status === "paid" \|\| closedByInvoice;/);
    assert.match(detail, /\{!nothingDue && \(/);
    assert.match(detail, /if \(invoice && !\(nextAmount > 0\)\) return null;/);
  });

  it("closes the plan when a payment settles the invoice", async (t) => {
    assert.match(read("lib/stripe/webhook-handlers.ts"), /await closePlanOnceInvoiceIsPaid\(admin as any, venueId, scheduleId, invoiceId\)/);
    assert.match(read("lib/payments/service.ts"), /await closePlanOnceInvoiceIsPaid\(supabase, venueId, scheduleId, sch\.invoice_id\)/);

    const db = process.env.HTC_LOCAL_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
    const psql = (sql: string) => spawnSync("psql", [db, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"], {
      input: sql, encoding: "utf8", timeout: 30_000,
    });
    if (psql("select 1").status !== 0) {
      t.skip("local Postgres is not running");
      return;
    }
    const id = (n: number) => `5e771000-0000-4000-8000-00000000000${n}`;
    const cleanup = `${removeTestVenueSql(id(2))} delete from auth.users where id = '${id(1)}';`;
    await withLocalDbSchemaLock(async () => {
      psql(cleanup);
      const setup = psql(`
        insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
          raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change,
          email_change_token_new, recovery_token)
        values ('00000000-0000-0000-0000-000000000000', '${id(1)}', 'authenticated', 'authenticated',
          'settled-owner@example.test', 'x', now(), '{}', '{}', now(), now(), '', '', '', '');
        insert into public.venues (id, owner_user_id, name, timezone) values ('${id(2)}', '${id(1)}', 'Settled Venue', 'America/New_York');
        insert into public.clients (id, venue_id, first_name, last_name, email, status)
          values ('${id(3)}', '${id(2)}', 'Sam', 'Lee', 'settled@example.com', 'confirmed');
        insert into public.invoices (id, venue_id, client_id, invoice_number, status, total, balance_due)
          values ('${id(4)}', '${id(2)}', '${id(3)}', 'INV-SETTLED-1', 'sent', 6, 6);
        insert into public.payment_schedules (id, venue_id, client_id, invoice_id, title, total_amount)
          values ('${id(5)}', '${id(2)}', '${id(3)}', '${id(4)}', 'Plan', 10);
        insert into public.payment_line_items (id, venue_id, schedule_id, label, amount, due_date, status, sort_order,
          paid_at, paid_amount, payment_method)
        values ('${id(6)}', '${id(2)}', '${id(5)}', 'Deposit', 10, '2026-12-01', 'partially_paid', 0, '2026-12-01', 2, 'cash');
        update public.invoices set status = 'partially_paid' where id = '${id(4)}';
      `);
      try {
        assert.equal(setup.status, 0, setup.stderr);
        const client = createClient(localSupabaseUrl(), LOCAL_SUPABASE_SERVICE_KEY, {
          auth: { persistSession: false, autoRefreshToken: false },
        }) as never;
        // Still owing: the plan is left for staff to review.
        assert.equal(await closePlanOnceInvoiceIsPaid(client, id(2), id(5), id(4)), false);
        assert.equal((await getSchedule(client, id(2), id(5)))?.balance, 4);

        psql(`update public.payment_line_items set paid_amount = 6 where id = '${id(6)}';
          update public.invoices set status = 'paid' where id = '${id(4)}';`);
        assert.equal(await closePlanOnceInvoiceIsPaid(client, id(2), id(5), id(4)), true);
        const after = await getSchedule(client, id(2), id(5));
        assert.equal(after?.totalAmount, 6);
        assert.equal(after?.balance, 0);
        assert.equal(after?.scheduleStatus, "complete");
        assert.deepEqual(after?.lineItems.map((l) => [l.status, l.amount, l.paidAmount]), [["paid", 6, 6]]);
        // Nothing left to close the second time.
        assert.equal(await closePlanOnceInvoiceIsPaid(client, id(2), id(5), id(4)), false);
      } finally {
        psql(cleanup);
      }
    });
  });
});

describe("payment labels", () => {
  it("a partly paid installment past its date is overdue", () => {
    assert.equal(portalLineStatus(leftover, "2026-12-02"), "overdue");
    assert.equal(portalLineStatus(leftover, "2026-12-01"), "partially_paid");
    assert.equal(portalLineStatus({ ...leftover, status: "paid" }, "2026-12-02"), "paid");
    assert.equal(portalLineStatus(leftover, null), "partially_paid");
    assert.match(read("components/portal/payment-section.tsx"), /<StatusPill status=\{shownStatus\}/);
  });

  it("clients read how they paid in plain words", () => {
    assert.equal(portalPaymentMethodLabel("stripe"), "Paid online");
    assert.equal(portalPaymentMethodLabel("cash"), "Paid in cash");
    assert.equal(portalPaymentMethodLabel("bank_transfer"), "Paid by bank transfer");
    assert.equal(portalPaymentMethodLabel("other"), null);
    assert.doesNotMatch(read("components/portal/payment-section.tsx"), /via \{item\.paymentMethod/);
  });

  it("the staff plan page does not say Current beside Needs Attention", () => {
    const detail = read("components/payments/payment-schedule-detail.tsx");
    assert.match(detail, /schedule\.scheduleStatus !== "attention" && \(\s*<Badge variant="success">🟢 Current<\/Badge>/);
    assert.match(detail, /by card or bank\s+transfer when online payments are ready, depending on what you accept in Stripe/);
  });
});
