-- Keep the enrolled customer's designated owner identity when another owner
-- accepts an invitation, and bind a recorded customer owner row at activation
-- instead of creating a second owner record for the same person.

create or replace function public.accept_team_invitation(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff public.venue_staff%rowtype;
  v_uid uuid := auth.uid();
  v_email text;
  v_invited_email text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'unauthenticated');
  end if;

  select * into v_staff
  from public.venue_staff
  where invite_token = p_token
    and accepted_at  is null
    and is_active    = true;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_or_expired_token');
  end if;

  v_invited_email := lower(trim(coalesce(v_staff.email, '')));
  if v_invited_email = '' then
    return jsonb_build_object('ok', false, 'error', 'email_mismatch');
  end if;

  select lower(trim(email)) into v_email
    from auth.users
   where id = v_uid;

  if v_email is null or v_email <> v_invited_email then
    return jsonb_build_object('ok', false, 'error', 'email_mismatch');
  end if;

  update public.venue_staff
  set user_id      = v_uid,
      accepted_at  = now(),
      invite_token = null,
      is_owner     = case when owner_invite_pending then true else is_owner end,
      owner_invite_pending = false,
      access_title = case
        when owner_invite_pending and (access_title is null or access_title = 'staff')
          then 'administrator'
        else coalesce(access_title, 'staff')
      end,
      title_basis = case
        when owner_invite_pending then coalesce(nullif(title_basis, ''), 'administrator')
        else coalesce(title_basis, access_title, 'staff')
      end
  where id = v_staff.id
    and invite_token = p_token
    and accepted_at is null
  returning * into v_staff;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_or_expired_token');
  end if;

  -- Additional owner acceptance must not replace an already designated owner.
  -- Intentional ownership transfer remains transfer_venue_ownership.
  if v_staff.is_owner and v_staff.user_id is not null then
    update public.venues
    set owner_user_id = v_staff.user_id
    where id = v_staff.venue_id
      and (
        owner_user_id is null
        or owner_user_id = v_staff.user_id
      )
      and not exists (
        select 1 from public.venue_staff s
        where s.venue_id = v_staff.venue_id
          and s.user_id = public.venues.owner_user_id
          and s.is_owner = true
          and s.is_active = true
          and s.accepted_at is not null
      );
  end if;

  insert into public.venue_staff_active_context (user_id, active_venue_id, updated_at)
  values (v_uid, v_staff.venue_id, now())
  on conflict (user_id) do update
    set active_venue_id = excluded.active_venue_id,
        updated_at = now();

  return jsonb_build_object(
    'ok',      true,
    'venueId', v_staff.venue_id,
    'role',    v_staff.role,
    'isOwner', v_staff.is_owner,
    'accessTitle', v_staff.access_title
  );

exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'already_a_member');
end;
$$;

revoke all on function public.accept_team_invitation(uuid) from public;
grant execute on function public.accept_team_invitation(uuid) to authenticated;

create or replace function public.provision_enrollment_venue(
  p_enrollment_id uuid,
  p_owner_user_id uuid,
  p_is_owner boolean default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_enrollment public.venue_enrollments%rowtype;
  v_venue_id uuid;
  v_staff_name text;
  v_billing_overrides jsonb;
  v_recorded_id uuid;
begin
  select * into v_enrollment
    from public.venue_enrollments
    where id = p_enrollment_id
    for update;

  if not found then
    raise exception 'enrollment_not_found' using errcode = 'P0001';
  end if;

  if coalesce(v_enrollment.purchase_hold, false) then
    raise exception 'purchase_held' using errcode = 'P0001';
  end if;

  if v_enrollment.venue_id is not null then
    v_venue_id := v_enrollment.venue_id;
  else
    insert into public.venues (owner_user_id, name, email, setup_completed)
    values (p_owner_user_id, v_enrollment.venue_name, v_enrollment.owner_email, false)
    returning id into v_venue_id;

    update public.venue_enrollments
      set venue_id = v_venue_id,
          status = case when status = 'pending' then 'provisioned' else status end
      where id = v_enrollment.id;
  end if;

  -- null p_is_owner = ownership not yet chosen (webhook). Venue only.
  -- explicit true/false = activation. Insert that membership if missing.
  if p_is_owner is null or p_owner_user_id is null then
    return v_venue_id;
  end if;

  if exists (
    select 1 from public.venue_staff
    where venue_id = v_venue_id
      and user_id = p_owner_user_id
  ) then
    return v_venue_id;
  end if;

  -- A recorded owner for the enrolled customer is the same person activation
  -- is about to attach. Bind that row so replay stays a single membership.
  if p_is_owner is true then
    select s.id into v_recorded_id
    from public.venue_staff s
    where s.venue_id = v_venue_id
      and s.user_id is null
      and s.is_active = true
      and s.is_owner = true
      and lower(trim(coalesce(s.email, ''))) = lower(trim(coalesce(v_enrollment.owner_email, '')))
    order by s.created_at asc nulls last, s.id
    limit 1;

    if v_recorded_id is not null then
      update public.venue_staff
      set user_id = p_owner_user_id,
          accepted_at = coalesce(accepted_at, now()),
          is_active = true,
          is_owner = true,
          owner_invite_pending = false,
          invite_token = null
      where id = v_recorded_id
        and user_id is null;
      return v_venue_id;
    end if;
  end if;

  v_staff_name := coalesce(
    nullif(trim(both from concat_ws(' ', v_enrollment.owner_first_name, v_enrollment.owner_last_name)), ''),
    nullif(v_enrollment.venue_name, ''),
    'Owner'
  );
  v_billing_overrides := case
    when p_is_owner then '{}'::jsonb
    else jsonb_build_object('account.billing', true)
  end;

  begin
    insert into public.venue_staff (
      venue_id, user_id, full_name, email, role, is_owner, accepted_at, is_active,
      access_title, title_basis, capability_overrides, owner_invite_pending
    )
    values (
      v_venue_id,
      p_owner_user_id,
      v_staff_name,
      v_enrollment.owner_email,
      public.legacy_role_for_access('administrator', p_is_owner),
      p_is_owner,
      now(),
      true,
      'administrator',
      'administrator',
      v_billing_overrides,
      false
    );
  exception when unique_violation then
    null;
  end;

  return v_venue_id;
end;
$$;

revoke all on function public.provision_enrollment_venue(uuid, uuid, boolean) from public;
grant execute on function public.provision_enrollment_venue(uuid, uuid, boolean) to service_role;

notify pgrst, 'reload schema';
