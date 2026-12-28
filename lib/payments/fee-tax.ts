/**
 * Invoice percent-tax rate used when a venue marks payment-method fees taxable.
 * Fee tax is collected with the payment. It does not change the invoice tax line
 * or the contracted installment.
 */

export async function loadInvoicePercentTaxRate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: { from: (table: string) => any },
  venueId: string,
  invoiceId: string | null | undefined,
): Promise<number | null> {
  if (!invoiceId) return null;
  const { data } = await client
    .from("invoice_line_items")
    .select("tax_rate_mode, tax_rate_value")
    .eq("invoice_id", invoiceId)
    .eq("venue_id", venueId)
    .eq("type", "tax");
  const rows = (data ?? []) as Array<{ tax_rate_mode: string | null; tax_rate_value: number | string | null }>;
  const percent = rows.find((row) => row.tax_rate_mode === "percent" && row.tax_rate_value != null);
  if (!percent) return null;
  const rate = Number(percent.tax_rate_value);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}
