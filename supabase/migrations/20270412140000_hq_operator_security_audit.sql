-- HQ operator foundation corrections:
-- trusted enrollment functions keep service_role execution only,
-- identity denials raise a valid permission error,
-- operator sessions cannot transfer customer ownership,
-- and operator session history is append-only.

revoke all on function public.provision_enrollment_venue(uuid, uuid, boolean) from public;
revoke all on function public.provision_enrollment_venue(uuid, uuid, boolean) from anon;
revoke all on function public.provision_enrollment_venue(uuid, uuid, boolean) from authenticated;
grant execute on function public.provision_enrollment_venue(uuid, uuid, boolean) to service_role;

revoke all on function public.activate_venue_enrollment(text, uuid) from public;
revoke all on function public.activate_venue_enrollment(text, uuid) from anon;
revoke all on function public.activate_venue_enrollment(text, uuid) from authenticated;
grant execute on function public.activate_venue_enrollment(text, uuid) to service_role;

revoke all on function public.activate_venue_enrollment(text, uuid, boolean, text, text) from public;
revoke all on function public.activate_venue_enrollment(text, uuid, boolean, text, text) from anon;
revoke all on function public.activate_venue_enrollment(text, uuid, boolean, text, text) from authenticated;
grant execute on function public.activate_venue_enrollment(text, uuid, boolean, text, text) to service_role;

create or replace function public.hq_operator_protect_venue_identity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.hq_operator_active_venue_id() is not null
     and public.hq_operator_active_venue_id() = old.id
     and new.owner_user_id is distinct from old.owner_user_id then
    raise exception using
      errcode = '42501',
      message = 'hq_operator_owner_identity_locked';
  end if;
  return new;
end;
$$;

create or replace function public.hq_operator_protect_staff_identity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.hq_operator_active_venue_id() is null
     or public.hq_operator_active_venue_id() is distinct from coalesce(new.venue_id, old.venue_id) then
    return new;
  end if;

  if new.user_id is not distinct from auth.uid() then
    raise exception using
      errcode = '42501',
      message = 'hq_operator_membership_not_created';
  end if;

  if tg_op = 'UPDATE' and new.venue_id is distinct from old.venue_id then
    raise exception using
      errcode = '42501',
      message = 'hq_operator_venue_scope_locked';
  end if;

  if tg_op = 'UPDATE' and (
    new.user_id is distinct from old.user_id
    or new.email is distinct from old.email
    or new.is_owner is distinct from old.is_owner
    or new.owner_invite_pending is distinct from old.owner_invite_pending
  ) then
    raise exception using
      errcode = '42501',
      message = 'hq_operator_staff_identity_locked';
  end if;

  return new;
end;
$$;

create or replace function public.transfer_venue_ownership(
  p_from_staff_id uuid,
  p_to_staff_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_from public.venue_staff%rowtype;
  v_to public.venue_staff%rowtype;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  if public.hq_operator_active_venue_id() is not null then
    raise exception using
      errcode = '42501',
      message = 'hq_operator_ownership_transfer_forbidden';
  end if;

  select * into v_from from public.venue_staff where id = p_from_staff_id for update;
  select * into v_to from public.venue_staff where id = p_to_staff_id for update;

  if not found or v_from.venue_id is null then
    return jsonb_build_object('ok', false, 'error', 'from_not_found');
  end if;
  if v_to.id is null then
    return jsonb_build_object('ok', false, 'error', 'to_not_found');
  end if;
  if v_from.venue_id <> v_to.venue_id then
    return jsonb_build_object('ok', false, 'error', 'venue_mismatch');
  end if;
  if v_from.venue_id is distinct from public.current_user_venue_id() then
    return jsonb_build_object('ok', false, 'error', 'wrong_venue');
  end if;
  if not public.current_user_is_owner() then
    return jsonb_build_object('ok', false, 'error', 'not_owner');
  end if;
  if not v_from.is_owner or not v_from.is_active then
    return jsonb_build_object('ok', false, 'error', 'from_not_owner');
  end if;
  if not v_to.is_active or v_to.accepted_at is null then
    return jsonb_build_object('ok', false, 'error', 'to_not_active');
  end if;

  perform set_config('htc.allow_last_owner_change', '1', true);

  update public.venue_staff
  set is_owner = true,
      owner_invite_pending = false
  where id = v_to.id;

  update public.venue_staff
  set is_owner = false
  where id = v_from.id;

  -- Keep venues.owner_user_id as account contact pointer when possible
  if v_to.user_id is not null then
    update public.venues
    set owner_user_id = v_to.user_id
    where id = v_from.venue_id;
  end if;

  perform set_config('htc.allow_last_owner_change', '0', true);

  return jsonb_build_object('ok', true, 'venueId', v_from.venue_id);
end;
$$;

alter table public.hq_operator_venue_context
  add column if not exists session_id uuid;

update public.hq_operator_venue_context
set session_id = gen_random_uuid()
where session_id is null;

alter table public.hq_operator_venue_context
  alter column session_id set default gen_random_uuid();

alter table public.hq_operator_venue_context
  alter column session_id set not null;

create table if not exists public.hq_operator_session_audit (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  event_kind text not null check (event_kind in ('start', 'end')),
  actor_user_id uuid not null,
  venue_id uuid not null,
  purpose text not null,
  started_at timestamptz not null,
  ended_at timestamptz,
  end_reason text check (
    end_reason is null
    or end_reason in ('explicit_return', 'expiration', 'administrative_revocation')
  ),
  recorded_at timestamptz not null default now(),
  constraint hq_operator_session_audit_end_shape check (
    (event_kind = 'start' and ended_at is null and end_reason is null)
    or (event_kind = 'end' and ended_at is not null and end_reason is not null)
  )
);

create unique index if not exists hq_operator_session_audit_start_uidx
  on public.hq_operator_session_audit (session_id)
  where event_kind = 'start';

create unique index if not exists hq_operator_session_audit_end_uidx
  on public.hq_operator_session_audit (session_id)
  where event_kind = 'end';

create index if not exists hq_operator_session_audit_actor_idx
  on public.hq_operator_session_audit (actor_user_id, recorded_at desc);

alter table public.hq_operator_session_audit enable row level security;

revoke all on table public.hq_operator_session_audit from public;
revoke all on table public.hq_operator_session_audit from anon;
revoke all on table public.hq_operator_session_audit from authenticated;
grant select on table public.hq_operator_session_audit to authenticated;
revoke insert, update, delete, truncate on table public.hq_operator_session_audit from service_role;
revoke update, delete, truncate on table public.hq_operator_session_audit from postgres;

drop policy if exists hq_operator_session_audit_select_hq on public.hq_operator_session_audit;
create policy hq_operator_session_audit_select_hq
  on public.hq_operator_session_audit
  for select
  to authenticated
  using (public.is_hq_admin());

create or replace function public.hq_operator_session_audit_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception using
    errcode = '42501',
    message = 'hq_operator_session_audit_append_only';
end;
$$;

drop trigger if exists hq_operator_session_audit_no_update on public.hq_operator_session_audit;
create trigger hq_operator_session_audit_no_update
  before update or delete on public.hq_operator_session_audit
  for each row
  execute function public.hq_operator_session_audit_append_only();

create or replace function public.hq_operator_record_session_end(
  p_session_id uuid,
  p_actor_user_id uuid,
  p_venue_id uuid,
  p_purpose text,
  p_started_at timestamptz,
  p_ended_at timestamptz,
  p_end_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_session_id is null or p_actor_user_id is null or p_venue_id is null then
    return;
  end if;
  insert into public.hq_operator_session_audit (
    session_id, event_kind, actor_user_id, venue_id, purpose, started_at, ended_at, end_reason
  ) values (
    p_session_id,
    'end',
    p_actor_user_id,
    p_venue_id,
    coalesce(p_purpose, 'white_glove_configure'),
    p_started_at,
    p_ended_at,
    p_end_reason
  )
  on conflict (session_id) where event_kind = 'end' do nothing;
end;
$$;

revoke all on function public.hq_operator_record_session_end(uuid, uuid, uuid, text, timestamptz, timestamptz, text) from public;
revoke all on function public.hq_operator_record_session_end(uuid, uuid, uuid, text, timestamptz, timestamptz, text) from anon;
revoke all on function public.hq_operator_record_session_end(uuid, uuid, uuid, text, timestamptz, timestamptz, text) from authenticated;

create or replace function public.hq_operator_close_observed_session(
  p_user_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.hq_operator_venue_context%rowtype;
  v_reason text := p_reason;
  v_ended timestamptz := now();
begin
  select * into r
  from public.hq_operator_venue_context
  where user_id = p_user_id
  for update;
  if not found then
    return;
  end if;

  if r.expires_at <= now() then
    v_reason := 'expiration';
    v_ended := r.expires_at;
  elsif v_reason not in ('explicit_return', 'expiration', 'administrative_revocation') then
    v_reason := 'administrative_revocation';
  end if;

  perform public.hq_operator_record_session_end(
    r.session_id,
    r.user_id,
    r.venue_id,
    r.purpose,
    r.created_at,
    v_ended,
    v_reason
  );
  delete from public.hq_operator_venue_context where user_id = p_user_id;
end;
$$;

revoke all on function public.hq_operator_close_observed_session(uuid, text) from public;
revoke all on function public.hq_operator_close_observed_session(uuid, text) from anon;
revoke all on function public.hq_operator_close_observed_session(uuid, text) from authenticated;

create or replace function public.hq_start_operator_venue_context(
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
  if not exists (select 1 from public.venues v where v.id = p_venue_id) then
    return jsonb_build_object('ok', false, 'error', 'venue_not_found');
  end if;
  if not exists (
    select 1
    from public.venue_enrollments e
    where e.venue_id = p_venue_id
      and e.onboarding_type = 'white_glove'
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_white_glove_venue');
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
    uid, p_venue_id, 'white_glove_configure', v_exp, v_started, v_session
  );

  insert into public.hq_operator_session_audit (
    session_id, event_kind, actor_user_id, venue_id, purpose, started_at
  ) values (
    v_session, 'start', uid, p_venue_id, 'white_glove_configure', v_started
  );

  return jsonb_build_object(
    'ok', true,
    'venue_id', p_venue_id,
    'expires_at', v_exp,
    'session_id', v_session
  );
end;
$$;

create or replace function public.hq_end_operator_venue_context()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    return jsonb_build_object('ok', false, 'error', 'unauthenticated');
  end if;
  perform public.hq_operator_close_observed_session(uid, 'explicit_return');
  return jsonb_build_object('ok', true);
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
     or r.purpose is distinct from 'white_glove_configure' then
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

-- Operator configuration may update owner display name and title.
-- Staff email remains an identity field and is not rewritten during an operator session.
create or replace function public.complete_venue_setup(payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid  uuid := auth.uid();
  v_id uuid;
  hour jsonb;
  v_completed boolean := coalesce((payload ->> 'setup_completed')::boolean, true);
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  v_id := public.current_user_venue_id();

  if v_id is null and (
    exists (
      select 1 from public.venue_staff
      where user_id = uid and is_active = true and accepted_at is not null
    )
    or exists (
      select 1 from public.venues where owner_user_id = uid
    )
  ) then
    raise exception 'active_venue_required'
      using errcode = 'P0001';
  end if;

  if v_id is null then
    v_id := gen_random_uuid();
    insert into public.venues (
      id, owner_user_id, name, business_name, email, phone, website,
      address_line1, address_line2, city, state_region, postal_code, country,
      venue_type, capacity, timezone,
      logo_url, primary_color, secondary_color, accent_color, neutral_color,
      currency, week_starts_on,
      stripe_onboarding_status,
      onboarding_persona, setup_last_step,
      setup_completed, setup_completed_at
    ) values (
      v_id,
      uid,
      payload ->> 'name',
      nullif(payload ->> 'business_name', ''),
      nullif(payload ->> 'email', ''),
      nullif(payload ->> 'phone', ''),
      nullif(payload ->> 'website', ''),
      nullif(payload ->> 'address_line1', ''),
      nullif(payload ->> 'address_line2', ''),
      nullif(payload ->> 'city', ''),
      nullif(payload ->> 'state_region', ''),
      nullif(payload ->> 'postal_code', ''),
      nullif(payload ->> 'country', ''),
      nullif(payload ->> 'venue_type', ''),
      nullif(payload ->> 'capacity', '')::integer,
      coalesce(nullif(payload ->> 'timezone', ''), 'America/New_York'),
      nullif(payload ->> 'logo_url', ''),
      coalesce(nullif(payload ->> 'primary_color', ''), '#5D6F5D'),
      coalesce(nullif(payload ->> 'secondary_color', ''), '#4F5F4F'),
      coalesce(nullif(payload ->> 'accent_color', ''), '#B8AEA1'),
      coalesce(nullif(payload ->> 'neutral_color', ''), '#F7F5F1'),
      coalesce(nullif(payload ->> 'currency', ''), 'USD'),
      coalesce((payload ->> 'week_starts_on')::smallint, 0),
      coalesce(
        nullif(payload ->> 'stripe_onboarding_status', '')::text,
        'not_started'
      ),
      nullif(payload ->> 'onboarding_persona', ''),
      nullif(payload ->> 'setup_last_step', ''),
      v_completed,
      case when v_completed then now() else null end
    );
  else
    update public.venues set
      name                     = payload ->> 'name',
      business_name            = nullif(payload ->> 'business_name', ''),
      email                    = nullif(payload ->> 'email', ''),
      phone                    = nullif(payload ->> 'phone', ''),
      website                  = nullif(payload ->> 'website', ''),
      address_line1            = nullif(payload ->> 'address_line1', ''),
      address_line2            = nullif(payload ->> 'address_line2', ''),
      city                     = nullif(payload ->> 'city', ''),
      state_region             = nullif(payload ->> 'state_region', ''),
      postal_code              = nullif(payload ->> 'postal_code', ''),
      country                  = nullif(payload ->> 'country', ''),
      venue_type               = nullif(payload ->> 'venue_type', ''),
      capacity                 = nullif(payload ->> 'capacity', '')::integer,
      timezone                 = coalesce(nullif(payload ->> 'timezone', ''), 'America/New_York'),
      logo_url                 = nullif(payload ->> 'logo_url', ''),
      primary_color            = coalesce(nullif(payload ->> 'primary_color', ''), '#5D6F5D'),
      secondary_color          = coalesce(nullif(payload ->> 'secondary_color', ''), '#4F5F4F'),
      accent_color             = coalesce(nullif(payload ->> 'accent_color', ''), '#B8AEA1'),
      neutral_color            = coalesce(nullif(payload ->> 'neutral_color', ''), '#F7F5F1'),
      currency                 = coalesce(nullif(payload ->> 'currency', ''), 'USD'),
      week_starts_on           = coalesce((payload ->> 'week_starts_on')::smallint, 0),
      stripe_onboarding_status = coalesce(
                                    nullif(payload ->> 'stripe_onboarding_status', '')::text,
                                    'not_started'
                                  ),
      onboarding_persona       = coalesce(nullif(payload ->> 'onboarding_persona', ''), public.venues.onboarding_persona),
      setup_last_step          = coalesce(nullif(payload ->> 'setup_last_step', ''), public.venues.setup_last_step),
      setup_completed          = public.venues.setup_completed or v_completed,
      setup_completed_at       = case
                                    when (public.venues.setup_completed or v_completed) and public.venues.setup_completed_at is null then now()
                                    else public.venues.setup_completed_at
                                  end,
      updated_at               = now()
    where id = v_id;
  end if;

  if public.hq_operator_active_venue_id() is not null then
    update public.venue_staff
    set full_name = coalesce(nullif(payload -> 'owner' ->> 'full_name', ''), full_name),
        title = coalesce(nullif(payload -> 'owner' ->> 'title', ''), title)
    where venue_id = v_id
      and is_owner = true
      and user_id is distinct from uid;
  else
    update public.venue_staff
    set full_name = coalesce(nullif(payload -> 'owner' ->> 'full_name', ''), full_name),
        email = coalesce(nullif(payload -> 'owner' ->> 'email', ''), email),
        title = coalesce(nullif(payload -> 'owner' ->> 'title', ''), title)
    where venue_id = v_id
      and user_id = uid;

    if not found then
      insert into public.venue_staff (venue_id, user_id, full_name, email, title, role, is_owner)
      values (
        v_id, uid,
        coalesce(nullif(payload -> 'owner' ->> 'full_name', ''), 'Owner'),
        nullif(payload -> 'owner' ->> 'email', ''),
        nullif(payload -> 'owner' ->> 'title', ''),
        'owner', true
      );
    end if;
  end if;

  for hour in select * from jsonb_array_elements(coalesce(payload -> 'business_hours', '[]'::jsonb))
  loop
    insert into public.venue_business_hours (venue_id, day_of_week, is_open, open_time, close_time)
    values (
      v_id,
      (hour ->> 'day_of_week')::smallint,
      (hour ->> 'is_open')::boolean,
      nullif(hour ->> 'open_time', '')::time,
      nullif(hour ->> 'close_time', '')::time
    )
    on conflict (venue_id, day_of_week) do update set
      is_open    = excluded.is_open,
      open_time  = excluded.open_time,
      close_time = excluded.close_time;
  end loop;

  return v_id;
end;
$$;

grant execute on function public.complete_venue_setup(jsonb) to authenticated;

notify pgrst, 'reload schema';
