/** The payment problems found in the December 28 audit, each reproduced from its test record. */
import { describeExperience, experienceBadgeLabel } from "@/lib/document-workspace/experience";
import { pickProcessingInvoices } from "@/lib/document-workspace/invoice-processing";
import { planClosedByPaidInvoice, planDisplayTotal } from "@/lib/payments/constants";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { paymentPlanFact } from "@/lib/booking-journey/commercial-facts";
import { planIssuedRevisionAlignment } from "@/lib/invoices/issued-revision";
import { staffCollectionBlockedMessage } from "@/lib/payments/collectible";
import { deriveScheduleStatus } from "@/lib/payments/constants";
import { portalLineKept, portalLineNote } from "@/lib/portal/payment-line-display";

const TODAY = "2026-12-28";
const money = (n: number) => `$${n.toFixed(2)}`;
const status = (items: object[], invoice: string) => deriveScheduleStatus(items as never, invoice, TODAY);
const read = (path: string) => readFileSync(path, "utf8");

describe("December 28 payment audit", () => {
  it("2 — after a $1 credit the open installments add up to the $15 owed", () => {
    const lines = [
      { id: "a", label: "Initial", amount: 5, paidAmount: 4, status: "partially_refunded", dueDate: TODAY },
      { id: "b", label: "Planning 1", amount: 5, paidAmount: null, status: "pending", dueDate: "2027-02-01" },
      { id: "c", label: "Planning 2", amount: 5, paidAmount: null, status: "pending", dueDate: "2027-03-01" },
      { id: "d", label: "Final", amount: 6, paidAmount: null, status: "pending", dueDate: "2027-04-01" },
    ];
    const { amountUpdates } = planIssuedRevisionAlignment({ balanceDue: 15, lines });
    assert.deepEqual(amountUpdates, [{ id: "d", amount: 5 }]);
  });

  it("2 and 4 — every credit goes through that alignment, which also settles the invoice status", () => {
    const service = read("lib/invoices/service.ts");
    const start = service.indexOf("export async function applyPostPaymentCredit");
    const body = service.slice(start, service.indexOf("\nexport async function", start + 1));
    assert.match(body, /\n {4}await alignIssuedInvoicePaymentPlan\(c, venueId, invoiceId\);/);
    assert.ok(body.indexOf("addLineItem(") < body.indexOf("await alignIssuedInvoicePaymentPlan("));
  });

  it("4 and 5 — a paid invoice's plan is complete, whatever its installments still say", () => {
    assert.equal(status([
      { status: "partially_refunded", amount: 2, paidAmount: 2, refundedAmount: 1 },
      { status: "overdue", amount: 0 },
    ], "paid"), "complete");
    assert.equal(status([
      { status: "paid", amount: 10, paidAmount: 10 },
      { status: "partially_paid", amount: 10, paidAmount: 6, dueDate: "2026-12-21" },
    ], "paid"), "complete");
  });

  it("4 — the menu badge leaves out paid invoices, like the list does", () => {
    assert.match(read("lib/navigation/attention-service.ts"), /\.in\("invoices\.status", \["draft", "void", "paid"\]\)/);
  });

  it("a refund on an invoice that is still owed keeps needing attention", () => {
    assert.equal(status([{ status: "refunded", amount: 5, paidAmount: 5, refundedAmount: 5 }], "sent"), "attention");
    assert.equal(status([{ status: "paid", amount: 400, paidAmount: 400, refundedAmount: 400 }], "sent"), "attention");
  });

  it("6 — a partly refunded installment shows what was kept", () => {
    const line = { status: "partially_refunded", amount: 3, paidAmount: 3, refundedAmount: 1 };
    assert.equal(portalLineKept(line), 2);
    assert.equal(portalLineNote(line, money), "$1.00 of $3.00 refunded");
    assert.equal(portalLineKept({ status: "refunded", amount: 3, paidAmount: 3, refundedAmount: 3 }), 0);
    assert.equal(portalLineKept({ status: "paid", amount: 3, paidAmount: 3 }), null);
  });

  it("7 — a payment cannot be recorded on a draft invoice", () => {
    assert.ok(staffCollectionBlockedMessage("draft"));
    assert.ok(!staffCollectionBlockedMessage("sent"));
  });

  it("8 — the invoice list shows nothing due on a voided invoice", () => {
    const portalNav = read("components/portal/portal-shell.tsx");
    assert.match(portalNav, /item\.id === "tasks" \|\| badge <= 9 \? badge : "9\+"/);
    assert.match(read("app/(app)/invoices/page.tsx"), /inv\.status === "void"[\s\S]*Nothing due/);
    assert.match(read("components/events/event-detail.tsx"), /inv\.status === "void"[\s\S]*Nothing due/);
    assert.match(read("app/(app)/invoices/page.tsx"), /inv\.status !== "paid"/);
    assert.match(read("components/events/event-detail.tsx"), /inv\.status !== "paid"/);
  });

  it("6 — print and the invoice plan show what was kept after a partial refund", () => {
    const printPage = read("app/(app)/invoices/[id]/print/page.tsx");
    const printDoc = read("components/invoices/invoice-print-document.tsx");
    const detail = read("components/invoices/invoice-detail.tsx");
    assert.match(printPage, /refundedAmount: i\.refundedAmount/);
    assert.match(printDoc, /portalLineKept/);
    assert.match(printDoc, /kept/);
    assert.match(detail, /portalLineKept/);
    assert.match(detail, /kept/);
  });

  it("8 — an unpaid installment on a voided invoice is not called overdue", () => {
    const plan = read("components/payments/payment-schedule-detail.tsx");
    assert.match(plan, /const isOverdue = item\.status === "overdue" && [^;]*!invoiceVoid;/);
  });

  it("9 — a bank payment in flight reads as processing, not On Track or due now", () => {
    assert.equal(status([{ status: "processing", amount: 1 }], "sent"), "processing");
    assert.equal(status([{ status: "processing", amount: 1 }, { status: "overdue", amount: 1 }], "sent"), "attention");
    assert.match(read("components/payments/payment-status-badge.tsx"), /processing: +\{ label: "Payment Processing"/);
    assert.match(read("components/invoices/invoice-detail.tsx"), /nextIsProcessing \? "Payment processing" : "Amount Due Now"/);
  });

  it("10 — the list label uses the same rule as the Partially Paid filter", () => {
    assert.match(read("components/payments/payment-schedule-list.tsx"), /partiallyPaid=\{isPartiallyPaidSchedule\(s\)\}/);
    assert.match(read("components/payments/payment-status-badge.tsx"), /partiallyPaid\s*\? \{ label: "Partially Paid"/);
  });

  it("11 — a settled invoice reads as paid on the client page", () => {
    const base = { obligationKind: "installment" as const, invoiceId: "i", invoiceTotal: 16, invoiceBalanceDue: 0 };
    const fact = paymentPlanFact([
      { ...base, label: "Initial Payment", status: "paid", amount: 10, paidAmount: 10 },
      { ...base, label: "Planning Payment 1", status: "partially_paid", amount: 10, paidAmount: 6 },
      { ...base, label: "Final Payment", status: "overdue", amount: 0 },
    ], TODAY);
    assert.match(fact.detail!, /Plan total \$16/);
    assert.match(fact.detail!, /Amount paid \$16/);
    assert.match(fact.detail!, /Planning Payment 1 — Paid \(\$6/);
    assert.match(fact.detail!, /Final Payment — Nothing due/);
    assert.match(fact.detail!, /Paid in full/);
    assert.doesNotMatch(fact.detail!, /overdue|Next payment/);
  });

  it("12 — the couple sees cash already received on a part-paid installment", () => {
    const line = { status: "partially_paid", amount: 5, paidAmount: 2, paymentMethod: "cash" };
    assert.equal(portalLineNote(line, money), "$2.00 already paid in cash");
    assert.equal(portalLineNote({ ...line, paymentMethod: null }, money), "$2.00 already paid");
  });

  it("12 — a sent invoice is not offered for sending again", () => {
    assert.match(read("components/payments/payment-schedule-detail.tsx"), /invoice\.status === "draft" \? "Preview and send →" : "View invoice"/);
  });

  it("5 — a paid invoice closes its plan, unless a bank payment is still on its way", () => {
    const paid = { status: "paid", balanceDue: 0 };
    assert.equal(planClosedByPaidInvoice(paid, [{ status: "paid" }, { status: "partially_paid" }]), true);
    assert.equal(planClosedByPaidInvoice(paid, [{ status: "processing" }]), false);
    assert.equal(planClosedByPaidInvoice({ status: "partially_paid", balanceDue: 5 }, []), false);
    assert.equal(planClosedByPaidInvoice(null, []), false);
    const plan20 = { totalAmount: 20, invoiceStatus: "paid", invoiceTotal: 16 };
    assert.equal(planDisplayTotal(plan20, "complete"), 16);
    assert.equal(planDisplayTotal(plan20, "processing"), 20);
    assert.equal(planDisplayTotal({ ...plan20, invoiceStatus: "sent" }, "attention"), 20);
    assert.match(read("components/payments/payment-schedule-list.tsx"), /planDisplayTotal\(s, s\.scheduleStatus\)/);
    const plan = read("components/payments/payment-schedule-detail.tsx");
    assert.match(plan, /invoice && !planClosed && !planTotalsReconcile/);
    assert.match(read("components/invoices/invoice-detail.tsx"), /&& !planClosedByPaidInvoice\(/);
  });

  it("9 — a bank payment on its way is not waiting on the client", () => {
    const invoice = { docType: "invoice" as const, eventId: null, id: "i" };
    for (const rawStatus of ["sent", "partially_paid"]) {
      const view = describeExperience({ ...invoice, rawStatus, paymentProcessing: true });
      assert.equal(experienceBadgeLabel(view.experienceStatus), "Payment Processing");
      assert.equal(view.nextActor, null);
    }
    assert.equal(
      experienceBadgeLabel(describeExperience({ ...invoice, rawStatus: "sent" }).experienceStatus),
      "Waiting on Client",
    );
    assert.equal(
      experienceBadgeLabel(describeExperience({ ...invoice, rawStatus: "partially_paid" }).experienceStatus),
      "Waiting on Client",
    );
    assert.equal(
      experienceBadgeLabel(describeExperience({ ...invoice, rawStatus: "void" }).experienceStatus),
      "Voided",
    );
    assert.match(read("components/invoices/invoice-detail.tsx"), /=== "client" && nextIsProcessing \? "none"/);
  });

  it("9 — only the next installment counts as processing", () => {
    const line = { amount: 5, paid_amount: null, sort_order: 0 };
    const plans = new Map([["p1", "inv-1"], ["p2", "inv-2"]]);
    const found = pickProcessingInvoices(plans, [
      { ...line, schedule_id: "p1", status: "processing", due_date: "2026-12-01" },
      { ...line, schedule_id: "p1", status: "pending", due_date: "2027-01-01" },
      { ...line, schedule_id: "p2", status: "overdue", due_date: "2026-12-01" },
      { ...line, schedule_id: "p2", status: "processing", due_date: "2027-01-01" },
    ]);
    assert.deepEqual([...found], ["inv-1"]);
  });

  it("12 — saving on the invoice page stays busy until the new totals arrive", () => {
    // A refresh started outside a transition returns at once, which left the
    // old totals on screen beside a success message.
    const inTransition = /start\w*\(\(\) => \{[^}]*(?:router\.refresh|onCredited|onRecorded)\(\);/g;
    const saves: [string, number][] = [
      ["components/invoices/apply-post-payment-credit-dialog.tsx", 1],
      ["components/invoices/credit-overpayment-dialog.tsx", 1],
      ["components/invoices/record-offline-payment-dialog.tsx", 1],
      ["components/invoices/invoice-line-items-editor.tsx", 3],
    ];
    for (const [file, count] of saves) {
      assert.equal(read(file).match(inTransition)?.length ?? 0, count, file);
    }
    const detail = read("components/invoices/invoice-detail.tsx");
    assert.match(detail, /startTransition\(async \(\) => \{[\s\S]*updateInvoiceStatusAction[\s\S]*router\.refresh\(\);/);
    assert.match(detail, /issuedLocally/);
  });

  it("12 — the void dialog stays open and busy until the page shows Void", () => {
    const detail = read("components/invoices/invoice-detail.tsx");
    assert.match(detail, /if \(result\.ok\) \{[\s\S]*setVoidOpen\(false\);[\s\S]*setStatus\(next\);[\s\S]*router\.refresh\(\);/);
    assert.match(detail, /onConfirm=\{\(\) => handleStatusChange\("void"\)\}/);
    assert.match(detail, /This invoice was voided\. Line items stay on the record\./);
    assert.match(detail, /status === "void" && \(line\.status === "pending"/);
    assert.match(read("lib/event-setup/prepare-release.ts"), /session\.accessLevel === "couple"/);
    assert.match(read("lib/playbooks/service.ts"), /session\.accessLevel === "couple"/);
    assert.match(read("lib/payments/list-identity.ts"), /invoiceNumber/);
    assert.match(read("components/invoices/void-invoice-dialog.tsx"), /pending \? "Voiding…"/);
  });
});
