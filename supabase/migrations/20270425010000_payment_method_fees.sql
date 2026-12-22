-- Phase 2: payment-method fees (card + Venmo/Zelle).
-- Fee dollars are stored on the installment row but never change the contracted
-- installment amount or invoice balance. Settings live in commercial_booking_prefs
-- (paymentFees) and default off in application normalize — no venue rows flipped on.

alter table public.payment_line_items
  add column if not exists method_fee_amount numeric(12, 2) not null default 0
    check (method_fee_amount >= 0),
  add column if not exists method_fee_kind text
    check (method_fee_kind is null or method_fee_kind in ('card', 'venmo_zelle')),
  add column if not exists method_fee_refunded_amount numeric(12, 2) not null default 0
    check (method_fee_refunded_amount >= 0);

comment on column public.payment_line_items.method_fee_amount is
  'Payment-method fee collected with this installment (card or Venmo/Zelle). Not part of invoice balance.';
comment on column public.payment_line_items.method_fee_kind is
  'card | venmo_zelle when a method fee was collected; null when none.';
comment on column public.payment_line_items.method_fee_refunded_amount is
  'Portion of method_fee_amount already returned with refunds of this payment.';

-- Pending checkout intent: fee to charge if the couple confirms the credit-card path.
alter table public.payment_line_items
  add column if not exists pending_method_fee_amount numeric(12, 2) not null default 0
    check (pending_method_fee_amount >= 0),
  add column if not exists pending_method_fee_kind text
    check (pending_method_fee_kind is null or pending_method_fee_kind in ('card', 'venmo_zelle'));

comment on column public.payment_line_items.pending_method_fee_amount is
  'Fee amount included on the open Stripe Checkout Session (cleared when paid or abandoned).';
comment on column public.payment_line_items.pending_method_fee_kind is
  'Fee kind for the open Checkout Session, if any.';
