-- Live DB cases for accidental booking undo.
-- Wrapped by the Node test in a transaction that always rolls back.

do $$
declare
  v_owner uuid := gen_random_uuid();
  v_venue uuid := gen_random_uuid();
  v_rel uuid;
  v_lead uuid;
  v_client uuid;
  v_event uuid;
  v_result jsonb;
  v_stage text;
  v_pre_stage text;
  v_client_status text;
  v_event_status text;
  v_booked_at date;
  v_invoice uuid := gen_random_uuid();
  v_doc uuid := gen_random_uuid();
  v_hold uuid := gen_random_uuid();
  v_occupies boolean;
  v_event_date date := date '2028-09-15';
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, confirmation_token, email_change,
    email_change_token_new, recovery_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_owner, 'authenticated', 'authenticated',
    'undo-accidental-' || v_owner::text || '@example.test', crypt('not-a-login', gen_salt('bf')),
    now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
  );

  insert into public.venues (id, owner_user_id, name, timezone, space_operating_mode)
  values (v_venue, v_owner, 'Undo Accidental Venue', 'UTC', 'single');

  insert into public.venue_staff (
    venue_id, user_id, full_name, email, role, is_owner, access_title, title_basis, accepted_at, is_active, invite_token
  ) values (
    v_venue, v_owner, 'Owner', 'undo-accidental-' || v_owner::text || '@example.test',
    'owner', true, 'administrator', 'administrator', now(), true, null
  );

  insert into public.venue_customer_relationships (venue_id, email, first_name, last_name)
  values (v_venue, 'casey-undo@example.test', 'Casey', 'Undo')
  returning id into v_rel;

  insert into public.leads (
    venue_id, first_name, last_name, email, status, sales_stage, relationship_id, event_date
  ) values (
    v_venue, 'Casey', 'Undo', 'casey-undo@example.test', 'new', 'tour_scheduled', v_rel, v_event_date
  ) returning id into v_lead;

  insert into public.clients (
    venue_id, lead_id, first_name, last_name, email, status, event_date, relationship_id
  ) values (
    v_venue, v_lead, 'Casey', 'Undo', 'casey-undo@example.test', 'booking', v_event_date, v_rel
  ) returning id into v_client;

  insert into public.date_holds (
    id, venue_id, lead_id, title, hold_date, end_date, status
  ) values (
    v_hold, v_venue, v_lead, 'Casey hold', v_event_date, v_event_date, 'active'
  );

  insert into public.invoices (
    id, venue_id, client_id, invoice_number, status, subtotal, total, balance_due
  ) values (
    v_invoice, v_venue, v_client, 'UNDO-1', 'draft', 100, 100, 100
  );

  insert into public.documents (
    id, venue_id, client_id, name, file_name, storage_path, storage_url
  ) values (
    v_doc, v_venue, v_client, 'Casey proposal', 'casey.pdf', 'undo/casey.pdf', 'https://example.test/casey.pdf'
  );

  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', v_owner::text, 'role', 'authenticated')::text,
    true
  );

  v_result := public.book_relationship(
    v_venue,
    v_client,
    null,
    null,
    null,
    null,
    v_event_date,
    null, null, null, null, null, null,
    'pipeline',
    jsonb_build_object('eventDate', v_event_date::text)
  );
  if coalesce(v_result ->> 'ok', '') is distinct from 'true' then
    raise exception 'booking failed: %', v_result;
  end if;
  v_event := (v_result->>'event_id')::uuid;

  select sales_stage, pre_booking_sales_stage
    into v_stage, v_pre_stage
  from public.leads where id = v_lead;
  if v_stage is distinct from 'booked' then
    raise exception 'expected booked stage, got %', v_stage;
  end if;
  if v_pre_stage is distinct from 'tour_scheduled' then
    raise exception 'expected snapshot tour_scheduled, got %', v_pre_stage;
  end if;

  select status, booked_at into v_event_status, v_booked_at from public.events where id = v_event;
  if v_booked_at is null or v_event_status is distinct from 'confirmed' then
    raise exception 'booking did not occupy the date';
  end if;

  v_result := public.undo_accidental_booking(v_venue, v_lead, null, null);
  if coalesce(v_result ->> 'ok', '') is distinct from 'true' then
    raise exception 'undo failed: %', v_result;
  end if;

  select sales_stage into v_stage from public.leads where id = v_lead;
  if v_stage is distinct from 'tour_scheduled' then
    raise exception 'undo did not restore tour_scheduled, got %', v_stage;
  end if;

  select status into v_client_status from public.clients where id = v_client;
  if v_client_status is distinct from 'booking' then
    raise exception 'undo did not return client to booking, got %', v_client_status;
  end if;

  select status, booked_at into v_event_status, v_booked_at from public.events where id = v_event;
  if v_booked_at is not null or v_event_status is distinct from 'draft' then
    raise exception 'undo did not release occupancy';
  end if;
  select public.event_occupies_calendar(v_event_status, v_booked_at) into v_occupies;
  if v_occupies then
    raise exception 'undone event still occupies the calendar';
  end if;

  if not exists (
    select 1 from public.invoices where id = v_invoice and client_id = v_client and event_id is null
  ) then
    raise exception 'invoice was not kept on the preparing client';
  end if;
  if not exists (
    select 1 from public.documents where id = v_doc and client_id = v_client and event_id is null
  ) then
    raise exception 'document was not kept on the preparing client';
  end if;
  if not exists (
    select 1 from public.date_holds where id = v_hold and status = 'active'
  ) then
    raise exception 'converted hold was not restored';
  end if;

  v_result := public.book_relationship(
    v_venue,
    v_client,
    null, null, null, null,
    v_event_date,
    null, null, null, null, null, null,
    'pipeline',
    jsonb_build_object('eventDate', v_event_date::text)
  );
  if coalesce(v_result ->> 'ok', '') is distinct from 'true' then
    raise exception 'rebook failed: %', v_result;
  end if;
  v_event := (v_result->>'event_id')::uuid;
  v_result := public.cancel_booked_event_relationship(v_venue, v_event);
  if coalesce(v_result ->> 'ok', '') is distinct from 'true' then
    raise exception 'cancel failed: %', v_result;
  end if;
  select sales_stage into v_stage from public.leads where id = v_lead;
  if v_stage is distinct from 'cancelled' then
    raise exception 'cancel did not leave the lead cancelled, got %', v_stage;
  end if;
  select status into v_event_status from public.events where id = v_event;
  if v_event_status is distinct from 'cancelled' then
    raise exception 'cancel did not cancel the event';
  end if;

  raise notice 'undo_accidental_booking_ok';
end $$;
