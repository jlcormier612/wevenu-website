-- Rolled back. Run after the migration:
--   psql "$DB" -v ON_ERROR_STOP=1 -f supabase/tests/venue_message_blocks.sql
begin;
do $$
declare
  a uuid; b uuid; f text := 'public.blocked_venue_for_message(text[],uuid,text)';
begin
  select id into a from public.venues where owner_user_id is not null order by id limit 1;
  select id into b from public.venues where id <> a order by id limit 1;
  update public.venues set name = 'Block Test A', business_name = 'Block Test A LLC', email = 'staff-a@block.test' where id = a;
  update public.venues set name = 'Block Test B', business_name = null, email = 'staff-b@block.test' where id = b;
  insert into public.leads (venue_id, first_name, last_name, email, partner_email) values
    (a, 'L', 'A', 'Lead-A@block.test', 'partner-a@block.test'),
    (a, 'S', 'A', 'shared@block.test', null),
    (b, 'S', 'B', 'shared@block.test', null),
    (b, 'L', 'B', 'lead-b@block.test', null);

  -- Nobody is blocked by the migration itself.
  assert public.blocked_venue_for_message(array['lead-a@block.test'], a, 'Block Test A') is null, 'default allows';

  insert into public.venue_message_blocks (venue_id, reason, set_by) values (a, 'test', 'test');
  assert public.blocked_venue_for_message(null, a, null) = a, 'venue id';
  assert public.blocked_venue_for_message(array['anyone@block.test'], null, ' block test a ') = a, 'venue name';
  assert public.blocked_venue_for_message(array['anyone@block.test'], null, 'Block Test A LLC') = a, 'business name';
  assert public.blocked_venue_for_message(array['lead-a@block.test']) = a, 'lead';
  assert public.blocked_venue_for_message(array['Partner <PARTNER-A@block.test>']) = a, 'partner, display form';
  assert public.blocked_venue_for_message(array['staff-a@block.test']) = a, 'venue email';
  assert public.blocked_venue_for_message(array[(select u.email::text from public.venues v join auth.users u on u.id = v.owner_user_id where v.id = a)]) = a, 'owner login';

  -- Every other venue is untouched, including a contact it shares.
  assert public.blocked_venue_for_message(array['lead-b@block.test'], b, null) is null, 'other id';
  assert public.blocked_venue_for_message(array['shared@block.test'], null, 'Block Test B') is null, 'shared contact, other venue';
  assert public.blocked_venue_for_message(array['shared@block.test'], null, 'Block Test A') = a, 'shared contact, blocked venue';
  assert public.blocked_venue_for_message(array['lead-b@block.test']) is null, 'other contact';
  assert public.blocked_venue_for_message(array['stranger@block.test']) is null, 'stranger';

  -- An unblocked venue with the same name keeps sending to its own contacts.
  update public.venues set name = 'Block Test A' where id = b;
  assert public.blocked_venue_for_message(array['lead-b@block.test'], null, 'Block Test A') is null, 'same name, other contact';
  assert public.blocked_venue_for_message(array['lead-a@block.test'], null, 'Block Test A') = a, 'same name, blocked contact';

  -- Same answers through the send-slot request.
  assert public.acquire_message_send_slot('critical', 1000, 1000, p_recipients => array['x@block.test'], p_venue_name => 'Block Test A LLC')->>'reason' = 'venue_blocked', 'slot: blocked';
  assert (public.acquire_message_send_slot('critical', 1000, 1000, p_recipients => array['lead-b@block.test'])->>'granted')::boolean, 'slot: other venue';

  -- Reversible.
  update public.venue_message_blocks set active = false, released_at = now(), released_by = 'test' where venue_id = a;
  assert public.blocked_venue_for_message(array['lead-a@block.test'], a, 'Block Test A') is null, 'released';

  -- A broken block check never stops a send.
  update public.venue_message_blocks set active = true where venue_id = a;
  alter table public.venue_message_blocks rename to venue_message_blocks_broken;
  assert (public.acquire_message_send_slot('critical', 1000, 1000, p_recipients => array['lead-b@block.test'])->>'granted')::boolean, 'slot: broken check still sends';
  alter table public.venue_message_blocks_broken rename to venue_message_blocks;

  assert not has_function_privilege('anon', f, 'execute') and not has_function_privilege('authenticated', f, 'execute'), 'rpc grants';
  assert has_function_privilege('service_role', f, 'execute'), 'service grant';
  assert not has_function_privilege('authenticated', 'public.acquire_message_send_slot(text,integer,integer,integer,bigint,text[],text)', 'execute')
    and has_function_privilege('service_role', 'public.acquire_message_send_slot(text,integer,integer,integer,bigint,text[],text)', 'execute'), 'slot grants';
  assert not has_table_privilege('authenticated', 'public.venue_message_blocks', 'select'), 'table grants';
end $$;
rollback;
