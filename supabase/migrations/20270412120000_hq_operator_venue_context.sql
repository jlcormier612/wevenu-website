-- HQ White Glove operator configuration context.
-- Venue-specific, HQ-authorized, and independent of venue_staff membership.
-- Does not reuse CRM support assist mode.

create table if not exists public.hq_operator_venue_context (
  user_id uuid primary key references auth.users (id) on delete cascade,
  venue_id uuid not null references public.venues (id) on delete cascade,
  purpose text not null default 'white_glove_configure'
    check (purpose = 'white_glove_configure'),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists hq_operator_venue_context_expires_idx
  on public.hq_operator_venue_context (expires_at);

alter table public.hq_operator_venue_context enable row level security;

drop policy if exists hq_operator_venue_context_select_own on public.hq_operator_venue_context;
create policy hq_operator_venue_context_select_own
  on public.hq_operator_venue_context for select to authenticated
  using (user_id = auth.uid() and expires_at > now());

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
    and c.purpose = 'white_glove_configure'
  limit 1;
  return v_venue;
end;
$$;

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

  insert into public.hq_operator_venue_context (
    user_id, venue_id, purpose, expires_at, created_at
  ) values (
    uid, p_venue_id, 'white_glove_configure', v_exp, now()
  )
  on conflict (user_id) do update set
    venue_id = excluded.venue_id,
    purpose = excluded.purpose,
    expires_at = excluded.expires_at,
    created_at = now();

  return jsonb_build_object(
    'ok', true,
    'venue_id', p_venue_id,
    'expires_at', v_exp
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
  delete from public.hq_operator_venue_context where user_id = uid;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.hq_get_operator_venue_context()
returns jsonb
language plpgsql
stable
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
  where user_id = uid
    and expires_at > now()
    and purpose = 'white_glove_configure';
  if not found then
    return jsonb_build_object('ok', true, 'active', false);
  end if;
  select v.name into v_name from public.venues v where v.id = r.venue_id;
  return jsonb_build_object(
    'ok', true,
    'active', true,
    'venue_id', r.venue_id,
    'venue_name', v_name,
    'purpose', r.purpose,
    'expires_at', r.expires_at
  );
end;
$$;

grant execute on function public.hq_operator_active_venue_id() to authenticated, anon;
grant execute on function public.hq_start_operator_venue_context(uuid, int) to authenticated, service_role;
grant execute on function public.hq_end_operator_venue_context() to authenticated, service_role;
grant execute on function public.hq_get_operator_venue_context() to authenticated, service_role;

-- Prefer the verified HQ operator venue over support context and membership.
create or replace function public.current_user_venue_id()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  v_venue uuid;
  v_operator uuid;
  v_support uuid;
begin
  if uid is null then
    return null;
  end if;

  v_operator := public.hq_operator_active_venue_id();
  if v_operator is not null then
    return v_operator;
  end if;

  v_support := public.htc_active_support_venue_id();
  if v_support is not null then
    return v_support;
  end if;

  select c.active_venue_id into v_venue
  from public.venue_staff_active_context c
  where c.user_id = uid;

  if v_venue is null then
    return null;
  end if;

  if exists (
    select 1
    from public.venue_staff s
    where s.user_id = uid
      and s.venue_id = v_venue
      and s.is_active = true
      and s.accepted_at is not null
  ) then
    return v_venue;
  end if;

  return null;
end;
$$;

grant execute on function public.current_user_venue_id() to authenticated;

-- HQ operator configuration uses owner-equivalent role gates for the target venue.
-- This does not create venue ownership or venue_staff membership.
create or replace function public.current_user_role()
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mode text;
  v_role text;
begin
  if public.hq_operator_active_venue_id() is not null then
    return 'owner';
  end if;

  v_mode := public.htc_support_mode();
  if v_mode = 'read' then
    return 'viewer';
  end if;
  if v_mode = 'assist' then
    return 'owner';
  end if;

  select s.role into v_role
  from public.venue_staff s
  where s.user_id = auth.uid()
    and s.venue_id = public.current_user_venue_id()
    and s.accepted_at is not null
    and s.is_active = true;
  return v_role;
end;
$$;

grant execute on function public.current_user_role() to authenticated, anon;

create or replace function public.current_user_access_title()
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_title text;
begin
  if public.hq_operator_active_venue_id() is not null then
    return 'administrator';
  end if;
  select s.access_title into v_title
  from public.venue_staff s
  where s.user_id = auth.uid()
    and s.venue_id = public.current_user_venue_id()
    and s.accepted_at is not null
    and s.is_active = true
  limit 1;
  return v_title;
end;
$$;

grant execute on function public.current_user_access_title() to authenticated, anon;

-- Narrow venues UPDATE: only the currently authorized operator venue.
drop policy if exists venues_hq_operator_update on public.venues;
create policy venues_hq_operator_update
  on public.venues
  for update
  to authenticated
  using (id = public.hq_operator_active_venue_id())
  with check (id = public.hq_operator_active_venue_id());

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
    raise exception 'hq_operator_owner_identity_locked'
      using errcode = 'P0001',
        message = 'White Glove configuration cannot change the venue owner identity.';
  end if;
  return new;
end;
$$;

drop trigger if exists hq_operator_protect_venue_identity on public.venues;
create trigger hq_operator_protect_venue_identity
  before update on public.venues
  for each row
  execute function public.hq_operator_protect_venue_identity();

-- Owner-equivalent team configuration on the authorized venue only.
-- Ownership rows stay protected by the trigger below.
drop policy if exists venue_staff_hq_operator_insert on public.venue_staff;
create policy venue_staff_hq_operator_insert
  on public.venue_staff
  for insert
  to authenticated
  with check (
    venue_id = public.hq_operator_active_venue_id()
    and coalesce(is_owner, false) = false
    and user_id is distinct from auth.uid()
  );

drop policy if exists venue_staff_hq_operator_update on public.venue_staff;
create policy venue_staff_hq_operator_update
  on public.venue_staff
  for update
  to authenticated
  using (venue_id = public.hq_operator_active_venue_id())
  with check (venue_id = public.hq_operator_active_venue_id());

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

  if tg_op = 'INSERT' then
    if coalesce(new.is_owner, false) or new.user_id is not distinct from auth.uid() then
      raise exception 'hq_operator_owner_identity_locked'
        using errcode = 'P0001',
          message = 'White Glove configuration cannot change the venue owner identity.';
    end if;
    return new;
  end if;

  if new.user_id is distinct from old.user_id
     or new.is_owner is distinct from old.is_owner
     or new.venue_id is distinct from old.venue_id then
    raise exception 'hq_operator_owner_identity_locked'
      using errcode = 'P0001',
        message = 'White Glove configuration cannot change the venue owner identity.';
  end if;

  if old.is_owner and new.email is distinct from old.email then
    raise exception 'hq_operator_owner_identity_locked'
      using errcode = 'P0001',
        message = 'White Glove configuration cannot change the venue owner identity.';
  end if;

  return new;
end;
$$;

drop trigger if exists hq_operator_protect_staff_identity on public.venue_staff;
create trigger hq_operator_protect_staff_identity
  before insert or update on public.venue_staff
  for each row
  execute function public.hq_operator_protect_staff_identity();

-- Remaining owner_user_id write policies stay owner-scoped for customers.
-- Add venue-scoped operator access only where those policies still exist.
do $$
declare
  t record;
begin
  for t in
    select distinct c.table_name
    from information_schema.columns c
    join pg_policies p
      on p.schemaname = 'public'
     and p.tablename = c.table_name
    where c.table_schema = 'public'
      and c.column_name = 'venue_id'
      and c.table_name <> 'venue_staff'
      and (
        coalesce(p.qual, '') ilike '%owner_user_id%'
        or coalesce(p.with_check, '') ilike '%owner_user_id%'
      )
  loop
    execute format('drop policy if exists hq_operator_config_all on public.%I', t.table_name);
    execute format(
      'create policy hq_operator_config_all on public.%I for all to authenticated using (venue_id = public.hq_operator_active_venue_id()) with check (venue_id = public.hq_operator_active_venue_id())',
      t.table_name
    );
  end loop;
end $$;

notify pgrst, 'reload schema';
