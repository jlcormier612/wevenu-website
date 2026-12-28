import type { InvoiceWithLineItems } from "@/lib/invoices/types";

/** The invoice's percent tax rate, or null when it has none. */
export function invoicePercentTaxRate(invoice: Pick<InvoiceWithLineItems, "lineItems"> | null | undefined): number | null {
  return invoice?.lineItems.find((line) => line.type === "tax" && line.taxRateMode === "percent")?.taxRateValue ?? null;
}
