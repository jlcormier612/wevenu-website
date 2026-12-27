/**
 * Updates or voids an invoice Hello to Cheers already put in QuickBooks.
 * Always reads it first, and stops for review if it was edited there.
 */
import { quickBooksFetch } from "@/lib/quickbooks/client";
import type { QuickBooksInvoiceLinePayload } from "@/lib/quickbooks/sync/invoice-line-payload";
import {
  EDITED_IN_QUICKBOOKS_MESSAGE,
  invoiceFingerprint,
  invoiceMatchesPayload,
  isVoidedInQuickBooks,
  VOID_EDITED_IN_QUICKBOOKS_MESSAGE,
  wasEditedInQuickBooks,
  UNMATCHED_VOID_MESSAGE,
  type QboInvoice,
} from "@/lib/quickbooks/sync/invoice-remote";
import { isStaleSyncTokenError } from "@/lib/quickbooks/sync/refund-reconcile";
import type { QuickBooksSyncResult } from "@/lib/quickbooks/sync/types";

type QuickBooksRequest = typeof quickBooksFetch;
type SyncFailure = Extract<QuickBooksSyncResult, { ok: false }>;

async function readInvoice(
  request: QuickBooksRequest,
  venueId: string,
  quickbooksId: string,
): Promise<{ ok: true; invoice: QboInvoice } | SyncFailure> {
  const result = await request(venueId, `/invoice/${encodeURIComponent(quickbooksId)}`);
  if (!result.ok) return { ok: false, error: result.error, retryable: result.retryable };
  const data = await result.response.json() as { Invoice?: QboInvoice };
  if (!data.Invoice?.Id || data.Invoice.SyncToken == null) {
    return { ok: false, error: "QuickBooks did not return the invoice.", retryable: true };
  }
  return { ok: true, invoice: data.Invoice };
}

async function writeInvoice(
  request: QuickBooksRequest,
  venueId: string,
  path: string,
  body: Record<string, unknown>,
): Promise<{ ok: true; invoice: QboInvoice } | SyncFailure> {
  const result = await request(venueId, path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!result.ok) {
    return {
      ok: false,
      error: result.error,
      // Someone saved it in QuickBooks between our read and write; read it again.
      retryable: result.retryable || isStaleSyncTokenError(result.error),
      uncertain: result.uncertain,
    };
  }
  const data = await result.response.json() as { Invoice?: QboInvoice };
  if (!data.Invoice?.Id) return { ok: false, error: "QuickBooks did not return the invoice.", retryable: true };
  return { ok: true, invoice: data.Invoice };
}

export function syncedInvoice(invoice: QboInvoice): QuickBooksSyncResult {
  return { ok: true, quickbooksId: invoice.Id, invoiceFingerprint: invoiceFingerprint(invoice) };
}

export async function updateInvoiceInQuickBooks(
  venueId: string,
  input: {
    quickbooksId: string;
    storedFingerprint: string | null;
    dueDate: string | null;
    mapped: QuickBooksInvoiceLinePayload;
    txnTaxDetail: Record<string, unknown> | undefined;
  },
  request: QuickBooksRequest = quickBooksFetch,
): Promise<QuickBooksSyncResult> {
  const read = await readInvoice(request, venueId, input.quickbooksId);
  if (!read.ok) return read;
  if (invoiceMatchesPayload(read.invoice, input.mapped, input.dueDate)) return syncedInvoice(read.invoice);
  if (wasEditedInQuickBooks(read.invoice, input.storedFingerprint)) {
    return { ok: false, error: EDITED_IN_QUICKBOOKS_MESSAGE, retryable: false };
  }
  const written = await writeInvoice(request, venueId, "/invoice", {
    // Sparse: fields we do not send, such as memos, keep their QuickBooks values.
    sparse: true,
    Id: read.invoice.Id,
    SyncToken: read.invoice.SyncToken,
    DueDate: input.dueDate ?? undefined,
    GlobalTaxCalculation: input.mapped.GlobalTaxCalculation,
    ...(input.txnTaxDetail ? { TxnTaxDetail: input.txnTaxDetail } : {}),
    Line: input.mapped.Line,
  });
  if (!written.ok) return written;
  const total = Number(written.invoice.TotalAmt);
  if (Math.round(total * 100) !== Math.round(input.mapped.expectedTotal * 100)) {
    return {
      ok: false,
      retryable: false,
      error: `QuickBooks invoice total ${total.toFixed(2)} does not match Hello to Cheers total ${input.mapped.expectedTotal.toFixed(2)}. Check the invoice in QuickBooks, then choose Retry now.`,
    };
  }
  return syncedInvoice(written.invoice);
}

export async function voidInvoiceInQuickBooks(
  venueId: string,
  input: { quickbooksId: string | null; storedFingerprint: string | null; invoiceNumber: string },
  request: QuickBooksRequest = quickBooksFetch,
): Promise<QuickBooksSyncResult> {
  if (!input.quickbooksId) {
    // It may have reached QuickBooks without us recording the match.
    const docNumber = input.invoiceNumber.replace(/'/g, "''");
    const query = encodeURIComponent(`select * from Invoice where DocNumber = '${docNumber}'`);
    const found = await request(venueId, `/query?query=${query}`);
    if (!found.ok) return { ok: false, error: found.error, retryable: found.retryable };
    const data = await found.response.json() as { QueryResponse?: { Invoice?: QboInvoice[] } };
    const unmatched = data.QueryResponse?.Invoice?.[0];
    if (!unmatched || isVoidedInQuickBooks(unmatched)) return { ok: true, quickbooksId: null };
    return { ok: false, error: UNMATCHED_VOID_MESSAGE, retryable: false };
  }
  const read = await readInvoice(request, venueId, input.quickbooksId);
  if (!read.ok) return read;
  if (isVoidedInQuickBooks(read.invoice)) return syncedInvoice(read.invoice);
  if (wasEditedInQuickBooks(read.invoice, input.storedFingerprint)) {
    return { ok: false, error: VOID_EDITED_IN_QUICKBOOKS_MESSAGE, retryable: false };
  }
  const written = await writeInvoice(request, venueId, "/invoice?operation=void", {
    Id: read.invoice.Id,
    SyncToken: read.invoice.SyncToken,
  });
  return written.ok ? syncedInvoice(written.invoice) : written;
}
