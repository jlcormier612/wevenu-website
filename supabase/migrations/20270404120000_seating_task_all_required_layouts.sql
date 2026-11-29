-- D3: complete event-level seating_submitted only when every seating-enabled
-- layout for the event has a submission. Seating remains per floor_plan_id.
-- Layouts with client_access = 'hidden' do not require seating charts.

create or replace function public._event_seating_required_layouts_complete(
  p_event_id uuid
) returns boolean
language sql
stable
set search_path to 'public'
as $$
  select
    exists (
      select 1
      from public.floor_plans fp
      where fp.event_id = p_event_id
        and coalesce(fp.client_access, 'hidden') = 'view'
    )
    and not exists (
      select 1
      from public.floor_plans fp
      where fp.event_id = p_event_id
        and coalesce(fp.client_access, 'hidden') = 'view'
        and not exists (
          select 1
          from public.seating_submissions s
          where s.floor_plan_id = fp.id
        )
    );
$$;

comment on function public._event_seating_required_layouts_complete(uuid) is
  'True when every seating-enabled (client_access=view) floor plan for the event has at least one seating submission.';

create or replace function public.submit_seating_plan(p_token text, p_floor_plan_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_ids record;
  v_snapshot jsonb;
  v_submission_id uuid;
  v_completed_task_id uuid;
  v_celebrated boolean := false;
  v_all_required boolean := false;
begin
  select * into v_ids from public._resolve_portal_ids(p_token);
  if v_ids.event_id is null then return jsonb_build_object('ok', false, 'error', 'invalid_token'); end if;
  if v_ids.access_level in ('financial', 'view_only') then
    return jsonb_build_object('ok', false, 'error', 'not_authorized');
  end if;

  if not exists (
    select 1 from public.floor_plans where id = p_floor_plan_id and event_id = v_ids.event_id and client_access != 'hidden'
  ) then
    return jsonb_build_object('ok', false, 'error', 'floor_plan_not_found');
  end if;

  if exists (select 1 from public.seating_delegations where floor_plan_id = p_floor_plan_id and revoked_at is null) then
    return jsonb_build_object('ok', false, 'error', 'delegated_to_venue');
  end if;

  v_snapshot := public._build_seating_json(v_ids.client_id, v_ids.venue_id, p_floor_plan_id);

  insert into public.seating_submissions (client_id, venue_id, event_id, floor_plan_id, snapshot, guest_count, submitted_by)
  values (v_ids.client_id, v_ids.venue_id, v_ids.event_id, p_floor_plan_id, v_snapshot,
          coalesce((v_snapshot -> 'stats' ->> 'totalAssigned')::integer, 0), 'couple')
  returning id into v_submission_id;

  v_all_required := public._event_seating_required_layouts_complete(v_ids.event_id);

  if v_all_required then
    for v_completed_task_id in
      update public.event_tasks
      set status = 'complete', completed_at = now(), completed_by = 'system'
      where venue_id = v_ids.venue_id and event_id = v_ids.event_id
        and auto_complete_trigger = 'seating_submitted'
        and status in ('pending', 'blocked', 'overdue')
      returning id
    loop
      update public.event_tasks
      set status = 'pending'
      where depends_on_event_task_id = v_completed_task_id and status = 'blocked' and venue_id = v_ids.venue_id;
    end loop;

    insert into public.luv_celebrations (venue_id, client_id, event_id, celebration_type, entity_id)
    values (v_ids.venue_id, v_ids.client_id, v_ids.event_id, 'seating_submitted', v_submission_id)
    on conflict (client_id, celebration_type) do nothing
    returning true into v_celebrated;
  end if;

  return jsonb_build_object(
    'ok', true,
    'submissionId', v_submission_id,
    'celebrated', coalesce(v_celebrated, false),
    'allRequiredLayoutsSubmitted', v_all_required
  );
end;
$$;

create or replace function public.submit_seating_plan_as_venue(p_floor_plan_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_venue_id uuid := current_user_venue_id();
  v_delegation record;
  v_client_id uuid;
  v_event_id uuid;
  v_snapshot jsonb;
  v_submission_id uuid;
  v_completed_task_id uuid;
  v_all_required boolean := false;
begin
  if v_venue_id is null or not public.seating_role_can_edit() then
    return jsonb_build_object('ok', false, 'error', 'not_authorized');
  end if;

  select * into v_delegation from public.seating_delegations
  where floor_plan_id = p_floor_plan_id and venue_id = v_venue_id and revoked_at is null;
  if v_delegation.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_delegated');
  end if;

  v_client_id := v_delegation.client_id;
  v_event_id := v_delegation.event_id;

  v_snapshot := public._build_seating_json(v_client_id, v_venue_id, p_floor_plan_id);

  insert into public.seating_submissions (client_id, venue_id, event_id, floor_plan_id, snapshot, guest_count, submitted_by)
  values (v_client_id, v_venue_id, v_event_id, p_floor_plan_id, v_snapshot,
          coalesce((v_snapshot -> 'stats' ->> 'totalAssigned')::integer, 0), 'venue')
  returning id into v_submission_id;

  v_all_required := public._event_seating_required_layouts_complete(v_event_id);

  if v_all_required then
    for v_completed_task_id in
      update public.event_tasks
      set status = 'complete', completed_at = now(), completed_by = 'system'
      where venue_id = v_venue_id and event_id = v_event_id
        and auto_complete_trigger = 'seating_submitted'
        and status in ('pending', 'blocked', 'overdue')
      returning id
    loop
      update public.event_tasks
      set status = 'pending'
      where depends_on_event_task_id = v_completed_task_id and status = 'blocked' and venue_id = v_venue_id;
    end loop;
  end if;

  return jsonb_build_object(
    'ok', true,
    'submissionId', v_submission_id,
    'allRequiredLayoutsSubmitted', v_all_required
  );
end;
$$;

grant execute on function public.submit_seating_plan(text, uuid) to anon, authenticated;
grant execute on function public.submit_seating_plan_as_venue(uuid) to authenticated;
