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

-- Owner-equivalent checks for the authorized operator venue only.
-- Does not create venue_staff membership or change venues.owner_user_id.
create or replace function public.current_user_is_owner()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.hq_operator_active_venue_id() is not null then
    return true;
  end if;
  return exists (
    select 1
    from public.venue_staff s
    where s.user_id = auth.uid()
      and s.venue_id = public.current_user_venue_id()
      and s.is_owner = true
      and s.is_active = true
      and s.accepted_at is not null
  );
end;
$$;

grant execute on function public.current_user_is_owner() to authenticated, anon;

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
-- The operator does not receive a venue_staff membership.
drop policy if exists venue_staff_hq_operator_insert on public.venue_staff;
create policy venue_staff_hq_operator_insert
  on public.venue_staff
  for insert
  to authenticated
  with check (
    venue_id = public.hq_operator_active_venue_id()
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

  if new.user_id is not distinct from auth.uid() then
    raise exception 'hq_operator_membership_not_created'
      using errcode = 'P0001',
        message = 'White Glove configuration does not create a venue membership for the operator.';
  end if;

  if tg_op = 'UPDATE' and new.venue_id is distinct from old.venue_id then
    raise exception 'hq_operator_venue_scope_locked'
      using errcode = 'P0001',
        message = 'White Glove configuration cannot move team records to another venue.';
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

-- Owner export access for the authorized operator venue, without venue_staff membership.
create or replace function public.venue_export_allowed(p_venue_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.venue_staff%rowtype;
  basis text;
begin
  if p_venue_id is null or p_venue_id is distinct from public.current_user_venue_id() then
    return false;
  end if;

  if public.hq_operator_active_venue_id() is not null
     and public.hq_operator_active_venue_id() = p_venue_id then
    return true;
  end if;

  select * into s
  from public.venue_staff
  where user_id = auth.uid()
    and venue_id = p_venue_id
    and is_active = true
    and accepted_at is not null;
  if not found then
    return false;
  end if;

  if s.is_owner is true then
    return true;
  end if;

  basis := case
    when s.access_title = 'custom' then s.title_basis
    else s.access_title
  end;
  if basis = 'administrator' then
    return true;
  end if;

  return coalesce(
    (coalesce(s.capability_overrides, '{}'::jsonb)->'data.export') = 'true'::jsonb,
    false
  );
end;
$$;

create or replace function public.merge_leads_v1(
  p_venue_id uuid,
  p_primary_id uuid,
  p_secondary_id uuid,
  p_primary_updated_at timestamptz,
  p_secondary_updated_at timestamptz,
  p_field_patch jsonb,
  p_tour_cancel_ids uuid[],
  p_audit jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_primary public.leads%rowtype;
  v_secondary public.leads%rowtype;
  v_protection int;
  v_key text;
  v_val text;
  v_preserve_inquiry boolean;
  v_secondary_inquiry text;
  v_desc text;
  v_allowed text[] := array[
    'first_name','last_name','email','phone',
    'partner_first_name','partner_last_name','partner_email',
    'event_type','event_date','end_date','guest_count','estimated_budget',
    'inquiry_message','next_action_text','next_action_due','follow_up_date',
    'planned_event_space_id','assigned_staff_id','source',
    'preferred_communication_channels'
  ];
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  if p_primary_id is null or p_secondary_id is null or p_primary_id = p_secondary_id then
    return jsonb_build_object('ok', false, 'error', 'invalid_ids');
  end if;

  if not exists (
    select 1 from public.venue_staff vs
    where vs.venue_id = p_venue_id
      and vs.user_id = v_uid
      and vs.is_active = true
  ) and not exists (
    select 1 from public.venues v
    where v.id = p_venue_id and v.owner_user_id = v_uid
  ) and public.hq_operator_active_venue_id() is distinct from p_venue_id then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  select * into v_primary
  from public.leads
  where id = p_primary_id and venue_id = p_venue_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'primary_not_found');
  end if;

  select * into v_secondary
  from public.leads
  where id = p_secondary_id and venue_id = p_venue_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'secondary_not_found');
  end if;

  if v_secondary.merged_into_lead_id = p_primary_id then
    return jsonb_build_object('ok', true, 'alreadyMerged', true, 'primaryId', p_primary_id, 'secondaryId', p_secondary_id);
  end if;

  if v_secondary.merged_into_lead_id is not null then
    return jsonb_build_object('ok', false, 'error', 'secondary_already_merged', 'mergedInto', v_secondary.merged_into_lead_id);
  end if;

  if v_primary.merged_into_lead_id is not null then
    return jsonb_build_object('ok', false, 'error', 'primary_is_merged', 'mergedInto', v_primary.merged_into_lead_id);
  end if;

  if v_primary.updated_at is distinct from p_primary_updated_at
     or v_secondary.updated_at is distinct from p_secondary_updated_at then
    return jsonb_build_object('ok', false, 'error', 'stale');
  end if;

  select count(*)::int into v_protection
  from public.tour_protection_requests
  where venue_id = p_venue_id
    and lead_id in (p_primary_id, p_secondary_id);
  if v_protection > 0 then
    return jsonb_build_object('ok', false, 'error', 'tour_protection', 'count', v_protection);
  end if;

  if p_field_patch is not null and p_field_patch <> '{}'::jsonb then
    for v_key in select jsonb_object_keys(p_field_patch)
    loop
      if not (v_key = any (v_allowed)) then
        continue;
      end if;
      if v_key = 'preferred_communication_channels' then
        update public.leads
        set preferred_communication_channels = coalesce(
              (select array_agg(x) from jsonb_array_elements_text(p_field_patch -> v_key) as t(x)),
              preferred_communication_channels
            ),
            updated_at = now()
        where id = p_primary_id;
      elsif v_key in ('guest_count') then
        update public.leads
        set guest_count = nullif(p_field_patch ->> v_key, '')::integer,
            updated_at = now()
        where id = p_primary_id;
      elsif v_key in ('estimated_budget') then
        update public.leads
        set estimated_budget = nullif(p_field_patch ->> v_key, '')::numeric,
            updated_at = now()
        where id = p_primary_id;
      elsif v_key in ('event_date', 'end_date', 'next_action_due', 'follow_up_date') then
        execute format(
          'update public.leads set %I = $1::date, updated_at = now() where id = $2',
          v_key
        ) using nullif(p_field_patch ->> v_key, ''), p_primary_id;
      elsif v_key in ('planned_event_space_id', 'assigned_staff_id') then
        -- jsonb text → uuid (required; bare text bind fails on uuid columns)
        execute format(
          'update public.leads set %I = $1::uuid, updated_at = now() where id = $2',
          v_key
        ) using nullif(p_field_patch ->> v_key, ''), p_primary_id;
      else
        v_val := p_field_patch ->> v_key;
        execute format(
          'update public.leads set %I = $1, updated_at = now() where id = $2',
          v_key
        ) using nullif(v_val, ''), p_primary_id;
      end if;
    end loop;
  end if;

  if p_tour_cancel_ids is not null and cardinality(p_tour_cancel_ids) > 0 then
    update public.tour_appointments
    set status = 'cancelled',
        cancellation_reason = coalesce(cancellation_reason, 'Merged lead — venue cancelled duplicate tour'),
        updated_at = now()
    where venue_id = p_venue_id
      and id = any (p_tour_cancel_ids)
      and lead_id in (p_primary_id, p_secondary_id)
      and status in ('scheduled', 'confirmed');

    update public.task_reminders
    set status = 'cancelled'
    where status = 'pending'
      and tour_appointment_id = any (p_tour_cancel_ids);
  end if;

  update public.tour_appointments
  set lead_id = p_primary_id, updated_at = now()
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.lead_notes
  set lead_id = p_primary_id, updated_at = now()
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.lead_tasks
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.lead_activities
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.documents
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.date_holds
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.lead_event_space_preferences
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.clients
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  -- Surviving lead identity wins on linked client + relationship contact.
  -- Reparent alone left secondary client names/emails in place; Mark as Booked
  -- names the event from clients.* and the client workspace then looks like the
  -- discarded lead "switched back" after booking.
  select * into v_primary
  from public.leads
  where id = p_primary_id and venue_id = p_venue_id;

  update public.clients
  set first_name = v_primary.first_name,
      last_name = v_primary.last_name,
      email = v_primary.email,
      phone = v_primary.phone,
      partner_first_name = v_primary.partner_first_name,
      partner_last_name = v_primary.partner_last_name,
      partner_email = v_primary.partner_email,
      updated_at = now()
  where venue_id = p_venue_id
    and lead_id = p_primary_id;

  update public.venue_customer_relationships r
  set first_name = v_primary.first_name,
      last_name = v_primary.last_name,
      -- Keep prior email when the surviving address already belongs to another
      -- relationship row (unique on venue_id + lower(email)).
      email = case
        when nullif(trim(coalesce(v_primary.email, '')), '') is null then r.email
        when exists (
          select 1
          from public.venue_customer_relationships o
          where o.venue_id = r.venue_id
            and o.id is distinct from r.id
            and o.email is not null
            and lower(o.email) = lower(v_primary.email)
        ) then r.email
        else v_primary.email
      end,
      updated_at = now()
  where r.venue_id = p_venue_id
    and r.id in (
      select relationship_id
      from public.leads
      where id = p_primary_id
        and venue_id = p_venue_id
        and relationship_id is not null
      union
      select relationship_id
      from public.clients
      where venue_id = p_venue_id
        and lead_id = p_primary_id
        and relationship_id is not null
    );

  update public.commercial_selections
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.commercial_proposals
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.lifecycle_booking_events
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.message_threads
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.sms_consent_email_tokens
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.calendar_blocks
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.lead_intake_attempts
  set lead_id = p_primary_id
  where venue_id = p_venue_id and lead_id = p_secondary_id;

  update public.leads
  set merged_into_lead_id = p_primary_id,
      merged_at = now(),
      merged_by = v_uid,
      updated_at = now()
  where id = p_secondary_id and venue_id = p_venue_id;

  update public.lead_duplicate_reviews
  set status = 'merged',
      resolved_at = now()
  where venue_id = p_venue_id
    and status = 'needs_review'
    and (
      (lead_id = p_secondary_id and matched_lead_id = p_primary_id)
      or (lead_id = p_primary_id and matched_lead_id = p_secondary_id)
      or lead_id = p_secondary_id
      or matched_lead_id = p_secondary_id
    );

  -- Preserve secondary inquiry as its own history entry when the venue chose Keep both.
  v_preserve_inquiry := coalesce((p_audit->>'preserveSecondaryInquiry')::boolean, false);
  v_secondary_inquiry := nullif(trim(coalesce(v_secondary.inquiry_message, '')), '');
  if v_preserve_inquiry and v_secondary_inquiry is not null then
    v_desc := format(
      E'From merged lead %s (submitted %s%s).\n\n%s',
      p_secondary_id,
      to_char(v_secondary.created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI "UTC"'),
      case
        when nullif(trim(coalesce(v_secondary.source, '')), '') is not null
          then format(', source: %s', trim(v_secondary.source))
        else ''
      end,
      v_secondary_inquiry
    );
    if not exists (
      select 1
      from public.lead_activities la
      where la.venue_id = p_venue_id
        and la.lead_id = p_primary_id
        and la.type = 'additional_inquiry_message'
        and la.description like '%' || p_secondary_id::text || '%'
    ) then
      insert into public.lead_activities (venue_id, lead_id, type, title, description)
      values (
        p_venue_id,
        p_primary_id,
        'additional_inquiry_message',
        'Additional inquiry from merged lead',
        left(v_desc, 8000)
      );
    end if;
  end if;

  insert into public.lead_activities (venue_id, lead_id, type, title, description)
  values (
    p_venue_id,
    p_primary_id,
    'lead_merged',
    'Lead merged',
    format(
      'Merged duplicate lead %s into this lead. Audit: %s',
      p_secondary_id,
      left(coalesce(p_audit::text, '{}'), 1800)
    )
  );

  insert into public.lead_activities (venue_id, lead_id, type, title, description)
  values (
    p_venue_id,
    p_secondary_id,
    'lead_merged_away',
    'Merged into another lead',
    format('This lead was merged into %s.', p_primary_id)
  );

  return jsonb_build_object(
    'ok', true,
    'alreadyMerged', false,
    'primaryId', p_primary_id,
    'secondaryId', p_secondary_id
  );
end;
$$;


grant execute on function public.merge_leads_v1(
  uuid, uuid, uuid, timestamptz, timestamptz, jsonb, uuid[], jsonb
) to authenticated;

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
      -- Sticky once true: a stale in-flight progress-save (setup_completed:
      -- false) racing behind the real final submit must never un-complete
      -- an already-finished venue.
      setup_completed          = public.venues.setup_completed or v_completed,
      setup_completed_at       = case
                                    when (public.venues.setup_completed or v_completed) and public.venues.setup_completed_at is null then now()
                                    else public.venues.setup_completed_at
                                  end,
      updated_at               = now()
    where id = v_id;
  end if;

  -- Upsert owner staff record.
  -- HQ operator configuration must not create a membership for the operator.
  if public.hq_operator_active_venue_id() is not null then
    update public.venue_staff
    set full_name = coalesce(nullif(payload -> 'owner' ->> 'full_name', ''), full_name),
        email = coalesce(nullif(payload -> 'owner' ->> 'email', ''), email),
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

  -- Upsert business hours
  for hour in select * from jsonb_array_elements(payload -> 'business_hours')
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

  notify pgrst, 'reload schema';
  return v_id;
end;
$$;

grant execute on function public.complete_venue_setup(jsonb) to authenticated;
revoke all on function public.venue_export_allowed(uuid) from public, anon, authenticated;



