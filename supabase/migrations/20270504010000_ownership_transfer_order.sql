-- Handing a venue to a new owner always failed.
--
-- transfer_venue_ownership removed the old owner first, then updated
-- venues.owner_user_id. Since 20270423010000 only an owner may change that
-- column, and by then the person asking no longer was one, so the whole
-- transfer was refused. Same steps, with the venue updated first.

CREATE OR REPLACE FUNCTION public.transfer_venue_ownership(p_from_staff_id uuid, p_to_staff_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- Keep venues.owner_user_id as account contact pointer when possible.
  -- This goes before the old owner is removed: only an owner may change it.
  if v_to.user_id is not null then
    update public.venues
    set owner_user_id = v_to.user_id
    where id = v_from.venue_id;
  end if;

  update public.venue_staff
  set is_owner = false
  where id = v_from.id;

  perform set_config('htc.allow_last_owner_change', '0', true);

  return jsonb_build_object('ok', true, 'venueId', v_from.venue_id);
end;
$function$;

notify pgrst, 'reload schema';
