-- Booking retainer obligation kind: paid retainer satisfies the deposit gate
-- for Reports Bookings but is labeled separately from a balance-applying deposit.
-- Additive only — existing deposit | installment | final | other unchanged.

alter table public.payment_line_items
  drop constraint if exists payment_line_items_obligation_kind_check;

alter table public.payment_line_items
  add constraint payment_line_items_obligation_kind_check
  check (
    obligation_kind is null
    or obligation_kind in ('deposit', 'installment', 'final', 'other', 'booking_retainer')
  );

comment on column public.payment_line_items.obligation_kind is
  'Typed payment obligation: deposit | installment | final | other | booking_retainer. '
  'booking_retainer counts as the booking deposit for Reports but does not apply to rental balance.';
