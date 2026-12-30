-- Day-before tour reminders can be turned off in Communications.
-- Default stays on so existing venues keep the current reminder.

alter table public.venue_reminder_cadence
  add column if not exists tour_reminders_enabled boolean not null default true;

drop function if exists public.update_reminder_cadence(int[], text, int[], text);

create or replace function public.get_reminder_cadence()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_venue_id uuid;
  v_row      public.venue_reminder_cadence%rowtype;
begin
  v_venue_id := public.current_user_venue_id();
  if v_venue_id is null then return jsonb_build_object('error', 'not_found'); end if;

  select * into v_row from public.venue_reminder_cadence where venue_id = v_venue_id;
  if not found then
    return jsonb_build_object(
      'paymentBeforeDueOffsets',  to_jsonb(array[-21, -14, -7]),
      'paymentAfterDueCadence',   'daily',
      'contractBeforeDueOffsets', to_jsonb(array[-21, -14, -7]),
      'taskAfterDueCadence',      'every_3_days',
      'tourRemindersEnabled',     true
    );
  end if;

  return jsonb_build_object(
    'paymentBeforeDueOffsets',  to_jsonb(v_row.payment_before_due_offsets),
    'paymentAfterDueCadence',   v_row.payment_after_due_cadence,
    'contractBeforeDueOffsets', to_jsonb(v_row.contract_before_due_offsets),
    'taskAfterDueCadence',      v_row.task_after_due_cadence,
    'tourRemindersEnabled',     coalesce(v_row.tour_reminders_enabled, true)
  );
end;
$$;

create or replace function public.update_reminder_cadence(
  p_payment_before_due_offsets  int[] default null,
  p_payment_after_due_cadence   text  default null,
  p_contract_before_due_offsets int[] default null,
  p_task_after_due_cadence      text  default null,
  p_tour_reminders_enabled      boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_venue_id uuid;
  v_payment_offsets  int[];
  v_contract_offsets int[];
begin
  v_venue_id := public.current_user_venue_id();
  if v_venue_id is null then return jsonb_build_object('ok', false); end if;

  if p_payment_before_due_offsets is not null then
    select coalesce(
      (select array_agg(d order by d)
       from (select distinct unnest(p_payment_before_due_offsets) as d) s
       where d = any (array[-21, -14, -7, 0])),
      array[]::int[]
    ) into v_payment_offsets;
  end if;

  if p_contract_before_due_offsets is not null then
    select coalesce(
      (select array_agg(d order by d)
       from (select distinct unnest(p_contract_before_due_offsets) as d) s
       where d = any (array[-21, -14, -7, 0])),
      array[]::int[]
    ) into v_contract_offsets;
  end if;

  insert into public.venue_reminder_cadence (
    venue_id,
    payment_before_due_offsets,
    payment_after_due_cadence,
    contract_before_due_offsets,
    task_after_due_cadence,
    tour_reminders_enabled,
    updated_at
  ) values (
    v_venue_id,
    coalesce(v_payment_offsets, array[-21, -14, -7]),
    coalesce(p_payment_after_due_cadence, 'daily'),
    coalesce(v_contract_offsets, array[-21, -14, -7]),
    coalesce(p_task_after_due_cadence, 'every_3_days'),
    coalesce(p_tour_reminders_enabled, true),
    now()
  )
  on conflict (venue_id) do update set
    payment_before_due_offsets  = coalesce(v_payment_offsets,  venue_reminder_cadence.payment_before_due_offsets),
    payment_after_due_cadence   = coalesce(p_payment_after_due_cadence,   venue_reminder_cadence.payment_after_due_cadence),
    contract_before_due_offsets = coalesce(v_contract_offsets, venue_reminder_cadence.contract_before_due_offsets),
    task_after_due_cadence      = coalesce(p_task_after_due_cadence,      venue_reminder_cadence.task_after_due_cadence),
    tour_reminders_enabled      = coalesce(p_tour_reminders_enabled,      venue_reminder_cadence.tour_reminders_enabled),
    updated_at = now();

  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.get_reminder_cadence() to authenticated;
grant execute on function public.update_reminder_cadence(int[], text, int[], text, boolean) to authenticated;
