-- Method-fee tax is collected with the fee and is never part of the invoice balance.
-- A bank-method replace stays pending until Stripe finishes verification.

alter table public.payment_line_items
  add column if not exists method_fee_tax_amount numeric(12, 2) not null default 0
    check (method_fee_tax_amount >= 0),
  add column if not exists method_fee_tax_refunded_amount numeric(12, 2) not null default 0
    check (method_fee_tax_refunded_amount >= 0),
  add column if not exists pending_method_fee_tax_amount numeric(12, 2) not null default 0
    check (pending_method_fee_tax_amount >= 0);

comment on column public.payment_line_items.method_fee_tax_amount is
  'Tax collected on a payment-method fee when the venue marked fees taxable. Not part of invoice balance.';
comment on column public.payment_line_items.method_fee_tax_refunded_amount is
  'Portion of method_fee_tax_amount already returned with a full refund of this payment.';
comment on column public.payment_line_items.pending_method_fee_tax_amount is
  'Fee tax included on the open Stripe Checkout Session (cleared when paid or abandoned).';

alter table public.payment_autopay_enrollments
  add column if not exists pending_replace_setup_intent_id text;

comment on column public.payment_autopay_enrollments.pending_replace_setup_intent_id is
  'SetupIntent for a replacement method that still needs verification. The saved method stays unchanged until this succeeds.';

notify pgrst, 'reload schema';
