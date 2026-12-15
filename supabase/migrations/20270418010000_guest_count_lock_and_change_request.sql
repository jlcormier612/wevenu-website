-- Guest count lock + change request
-- After the couple's first final submission, further changes require a
-- pending request that the venue must approve or deny. Live RSVP counts
-- stay private suggestions until committed.

create table if not exists public.guest_count_change_requests (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  requested_count integer not null check (requested_count >= 0),
  reason text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'denied')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  resolution_note text
);

create index if not exists guest_count_change_requests_event_created
  on public.guest_count_change_requests (event_id, created_at desc);

create unique index if not exists guest_count_change_requests_one_pending_per_event
  on public.guest_count_change_requests (event_id)
  where status = 'pending';

alter table public.guest_count_change_requests enable row level security;

drop policy if exists guest_count_change_requests_venue_select on public.guest_count_change_requests;
create policy guest_count_change_requests_venue_select
  on public.guest_count_change_requests for select
  using (venue_id = public.current_user_venue_id());

grant select on public.guest_count_change_requests to authenticated;

-- ── Status read (portal) ────────────────────────────────────────────────────
create or replace function public.get_guest_count_status(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.client_portal_sessions%rowtype;
  v_event   public.events%rowtype;
  v_live_count integer;
  v_has_submission boolean := false;
  v_pending jsonb := null;
begin
  select * into v_session
  from public.client_portal_sessions
  where access_token = p_token and (expires_at is null or expires_at > now());
  if not found then return jsonb_build_object('error', 'invalid_token'); end if;

  select * into v_event
  from public.events
  where client_id = v_session.client_id and venue_id = v_session.venue_id
    and status not in ('cancelled', 'complete')
  order by event_date asc limit 1;

  select count(*) filter (where rsvp_status = 'attending')
       + count(*) filter (where rsvp_status = 'attending' and plus_one = true)
  into v_live_count
  from public.couple_guests
  where client_id = v_session.client_id and venue_id = v_session.venue_id;

  select exists (
    select 1 from public.guest_count_submissions s
    where s.client_id = v_session.client_id and s.venue_id = v_session.venue_id
      and (v_event.id is null or s.event_id = v_event.id)
  ) into v_has_submission;

  if v_event.id is not null then
    select jsonb_build_object(
      'id', r.id,
      'count', r.requested_count,
      'reason', r.reason,
      'requestedAt', r.created_at
    )
    into v_pending
    from public.guest_count_change_requests r
    where r.event_id = v_event.id and r.status = 'pending'
    order by r.created_at desc
    limit 1;
  end if;

  return jsonb_build_object(
    'liveSuggestedCount', coalesce(v_live_count, 0),
    'currentEventGuestCount', v_event.guest_count,
    'locked', coalesce(v_has_submission, false),
    'pendingChangeRequest', v_pending,
    'lastSubmission', (
      select jsonb_build_object('count', s.submitted_count, 'note', s.note, 'submittedAt', s.created_at)
      from public.guest_count_submissions s
      where s.client_id = v_session.client_id and s.venue_id = v_session.venue_id
        and (v_event.id is null or s.event_id = v_event.id)
      order by s.created_at desc limit 1
    )
  );
end;
$$;

grant execute on function public.get_guest_count_status(text) to anon, authenticated;

-- ── First final submit only (lock after) ────────────────────────────────────
create or replace function public.submit_guest_count(p_token text, p_count integer, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session   public.client_portal_sessions%rowtype;
  v_event     public.events%rowtype;
  v_submission_id uuid;
  v_completed_task_id uuid;
  v_celebrated boolean := false;
  v_has_submission boolean := false;
begin
  select * into v_session
  from public.client_portal_sessions
  where access_token = p_token and (expires_at is null or expires_at > now());
  if not found then return jsonb_build_object('ok', false, 'error', 'invalid_token'); end if;

  if p_count is null or p_count < 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_count');
  end if;

  select * into v_event
  from public.events
  where client_id = v_session.client_id and venue_id = v_session.venue_id
    and status not in ('cancelled', 'complete')
  order by event_date asc limit 1;

  if v_event.id is null then
    return jsonb_build_object('ok', false, 'error', 'event_not_found');
  end if;

  select exists (
    select 1 from public.guest_count_submissions s
    where s.event_id = v_event.id
  ) into v_has_submission;

  if v_has_submission then
    return jsonb_build_object(
      'ok', false,
      'error', 'locked',
      'message', 'Your final guest count is locked. Request a change for venue review.'
    );
  end if;

  insert into public.guest_count_submissions (client_id, venue_id, event_id, submitted_count, note)
  values (v_session.client_id, v_session.venue_id, v_event.id, p_count, nullif(trim(p_note), ''))
  returning id into v_submission_id;

  update public.events
  set guest_count = p_count, updated_at = now()
  where id = v_event.id;

  for v_completed_task_id in
    update public.event_tasks
    set status = 'complete', completed_at = now(), completed_by = 'system'
    where venue_id = v_session.venue_id and event_id = v_event.id
      and auto_complete_trigger = 'guest_count_finalized'
      and status in ('pending', 'blocked', 'overdue')
    returning id
  loop
    update public.event_tasks
    set status = 'pending'
    where depends_on_event_task_id = v_completed_task_id
      and status = 'blocked' and venue_id = v_session.venue_id;
  end loop;

  insert into public.luv_celebrations (venue_id, client_id, event_id, celebration_type, entity_id)
  values (v_session.venue_id, v_session.client_id, v_event.id, 'guest_list_submitted', v_submission_id)
  on conflict (client_id, celebration_type) do nothing
  returning true into v_celebrated;

  perform public.create_venue_notification(
    v_session.venue_id, v_event.id, 'final_guest_count_submitted',
    'Final guest count submitted',
    coalesce(v_event.name, 'A couple') || ' submitted their final guest count: ' || p_count::text || '.',
    '/events/' || v_event.id::text,
    '🔢'
  );

  return jsonb_build_object(
    'ok', true,
    'submissionId', v_submission_id,
    'count', p_count,
    'celebrated', coalesce(v_celebrated, false),
    'locked', true
  );
end;
$$;

grant execute on function public.submit_guest_count(text, integer, text) to anon, authenticated;

-- ── Couple requests a change while locked ───────────────────────────────────
create or replace function public.request_guest_count_change(
  p_token text,
  p_count integer,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.client_portal_sessions%rowtype;
  v_event   public.events%rowtype;
  v_request_id uuid;
  v_has_submission boolean := false;
  v_pending_id uuid;
begin
  select * into v_session
  from public.client_portal_sessions
  where access_token = p_token and (expires_at is null or expires_at > now());
  if not found then return jsonb_build_object('ok', false, 'error', 'invalid_token'); end if;

  if p_count is null or p_count < 0 then
    return jsonb_build_object('ok', false, 'error', 'invalid_count');
  end if;

  select * into v_event
  from public.events
  where client_id = v_session.client_id and venue_id = v_session.venue_id
    and status not in ('cancelled', 'complete')
  order by event_date asc limit 1;

  if v_event.id is null then
    return jsonb_build_object('ok', false, 'error', 'event_not_found');
  end if;

  select exists (
    select 1 from public.guest_count_submissions s where s.event_id = v_event.id
  ) into v_has_submission;

  if not v_has_submission then
    return jsonb_build_object(
      'ok', false,
      'error', 'not_locked',
      'message', 'Submit your final guest count first.'
    );
  end if;

  select r.id into v_pending_id
  from public.guest_count_change_requests r
  where r.event_id = v_event.id and r.status = 'pending'
  limit 1;

  if v_pending_id is not null then
    return jsonb_build_object(
      'ok', false,
      'error', 'pending_exists',
      'message', 'A change request is already waiting for venue review.',
      'requestId', v_pending_id
    );
  end if;

  insert into public.guest_count_change_requests (
    venue_id, event_id, client_id, requested_count, reason, status
  ) values (
    v_session.venue_id,
    v_event.id,
    v_session.client_id,
    p_count,
    nullif(trim(coalesce(p_reason, '')), ''),
    'pending'
  )
  returning id into v_request_id;

  perform public.create_venue_notification(
    v_session.venue_id, v_event.id, 'final_guest_count_submitted',
    'Guest count change requested',
    coalesce(v_event.name, 'A couple')
      || ' requested a guest count change to '
      || p_count::text
      || '. Review and approve or deny on the event.',
    '/events/' || v_event.id::text,
    '🔢'
  );

  return jsonb_build_object(
    'ok', true,
    'requestId', v_request_id,
    'count', p_count
  );
end;
$$;

grant execute on function public.request_guest_count_change(text, integer, text) to anon, authenticated;

-- ── Venue resolve ───────────────────────────────────────────────────────────
create or replace function public.resolve_guest_count_change_request(
  p_request_id uuid,
  p_approve boolean,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_venue_id uuid := public.current_user_venue_id();
  v_req public.guest_count_change_requests%rowtype;
  v_submission_id uuid;
  v_actor uuid := auth.uid();
begin
  if v_venue_id is null then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  select * into v_req
  from public.guest_count_change_requests
  where id = p_request_id and venue_id = v_venue_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if v_req.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'already_resolved');
  end if;

  if coalesce(p_approve, false) then
    insert into public.guest_count_submissions (client_id, venue_id, event_id, submitted_count, note)
    values (
      v_req.client_id,
      v_req.venue_id,
      v_req.event_id,
      v_req.requested_count,
      coalesce(nullif(trim(coalesce(p_note, '')), ''), 'Approved guest count change request')
    )
    returning id into v_submission_id;

    update public.events
    set guest_count = v_req.requested_count, updated_at = now()
    where id = v_req.event_id and venue_id = v_venue_id;

    update public.guest_count_change_requests
    set
      status = 'approved',
      resolved_at = now(),
      resolved_by = v_actor,
      resolution_note = nullif(trim(coalesce(p_note, '')), '')
    where id = v_req.id;

    return jsonb_build_object(
      'ok', true,
      'status', 'approved',
      'count', v_req.requested_count,
      'submissionId', v_submission_id
    );
  end if;

  update public.guest_count_change_requests
  set
    status = 'denied',
    resolved_at = now(),
    resolved_by = v_actor,
    resolution_note = nullif(trim(coalesce(p_note, '')), '')
  where id = v_req.id;

  return jsonb_build_object('ok', true, 'status', 'denied');
end;
$$;

grant execute on function public.resolve_guest_count_change_request(uuid, boolean, text) to authenticated;

create or replace function public.get_pending_guest_count_change_request(
  p_venue_id uuid,
  p_event_id uuid
)
returns jsonb
language sql
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'id', r.id,
    'count', r.requested_count,
    'reason', r.reason,
    'requestedAt', r.created_at
  )
  from public.guest_count_change_requests r
  where r.venue_id = p_venue_id
    and r.event_id = p_event_id
    and r.status = 'pending'
  order by r.created_at desc
  limit 1;
$$;

grant execute on function public.get_pending_guest_count_change_request(uuid, uuid) to authenticated;
