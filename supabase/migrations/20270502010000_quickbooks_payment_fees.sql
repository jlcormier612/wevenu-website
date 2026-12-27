-- Card fees and Stripe's charge in QuickBooks. Additive.
--
-- quickbooks_fees_status is null for payments synced before this existed.
-- Those stay as they are in QuickBooks; nothing is backfilled.
alter table public.payment_line_items
  add column if not exists quickbooks_fees_status text
    check (quickbooks_fees_status in ('pending', 'done')),
  add column if not exists quickbooks_fee_receipt_id text,
  add column if not exists quickbooks_stripe_charge_id text;

comment on column public.payment_line_items.quickbooks_fees_status is
  'pending: the payment is in QuickBooks and its fees still have to be. done: both are. Null: synced before fees were recorded.';
comment on column public.payment_line_items.quickbooks_fee_receipt_id is
  'QuickBooks SalesReceipt.Id for the fee the client paid.';
comment on column public.payment_line_items.quickbooks_stripe_charge_id is
  'QuickBooks Purchase.Id for the fee Stripe kept.';

alter table public.quickbooks_connections
  add column if not exists fee_account_refs jsonb;

comment on column public.quickbooks_connections.fee_account_refs is
  'QuickBooks ids of the accounts and item Hello to Cheers created for payment fees, tagged with the company they belong to.';
