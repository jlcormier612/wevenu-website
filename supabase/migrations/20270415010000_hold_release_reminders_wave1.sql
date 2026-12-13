-- Wave 1: opt-in T-1 hold release reminders (prospect email + venue staff).
-- Extends date_holds + task_reminders; does not invent a second scheduler.

-- ── 1. Per-hold opt-in flags ─────────────────────────────────────────────────

alter table public.date_holds
  add column if not exists remind_prospect_before_release boolean not null default false,
  add column if not exists remind_venue_before_release boolean not null default false;

comment on column public.date_holds.remind_prospect_before_release is
  'Wave 1: when true and expires_at is set, schedule a T-1 email to the lead.';
comment on column public.date_holds.remind_venue_before_release is
  'Wave 1: when true and expires_at is set, schedule a T-1 venue notification.';

-- Flags only meaningful with an auto-release date.
alter table public.date_holds drop constraint if exists date_holds_release_reminder_flags_check;
alter table public.date_holds add constraint date_holds_release_reminder_flags_check check (
  expires_at is not null
  or (
    remind_prospect_before_release = false
    and remind_venue_before_release = false
  )
);

-- ── 2. task_reminders — date_hold source + lead notify role ──────────────────

alter table public.task_reminders
  add column if not exists date_hold_id uuid references public.date_holds(id) on delete cascade;

comment on column public.task_reminders.date_hold_id is
  'Hold-release reminder source. Exactly one of event_task / tour / payment / contract / date_hold.';

alter table public.task_reminders drop constraint if exists task_reminders_source_check;
alter table public.task_reminders add constraint task_reminders_source_check check (
  (case when event_task_id        is not null then 1 else 0 end) +
  (case when tour_appointment_id  is not null then 1 else 0 end) +
  (case when payment_line_item_id is not null then 1 else 0 end) +
  (case when contract_id          is not null then 1 else 0 end) +
  (case when date_hold_id         is not null then 1 else 0 end) = 1
);

create index if not exists task_reminders_by_date_hold
  on public.task_reminders (date_hold_id, status)
  where date_hold_id is not null;

-- Allow notify_role = lead for prospect hold emails (not couple/portal).
alter table public.task_reminders drop constraint if exists task_reminders_notify_role_check;
alter table public.task_reminders add constraint task_reminders_notify_role_check check (
  notify_role in ('coordinator', 'couple', 'vendor', 'team', 'lead')
);

alter table public.notification_log drop constraint if exists notification_log_recipient_role_check;
alter table public.notification_log add constraint notification_log_recipient_role_check check (
  recipient_role in ('coordinator', 'couple', 'vendor', 'team', 'lead')
);

-- When a hold leaves active (released / converted / expired), cancel pending reminders.
create or replace function public.cancel_hold_release_reminders_on_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE'
     and old.status = 'active'
     and new.status is distinct from 'active'
  then
    update public.task_reminders
    set status = 'cancelled'
    where date_hold_id = new.id
      and status = 'pending';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_cancel_hold_release_reminders on public.date_holds;
create trigger trg_cancel_hold_release_reminders
  after update of status on public.date_holds
  for each row
  execute function public.cancel_hold_release_reminders_on_status();

notify pgrst, 'reload schema';
