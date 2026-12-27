-- What QuickBooks held for this invoice right after our last write. If
-- QuickBooks holds something else later, someone edited the invoice there and
-- our next update must not overwrite it. Additive; null means never recorded.
alter table public.invoices
  add column if not exists quickbooks_synced_fingerprint text;

comment on column public.invoices.quickbooks_synced_fingerprint is
  'Hash of the QuickBooks invoice contents after the last Hello to Cheers write. Used to detect edits made in QuickBooks.';
