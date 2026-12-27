/**
 * Payment fees in QuickBooks.
 *
 * The invoice payment never includes them, so each payment also gets:
 *   - a SalesReceipt for the fee the client paid (income, plus any tax on it)
 *   - a Purchase for what Stripe kept (expense), at Stripe's actual amount
 *
 * They run after the payment, as part of the same sync, so a payment reads
 * "synced" only when its fees are there too. A retry picks up where it stopped.
 * A full refund voids the fee receipt. Stripe doesn't return its charge, so
 * that expense stays.
 */
import { createAdminClient } from "@/integrations/supabase/admin";
import { quickBooksFetch } from "@/lib/quickbooks/client";
import {
  ensureClientFeesItem,
  ensureStripeAccount,
  ensureStripeChargesAccount,
} from "@/lib/quickbooks/fee-accounts";
import { resolveCompanySalesTaxCodeRef } from "@/lib/quickbooks/sales-tax";
import {
  feeReceiptCorrelationToken,
  stripeChargeCorrelationToken,
} from "@/lib/quickbooks/sync/correlation-token";
import { syncPayment } from "@/lib/quickbooks/sync/payment";
import { syncRefund } from "@/lib/quickbooks/sync/refund";
import type { QuickBooksSyncResult } from "@/lib/quickbooks/sync/types";
import { getStripeProcessingCharge } from "@/lib/stripe/processing-charge";

type Failure = Extract<QuickBooksSyncResult, { ok: false }>;
type ReadCharge = typeof getStripeProcessingCharge;
type StepResult = { ok: true } | Failure;
type CreatedResult = { ok: true; id: string } | Failure;

type FeeRow = {
  schedule_id: string;
  stripe_payment_intent_id: string | null;
  method_fee_amount: number | null;
  method_fee_kind: string | null;
  method_fee_refunded_amount: number | null;
  method_fee_tax_amount: number | null;
  method_fee_tax_refunded_amount: number | null;
  quickbooks_payment_id: string | null;
  quickbooks_fees_status: "pending" | "done" | null;
  quickbooks_fee_receipt_id: string | null;
  quickbooks_stripe_charge_id: string | null;
};

const FEE_COLUMNS =
  "schedule_id, stripe_payment_intent_id, method_fee_amount, method_fee_kind, method_fee_refunded_amount, "
  + "method_fee_tax_amount, method_fee_tax_refunded_amount, quickbooks_payment_id, quickbooks_fees_status, "
  + "quickbooks_fee_receipt_id, quickbooks_stripe_charge_id";

function cents(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The client's fee still kept after refunds. */
export function keptFee(row: Pick<FeeRow,
  "method_fee_amount" | "method_fee_refunded_amount" | "method_fee_tax_amount" | "method_fee_tax_refunded_amount"
>): { fee: number; tax: number } {
  return {
    fee: Math.max(0, cents(Number(row.method_fee_amount ?? 0) - Number(row.method_fee_refunded_amount ?? 0))),
    tax: Math.max(0, cents(Number(row.method_fee_tax_amount ?? 0) - Number(row.method_fee_tax_refunded_amount ?? 0))),
  };
}

export function buildFeeReceiptBody(input: {
  customerId: string;
  itemId: string;
  depositAccountId: string | null;
  docNumber: string;
  lineItemId: string;
  description: string;
  fee: number;
  tax: number;
  taxCodeId: string | null;
}): Record<string, unknown> {
  const taxed = input.tax > 0;
  return {
    CustomerRef: { value: input.customerId },
    DocNumber: input.docNumber,
    PrivateNote: `htc:payment_fee:${input.lineItemId}`,
    ...(input.depositAccountId ? { DepositToAccountRef: { value: input.depositAccountId } } : {}),
    GlobalTaxCalculation: taxed ? "TaxExcluded" : "NotApplicable",
    ...(taxed && input.taxCodeId
      ? { TxnTaxDetail: { TxnTaxCodeRef: { value: input.taxCodeId }, TotalTax: input.tax } }
      : {}),
    Line: [{
      Amount: input.fee,
      DetailType: "SalesItemLineDetail",
      Description: input.description,
      SalesItemLineDetail: {
        ItemRef: { value: input.itemId },
        Qty: 1,
        UnitPrice: input.fee,
        TaxCodeRef: { value: taxed ? "TAX" : "NON" },
      },
    }],
  };
}

export function buildStripeChargeBody(input: {
  stripeAccountId: string;
  chargesAccountId: string;
  docNumber: string;
  lineItemId: string;
  description: string;
  amount: number;
}): Record<string, unknown> {
  return {
    PaymentType: "Cash",
    AccountRef: { value: input.stripeAccountId },
    DocNumber: input.docNumber,
    PrivateNote: `htc:stripe_charge:${input.lineItemId}`,
    Line: [{
      Amount: input.amount,
      DetailType: "AccountBasedExpenseLineDetail",
      Description: input.description,
      AccountBasedExpenseLineDetail: { AccountRef: { value: input.chargesAccountId } },
    }],
  };
}

/** Finds our earlier record by its number before creating one, so a retry never adds a second. */
async function findOrCreate(
  venueId: string,
  entity: "SalesReceipt" | "Purchase",
  docNumber: string,
  expectedTotal: number,
  body: Record<string, unknown>,
): Promise<CreatedResult> {
  type Remote = { Id?: string; TotalAmt?: number };
  const query = `select * from ${entity} where DocNumber = '${docNumber}'`;
  const found = await quickBooksFetch(venueId, `/query?query=${encodeURIComponent(query)}`);
  if (!found.ok) return { ok: false, error: found.error, retryable: found.retryable };
  const foundData = await found.response.json() as { QueryResponse?: Record<string, Remote[] | undefined> };
  let remote = foundData.QueryResponse?.[entity]?.[0];

  if (!remote?.Id) {
    const created = await quickBooksFetch(venueId, `/${entity.toLowerCase()}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!created.ok) {
      return { ok: false, error: created.error, retryable: created.retryable, uncertain: created.uncertain };
    }
    remote = (await created.response.json() as Record<string, Remote | undefined>)[entity];
    if (!remote?.Id) return { ok: false, error: `QuickBooks did not return a ${entity} id.`, retryable: true };
  }

  if (remote.TotalAmt != null && Math.abs(Number(remote.TotalAmt) - expectedTotal) > 0.009) {
    return {
      ok: false,
      error:
        `QuickBooks shows ${Number(remote.TotalAmt).toFixed(2)} instead of ${expectedTotal.toFixed(2)} on ${docNumber}. `
        + "Delete it in QuickBooks, check the sales tax rate there, then retry.",
      retryable: false,
    };
  }
  return { ok: true, id: remote.Id };
}

async function voidFeeReceipt(venueId: string, receiptId: string): Promise<StepResult> {
  const read = await quickBooksFetch(venueId, `/salesreceipt/${encodeURIComponent(receiptId)}`);
  if (!read.ok) return { ok: false, error: read.error, retryable: read.retryable };
  const receipt = (await read.response.json() as {
    SalesReceipt?: { Id?: string; SyncToken?: string; TotalAmt?: number };
  }).SalesReceipt;
  if (!receipt?.Id || receipt.SyncToken == null) {
    return { ok: false, error: "QuickBooks did not return the fee receipt.", retryable: true };
  }
  if (Number(receipt.TotalAmt ?? 0) === 0) return { ok: true };

  const voided = await quickBooksFetch(venueId, "/salesreceipt?operation=update&include=void", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ Id: receipt.Id, SyncToken: receipt.SyncToken, sparse: true }),
  });
  return voided.ok
    ? { ok: true }
    : { ok: false, error: voided.error, retryable: voided.retryable, uncertain: voided.uncertain };
}

async function syncFees(venueId: string, entityId: string, readCharge: ReadCharge): Promise<StepResult> {
  const admin = createAdminClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- columns are newer than the generated types
  const items = () => (admin as any).from("payment_line_items");
  const { data } = await items().select(FEE_COLUMNS).eq("id", entityId).eq("venue_id", venueId).maybeSingle();
  const row = data as FeeRow | null;
  // Null: this payment was in QuickBooks before fees were recorded. Leave it alone.
  if (!row?.quickbooks_fees_status) return { ok: true };

  const save = async (patch: Partial<FeeRow>) => {
    const { error } = await items().update(patch).eq("id", entityId).eq("venue_id", venueId);
    if (error) throw error;
  };
  const kept = keptFee(row);
  const keptTotal = cents(kept.fee + kept.tax);

  if (row.quickbooks_fee_receipt_id && keptTotal <= 0) {
    const voided = await voidFeeReceipt(venueId, row.quickbooks_fee_receipt_id);
    if (!voided.ok) return voided;
  }
  if (row.quickbooks_fees_status === "done") return { ok: true };

  const { data: schedule } = await admin.from("payment_schedules")
    .select("invoice_id").eq("id", row.schedule_id).maybeSingle();
  const invoiceId = (schedule as { invoice_id: string | null } | null)?.invoice_id;
  if (!invoiceId) return { ok: false, error: "Payment has no linked invoice.", retryable: false };
  const { data: invoice } = await admin.from("invoices")
    .select("client_id, invoice_number").eq("id", invoiceId).maybeSingle();
  const invoiceRow = invoice as { client_id: string | null; invoice_number: string } | null;

  let stripeAccountId: string | null = null;
  if (row.stripe_payment_intent_id) {
    const account = await ensureStripeAccount(venueId);
    if (!account.ok) return account;
    stripeAccountId = account.id;
  }

  if (!row.quickbooks_fee_receipt_id && keptTotal > 0) {
    if (!invoiceRow?.client_id) return { ok: false, error: "Invoice has no client.", retryable: false };
    const { data: client } = await admin.from("clients")
      .select("quickbooks_customer_id").eq("id", invoiceRow.client_id).maybeSingle();
    const customerId = (client as { quickbooks_customer_id: string | null } | null)?.quickbooks_customer_id;
    if (!customerId) return { ok: false, error: "Customer not yet synced.", retryable: true };

    const item = await ensureClientFeesItem(venueId);
    if (!item.ok) return item;
    let taxCodeId: string | null = null;
    if (kept.tax > 0) {
      const taxCode = await resolveCompanySalesTaxCodeRef(venueId);
      if (!taxCode.ok) return taxCode;
      taxCodeId = taxCode.taxCodeId;
    }

    const docNumber = feeReceiptCorrelationToken(entityId);
    const receipt = await findOrCreate(venueId, "SalesReceipt", docNumber, keptTotal, buildFeeReceiptBody({
      customerId,
      itemId: item.id,
      depositAccountId: stripeAccountId,
      docNumber,
      lineItemId: entityId,
      description: `${row.method_fee_kind === "venmo_zelle" ? "Venmo / Zelle fee" : "Card fee"} on ${invoiceRow.invoice_number}`,
      fee: kept.fee,
      tax: kept.tax,
      taxCodeId,
    }));
    if (!receipt.ok) return receipt;
    await save({ quickbooks_fee_receipt_id: receipt.id });
  }

  if (row.stripe_payment_intent_id && stripeAccountId && !row.quickbooks_stripe_charge_id) {
    const { data: venue } = await admin.from("venues")
      .select("stripe_account_id").eq("id", venueId).maybeSingle();
    const connectedAccount = (venue as { stripe_account_id: string | null } | null)?.stripe_account_id;
    if (!connectedAccount) return { ok: false, error: "Stripe is no longer connected, so its charge can't be read.", retryable: false };
    const charge = await readCharge(connectedAccount, row.stripe_payment_intent_id);
    if (!charge.ok) return charge;
    if (charge.amount > 0) {
      const account = await ensureStripeChargesAccount(venueId);
      if (!account.ok) return account;
      const docNumber = stripeChargeCorrelationToken(entityId);
      const purchase = await findOrCreate(venueId, "Purchase", docNumber, charge.amount, buildStripeChargeBody({
        stripeAccountId,
        chargesAccountId: account.id,
        docNumber,
        lineItemId: entityId,
        description: `Stripe's charge on ${invoiceRow?.invoice_number ?? "a payment"}`,
        amount: charge.amount,
      }));
      if (!purchase.ok) return purchase;
      await save({ quickbooks_stripe_charge_id: purchase.id });
    }
  }

  await save({ quickbooks_fees_status: "done" });
  return { ok: true };
}

function feesFailed(failure: Failure): Failure {
  return { ...failure, error: `The payment is in QuickBooks, but its fees aren't up to date: ${failure.error}` };
}

export async function syncPaymentWithFees(
  venueId: string,
  entityId: string,
  readCharge: ReadCharge = getStripeProcessingCharge,
): Promise<QuickBooksSyncResult> {
  const admin = createAdminClient();
  const { data: before } = await admin.from("payment_line_items")
    .select("quickbooks_payment_id").eq("id", entityId).eq("venue_id", venueId).maybeSingle();
  const result = await syncPayment(venueId, entityId);
  if (!result.ok) return result;

  if (!(before as { quickbooks_payment_id: string | null } | null)?.quickbooks_payment_id && result.quickbooksId) {
    // Saved before the fees start, so a failure below never loses the payment's id.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- columns are newer than the generated types
    const { error } = await (admin as any).from("payment_line_items")
      .update({ quickbooks_payment_id: result.quickbooksId, quickbooks_fees_status: "pending" })
      .eq("id", entityId).eq("venue_id", venueId);
    if (error) throw error;
  }

  const fees = await syncFees(venueId, entityId, readCharge);
  return fees.ok ? result : feesFailed(fees);
}

export async function syncRefundWithFees(
  venueId: string,
  entityId: string,
  readCharge: ReadCharge = getStripeProcessingCharge,
): Promise<QuickBooksSyncResult> {
  const result = await syncRefund(venueId, entityId);
  if (!result.ok) return result;
  const fees = await syncFees(venueId, entityId, readCharge);
  return fees.ok ? result : feesFailed(fees);
}
