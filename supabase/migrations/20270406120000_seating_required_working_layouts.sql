-- Seating completion: complementary setups are independent requirements;
-- alternatives within a setup are choices, not additional requirements.
--
-- Required layouts = each setup's working plan (operational → couple_selected →
-- first member by sort_order) when that plan has client_access = 'view'.
-- Events without setups keep legacy behavior (every client_access=view plan).
-- Unselected alternatives remain seatable; they must not block seating_submitted.

create or replace function public._event_seating_required_layout_ids(p_event_id uuid)
returns table (floor_plan_id uuid)
language sql
stable
set search_path to 'public'
as $$
  with setups as (
    select s.id as setup_id,
           s.operational_floor_plan_id,
           s.couple_selected_floor_plan_id
    from public.event_floor_plan_setups s
    where s.event_id = p_event_id
  ),
  setup_working as (
    select
      s.setup_id,
      coalesce(
        s.operational_floor_plan_id,
        s.couple_selected_floor_plan_id,
        (
          select m.floor_plan_id
          from public.event_floor_plan_setup_members m
          where m.setup_id = s.setup_id
          order by m.sort_order, m.floor_plan_id
          limit 1
        )
      ) as working_plan_id
    from setups s
  ),
  required_from_setups as (
    select distinct sw.working_plan_id as floor_plan_id
    from setup_working sw
    join public.floor_plans fp on fp.id = sw.working_plan_id
    where sw.working_plan_id is not null
      and fp.event_id = p_event_id
      and coalesce(fp.client_access, 'hidden') = 'view'
  ),
  has_setups as (
    select exists (select 1 from setups) as present
  ),
  legacy_required as (
    select fp.id as floor_plan_id
    from public.floor_plans fp
    where fp.event_id = p_event_id
      and coalesce(fp.client_access, 'hidden') = 'view'
      and not (select present from has_setups)
  )
  select floor_plan_id from required_from_setups
  union
  select floor_plan_id from legacy_required;
$$;

comment on function public._event_seating_required_layout_ids(uuid) is
  'Floor plan ids whose seating submissions are required for event seating_submitted. Setup working layouts only (or all view plans when the event has no setups).';

revoke all on function public._event_seating_required_layout_ids(uuid) from public, anon, authenticated;

create or replace function public._event_seating_required_layouts_complete(
  p_event_id uuid
) returns boolean
language sql
stable
set search_path to 'public'
as $$
  select
    exists (select 1 from public._event_seating_required_layout_ids(p_event_id))
    and not exists (
      select 1
      from public._event_seating_required_layout_ids(p_event_id) r
      where not exists (
        select 1
        from public.seating_submissions s
        where s.floor_plan_id = r.floor_plan_id
      )
    );
$$;

comment on function public._event_seating_required_layouts_complete(uuid) is
  'True when every required seating layout (setup working layouts with seating, or legacy view plans) has at least one seating submission. Unselected alternatives do not block.';

-- Sync seating_submitted task when working layout / requirements change.
create or replace function public.sync_event_seating_task_status(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_venue_id uuid := public.current_user_venue_id();
  v_complete boolean;
  v_completed_task_id uuid;
  v_reopened int := 0;
  v_completed int := 0;
begin
  if v_venue_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_authorized');
  end if;
  if not exists (
    select 1 from public.events e where e.id = p_event_id and e.venue_id = v_venue_id
  ) then
    return jsonb_build_object('ok', false, 'error', 'event_not_found');
  end if;

  v_complete := public._event_seating_required_layouts_complete(p_event_id);

  if v_complete then
    for v_completed_task_id in
      update public.event_tasks
      set status = 'complete', completed_at = now(), completed_by = 'system'
      where venue_id = v_venue_id and event_id = p_event_id
        and auto_complete_trigger = 'seating_submitted'
        and status in ('pending', 'blocked', 'overdue')
      returning id
    loop
      v_completed := v_completed + 1;
      update public.event_tasks
      set status = 'pending'
      where depends_on_event_task_id = v_completed_task_id and status = 'blocked' and venue_id = v_venue_id;
    end loop;
  else
    update public.event_tasks
    set status = 'pending', completed_at = null, completed_by = null
    where venue_id = v_venue_id and event_id = p_event_id
      and auto_complete_trigger = 'seating_submitted'
      and status = 'complete';
    get diagnostics v_reopened = row_count;
  end if;

  return jsonb_build_object(
    'ok', true,
    'allRequiredLayoutsSubmitted', v_complete,
    'tasksCompleted', v_completed,
    'tasksReopened', v_reopened
  );
end;
$$;

comment on function public.sync_event_seating_task_status(uuid) is
  'Recomputes seating_submitted against required working layouts after a setup working-layout change. Does not mutate guest_seat_assignments.';

grant execute on function public.sync_event_seating_task_status(uuid) to authenticated;

-- Client seating picker: expose setup + working vs alternative for labels.
create or replace function public.get_seating_floor_plans(p_token text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_ids record;
begin
  select * into v_ids from public._resolve_portal_ids(p_token);
  if v_ids.event_id is null then return '[]'::jsonb; end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', x.id,
        'name', x.name,
        'isDelegated', x.is_delegated,
        'hasAssignments', x.has_assignments,
        'lastSubmission', x.last_submission,
        'setupId', x.setup_id,
        'setupName', x.setup_name,
        'isWorkingLayout', x.is_working_layout
      )
      order by x.created_at, x.name
    )
    from (
      select
        fp.id,
        fp.name,
        fp.created_at,
        exists (
          select 1 from public.seating_delegations d
          where d.floor_plan_id = fp.id and d.revoked_at is null
        ) as is_delegated,
        exists (
          select 1 from public.guest_seat_assignments a where a.floor_plan_id = fp.id
        ) as has_assignments,
        (
          select jsonb_build_object(
            'count', s.guest_count,
            'submittedAt', s.created_at,
            'submittedBy', s.submitted_by
          )
          from public.seating_submissions s
          where s.floor_plan_id = fp.id
          order by s.created_at desc limit 1
        ) as last_submission,
        mem.setup_id,
        st.name as setup_name,
        case
          when mem.setup_id is null then null
          when fp.id = coalesce(
            st.operational_floor_plan_id,
            st.couple_selected_floor_plan_id,
            (
              select m2.floor_plan_id
              from public.event_floor_plan_setup_members m2
              where m2.setup_id = mem.setup_id
              order by m2.sort_order, m2.floor_plan_id
              limit 1
            )
          ) then true
          else false
        end as is_working_layout
      from public.floor_plans fp
      left join lateral (
        select m.setup_id
        from public.event_floor_plan_setup_members m
        where m.floor_plan_id = fp.id
        order by m.sort_order
        limit 1
      ) mem on true
      left join public.event_floor_plan_setups st
        on st.id = mem.setup_id and st.event_id = v_ids.event_id
      where fp.event_id = v_ids.event_id and fp.client_access != 'hidden'
    ) x
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.get_seating_floor_plans(text) to anon, authenticated;

notify pgrst, 'reload schema';
