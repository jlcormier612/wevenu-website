-- Direct Add Client+Event: all or nothing, and booking still respects the calendar.
-- Uses the coordinator/authenticated path: JWT claims for the venue owner
-- (same signals PostgREST sets). Does not SET ROLE service_role — that is a
-- different GRANT surface than the in-app Direct Add RPC, and we do not
-- widen production grants just to make a harness pass.
-- p_venue_id_override is still passed (as the app does) and is ignored unless
-- auth.role() is service_role; venue resolution is current_user_venue_id().

do $$
declare
  v_owner    uuid := gen_random_uuid();
  v_venue    uuid := gen_random_uuid();
  v_result   jsonb;
  v_client_n integer;
  v_event_n  integer;
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, confirmation_token, email_change,
    email_change_token_new, recovery_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_owner, 'authenticated', 'authenticated',
    'k7-direct-owner-' || v_owner::text || '@example.test',
    crypt('not-a-login', gen_salt('bf')),
    now(), '{"provider":"email","providers":["email"]}', '{}',
    now(), now(), '', '', '', ''
  );

  insert into public.venues (id, owner_user_id, name)
  values (v_venue, v_owner, 'K7 Direct Add Transactional Fixture');

  insert into public.venue_staff (
    venue_id, user_id, full_name, email, role, is_owner, access_title, title_basis, accepted_at, is_active
  ) values (
    v_venue, v_owner, 'Owner', 'k7-direct-owner-' || v_owner::text || '@example.test',
    'owner', true, 'administrator', 'administrator', now(), true
  );
  insert into public.venue_staff_active_context (user_id, active_venue_id) values (v_owner, v_venue);

  insert into public.venue_capacity_rules (venue_id, max_simultaneous_events)
  values (v_venue, 1);

  insert into public.events (venue_id, name, event_date, start_time, end_time, status)
  values (v_venue, 'Occupier', '2028-04-01', '10:00', '14:00', 'confirmed');

  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_owner::text, 'role', 'authenticated')::text,
    true
  );

  -- If the Event can't be saved, the Client must not be left behind.
  begin
    v_result := public.create_client_and_event_with_availability(
      jsonb_build_object(
        'firstName', 'Direct', 'lastName', 'Reject',
        'email', 'k7-direct-reject-' || v_owner::text || '@example.test'
      ),
      jsonb_build_object(
        'name', 'Conflict Event',
        'eventDate', '2028-04-01',
        'spaceId', gen_random_uuid()::text
      ),
      v_venue
    );
    raise exception 'Direct Add with an unknown space must be rejected, got %', v_result;
  exception
    when foreign_key_violation then null;
  end;

  select count(*) into v_client_n
  from public.clients
  where venue_id = v_venue
    and email = 'k7-direct-reject-' || v_owner::text || '@example.test';
  if v_client_n <> 0 then
    raise exception 'rejected Direct Add must not leave a Client, found %', v_client_n;
  end if;

  select count(*) into v_event_n
  from public.events
  where venue_id = v_venue and name = 'Conflict Event';
  if v_event_n <> 0 then
    raise exception 'rejected Direct Add must not leave an Event, found %', v_event_n;
  end if;

  -- An unbooked Event doesn't hold a date, so it can be added on a taken one.
  -- It still can't be booked there.
  v_result := public.create_client_and_event_with_availability(
    jsonb_build_object(
      'firstName', 'Direct', 'lastName', 'Planned',
      'email', 'k7-direct-planned-' || v_owner::text || '@example.test'
    ),
    jsonb_build_object(
      'name', 'Planned Event',
      'eventDate', '2028-04-01',
      'startTime', '11:00',
      'endTime', '13:00'
    ),
    v_venue
  );
  begin
    update public.events set status = 'confirmed', booked_at = now()
    where id = (v_result->>'event_id')::uuid;
    raise exception 'booking an overlapping Event must be rejected';
  exception
    when others then
      if sqlerrm not like '%already booked%' and sqlerrm not like '%Maximum simultaneous%' then
        raise;
      end if;
  end;

  v_result := public.create_client_and_event_with_availability(
    jsonb_build_object(
      'firstName', 'Direct', 'lastName', 'Ok',
      'email', 'k7-direct-ok-' || v_owner::text || '@example.test'
    ),
    jsonb_build_object(
      'name', 'Open Day Event',
      'eventDate', '2028-04-02',
      'startTime', '10:00',
      'endTime', '14:00'
    ),
    v_venue
  );
  if coalesce(v_result->>'ok', '') is distinct from 'true' then
    raise exception 'Direct Add on an open date must succeed, got %', v_result;
  end if;

  -- The caller rolls everything back, so nothing is cleaned up here.
end;
$$;
