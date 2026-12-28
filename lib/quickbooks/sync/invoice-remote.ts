/**
 * Decides what may happen to an invoice that is already in QuickBooks.
 *
 * Hello to Cheers updates its own invoice when it is revised or voided. It
 * never overwrites an edit someone made in QuickBooks: only the parts our
 * update would replace are compared, so payments applied to the invoice, memos,
 * and other bookkeeping fields do not count as edits.
 */
import { createHash } from "node:crypto";

import type { QuickBooksInvoiceLinePayload } from "@/lib/quickbooks/sync/invoice-line-payload";

type QboRef = { value?: string };

export type QboInvoiceLine = {
  Amount?: number;
  DetailType?: string;
  Description?: string;
  SalesItemLineDetail?: {
    ItemRef?: QboRef;
    ClassRef?: QboRef;
    TaxCodeRef?: QboRef;
    Qty?: number;
    UnitPrice?: number;
    ServiceDate?: string;
  };
  DiscountLineDetail?: { PercentBased?: boolean; DiscountPercent?: number };
};

export type QboInvoice = {
  Id: string;
  SyncToken?: string;
  TotalAmt?: number;
  DueDate?: string;
  PrivateNote?: string;
  TxnTaxDetail?: { TotalTax?: number };
  Line?: QboInvoiceLine[];
};

const cents = (value: number | undefined): number => Math.round(Number(value ?? 0) * 100);

/** QuickBooks adds its own subtotal row; it is not something anyone typed. */
function enteredLines(invoice: QboInvoice): QboInvoiceLine[] {
  return (invoice.Line ?? []).filter((line) => line.DetailType !== "SubTotalLineDetail");
}

export function invoiceFingerprint(invoice: QboInvoice): string {
  const content = {
    total: cents(invoice.TotalAmt),
    tax: cents(invoice.TxnTaxDetail?.TotalTax),
    due: invoice.DueDate ?? null,
    lines: enteredLines(invoice).map((line) => [
      line.DetailType ?? null,
      cents(line.Amount),
      line.Description ?? null,
      line.SalesItemLineDetail?.ItemRef?.value ?? null,
      line.SalesItemLineDetail?.ClassRef?.value ?? null,
      line.SalesItemLineDetail?.TaxCodeRef?.value ?? null,
      line.SalesItemLineDetail?.Qty ?? null,
      line.SalesItemLineDetail?.UnitPrice ?? null,
      line.SalesItemLineDetail?.ServiceDate ?? null,
      line.DiscountLineDetail?.PercentBased ?? null,
    ]),
  };
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

/** QuickBooks keeps a voided invoice, zeroed, with a "Voided" note. */
export function isVoidedInQuickBooks(invoice: QboInvoice): boolean {
  return cents(invoice.TotalAmt) === 0 && /void/i.test(invoice.PrivateNote ?? "");
}

/** True when QuickBooks already shows exactly what we are about to send. */
export function invoiceMatchesPayload(
  invoice: QboInvoice,
  mapped: QuickBooksInvoiceLinePayload,
  dueDate: string | null,
): boolean {
  if (cents(invoice.TotalAmt) !== cents(mapped.expectedTotal)) return false;
  if (dueDate && invoice.DueDate !== dueDate) return false;
  const remote = enteredLines(invoice);
  return remote.length === mapped.Line.length
    && remote.every((line, index) => {
      const ours = mapped.Line[index]!;
      return line.DetailType === ours.DetailType
        && cents(line.Amount) === cents(ours.Amount)
        && (line.DetailType === "DiscountLineDetail"
          || (line.Description ?? "") === (ours.Description ?? ""));
    });
}

/**
 * Why this invoice must not be written, or null when it is safe.
 *
 * `storedFingerprint` is null for an invoice synced before edits were tracked.
 * SyncToken 0 then proves nothing has touched it since we created it. Anything
 * higher may be an edit or only a payment, so the message must not claim an edit.
 */
export function overwriteBlockedMessage(
  invoice: QboInvoice,
  storedFingerprint: string | null,
  action: "update" | "void",
): string | null {
  if (storedFingerprint) {
    if (invoiceFingerprint(invoice) === storedFingerprint) return null;
    return action === "void" ? VOID_EDITED_IN_QUICKBOOKS_MESSAGE : EDITED_IN_QUICKBOOKS_MESSAGE;
  }
  if (invoice.SyncToken === "0") return null;
  return action === "void" ? VOID_UNKNOWN_HISTORY_MESSAGE : UNKNOWN_HISTORY_MESSAGE;
}

export const EDITED_IN_QUICKBOOKS_MESSAGE =
  "This invoice was changed in QuickBooks, so Hello to Cheers did not overwrite it. "
  + "Update the invoice in QuickBooks to match this one, then choose Retry now.";

export const VOID_EDITED_IN_QUICKBOOKS_MESSAGE =
  "This invoice was changed in QuickBooks, so Hello to Cheers did not void it there. "
  + "Void it in QuickBooks, then choose Retry now.";

export const UNKNOWN_HISTORY_MESSAGE =
  "Hello to Cheers can't tell whether this older invoice was changed in QuickBooks, so it did not update it. "
  + "Update the invoice in QuickBooks to match this one, then choose Retry now.";

export const VOID_UNKNOWN_HISTORY_MESSAGE =
  "Hello to Cheers can't tell whether this older invoice was changed in QuickBooks, so it did not void it there. "
  + "Void it in QuickBooks, then choose Retry now.";

export const UNMATCHED_VOID_MESSAGE =
  "QuickBooks has an invoice with this number that was never matched to this one. "
  + "Void it in QuickBooks if it is the same invoice, then choose Retry now.";
