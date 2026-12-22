-- Phase 3: optional client autopay for rental installments.
-- Venue setting lives in commercial_booking_prefs.autopay and defaults off.
-- Tour-protection cards are never stored here and are never charged for rentals.
-- One installment can produce only one autopay attempt.

create table if not exists public.payment_autopay_enrollments (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  schedule_id uuid not null references public.payment_schedules(id) on delete cascade,
  stripe_customer_id text not null,
  stripe_payment_method_id text not null,
  payment_method_type text not null
    check (payment_method_type in ('card', 'us_bank_account')),
  card_funding text
    check (card_funding is null or card_funding in ('credit', 'debit', 'prepaid', 'unknown')),
  accepted_card_fee_percent numeric(5, 2),
  accepted_line_amounts jsonb not null default '{}'::jsonb,
  status text not null default 'active'
    check (status in ('active', 'needs_acceptance', 'disabled', 'failed')),
  enrolled_at timestamptz not null default now(),
  disabled_at timestamptz,
  disabled_by text
    check (disabled_by is null or disabled_by in ('venue', 'client', 'failure')),
  updated_at timestamptz not null default now(),
  unique (schedule_id)
);

create index if not exists payment_autopay_enrollments_venue_status
  on public.payment_autopay_enrollments (venue_id, status);

create table if not exists public.payment_autopay_attempts (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  enrollment_id uuid not null references public.payment_autopay_enrollments(id) on delete cascade,
  line_item_id uuid not null references public.payment_line_items(id) on delete cascade,
  stripe_payment_intent_id text,
  installment_amount numeric(12, 2) not null check (installment_amount >= 0),
  fee_amount numeric(12, 2) not null default 0 check (fee_amount >= 0),
  status text not null
    check (status in ('submitted', 'processing', 'succeeded', 'failed')),
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (line_item_id)
);

alter table public.payment_autopay_enrollments enable row level security;
alter table public.payment_autopay_attempts enable row level security;

create policy payment_autopay_enrollments_select on public.payment_autopay_enrollments
  for select
  to authenticated
  using (venue_id = current_user_venue_id() and coalesce(current_user_role(), '') <> 'staff');

create policy payment_autopay_enrollments_update on public.payment_autopay_enrollments
  for update
  to authenticated
  using (venue_id = current_user_venue_id() and coalesce(current_user_role(), '') <> 'staff')
  with check (venue_id = current_user_venue_id() and coalesce(current_user_role(), '') <> 'staff');

create policy payment_autopay_attempts_select on public.payment_autopay_attempts
  for select
  to authenticated
  using (venue_id = current_user_venue_id() and coalesce(current_user_role(), '') <> 'staff');

grant select on public.payment_autopay_enrollments to authenticated;
grant select on public.payment_autopay_attempts to authenticated;

comment on table public.payment_autopay_enrollments is
  'Client opt-in autopay for one payment schedule. Saved method lives on the venue Stripe account.';
comment on table public.payment_autopay_attempts is
  'One autopay charge attempt per installment. Failed attempts are not retried.';

notify pgrst, 'reload schema';
