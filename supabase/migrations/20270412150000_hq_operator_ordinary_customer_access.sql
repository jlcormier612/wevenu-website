-- Ordinary customer HQ operator access.
-- Same server-verified, venue-scoped, time-bounded session model.
-- White Glove venues continue to use hq_start_operator_venue_context.

alter table public.hq_operator_venue_context
  drop constraint if exists hq_operator_venue_context_purpose_check;

alter table public.hq_operator_venue_context
  add constraint hq_operator_venue_context_purpose_check
  check (purpose in ('white_glove_configure', 'customer_configure'));

create or replace function public.hq_operator_active_venue_id()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  v_venue uuid;
begin
  if uid is null then
    return null;
  end if;
  if not public.is_hq_admin() then
    return null;
  end if;
  select c.venue_id into v_venue
  from public.hq_operator_venue_context c
  where c.user_id = uid
    and c.expires_at > now()
    and c.purpose in ('white_glove_configure', 'customer_configure')
  limit 1;
  return v_venue;
end;
$$;

create or replace function public.hq_get_operator_venue_context()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.hq_operator_venue_context%rowtype;
  v_name text;
begin
  if uid is null then
    return jsonb_build_object('ok', false, 'active', false);
  end if;
  if not public.is_hq_admin() then
    return jsonb_build_object('ok', true, 'active', false, 'error', 'not_hq_admin');
  end if;

  select * into r
  from public.hq_operator_venue_context
  where user_id = uid;

  if found and r.expires_at <= now() then
    perform public.hq_operator_close_observed_session(uid, 'expiration');
    return jsonb_build_object('ok', true, 'active', false);
  end if;

  if not found
     or r.expires_at <= now()
     or r.purpose not in ('white_glove_configure', 'customer_configure') then
    return jsonb_build_object('ok', true, 'active', false);
  end if;

  select v.name into v_name from public.venues v where v.id = r.venue_id;
  return jsonb_build_object(
    'ok', true,
    'active', true,
    'venue_id', r.venue_id,
    'venue_name', v_name,
    'purpose', r.purpose,
    'expires_at', r.expires_at,
    'session_id', r.session_id
  );
end;
$$;

create or replace function public.hq_start_ordinary_customer_operator_context(
  p_venue_id uuid,
  p_ttl_seconds int default 7200
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  v_ttl int := greatest(60, least(coalesce(p_ttl_seconds, 7200), 28800));
  v_exp timestamptz := now() + make_interval(secs => v_ttl);
  v_session uuid := gen_random_uuid();
  v_started timestamptz := now();
  v_owner uuid;
  v_existing public.hq_operator_venue_context%rowtype;
begin
  if uid is null then
    return jsonb_build_object('ok', false, 'error', 'unauthenticated');
  end if;
  if not public.is_hq_admin() then
    return jsonb_build_object('ok', false, 'error', 'not_hq_admin');
  end if;
  if p_venue_id is null then
    return jsonb_build_object('ok', false, 'error', 'venue_required');
  end if;

  select v.owner_user_id into v_owner
  from public.venues v
  where v.id = p_venue_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'venue_not_found');
  end if;
  if v_owner is null then
    return jsonb_build_object('ok', false, 'error', 'owner_identity_missing');
  end if;
  if exists (
    select 1
    from public.venue_enrollments e
    where e.venue_id = p_venue_id
      and e.onboarding_type = 'white_glove'
  ) then
    return jsonb_build_object('ok', false, 'error', 'white_glove_venue_uses_existing_entry');
  end if;

  select * into v_existing
  from public.hq_operator_venue_context
  where user_id = uid
  for update;
  if found then
    perform public.hq_operator_close_observed_session(
      uid,
      case when v_existing.expires_at <= now() then 'expiration' else 'administrative_revocation' end
    );
  end if;

  insert into public.hq_operator_venue_context (
    user_id, venue_id, purpose, expires_at, created_at, session_id
  ) values (
    uid, p_venue_id, 'customer_configure', v_exp, v_started, v_session
  );

  insert into public.hq_operator_session_audit (
    session_id, event_kind, actor_user_id, venue_id, purpose, started_at
  ) values (
    v_session, 'start', uid, p_venue_id, 'customer_configure', v_started
  );

  return jsonb_build_object(
    'ok', true,
    'venue_id', p_venue_id,
    'expires_at', v_exp,
    'session_id', v_session,
    'purpose', 'customer_configure'
  );
end;
$$;

revoke all on function public.hq_start_ordinary_customer_operator_context(uuid, int) from public;
revoke all on function public.hq_start_ordinary_customer_operator_context(uuid, int) from anon;
grant execute on function public.hq_start_ordinary_customer_operator_context(uuid, int) to authenticated, service_role;

notify pgrst, 'reload schema';
