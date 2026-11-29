-- Additive: venue-designated primary event date for countdowns / relative defaults.
-- Multi-day events must be set explicitly — do not backfill from start or end.
-- Does not rewrite contracts, invoices, or existing due_date rows.

alter table public.events
  add column if not exists primary_event_date date;

alter table public.events
  drop constraint if exists events_primary_event_date_in_reservation;

alter table public.events
  add constraint events_primary_event_date_in_reservation
  check (
    primary_event_date is null
    or (
      primary_event_date >= event_date
      and primary_event_date <= coalesce(event_end_date, event_date)
    )
  );

comment on column public.events.primary_event_date is
  'Venue-designated primary event date for countdowns and relative planning defaults. Null on multi-day until explicitly set; never infer from reservation start/end.';

-- Single-day only: set primary = event_date where unset. Multi-day left null (no inference).
update public.events
set primary_event_date = event_date
where primary_event_date is null
  and (event_end_date is null or event_end_date = event_date);
