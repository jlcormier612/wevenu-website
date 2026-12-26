-- Venue message block, checked inside the existing send-slot request.
--
-- Email already makes one request per send for pacing. This answers the block
-- question in that same request. If the block check itself fails, it is ignored
-- and the send continues, so unblocked venues are never held up by it.
-- acquire_resend_send_slot is unchanged.

-- Never wait on a locked table: give up quickly and let the send continue.
alter function public.blocked_venue_for_message(text[], uuid, text) set lock_timeout = '250ms';

create or replace function public.acquire_message_send_slot(
  p_priority text,
  p_max_total integer default 9,
  p_max_bulk integer default 6,
  p_window_ms integer default 1000,
  p_now_ms bigint default null,
  p_recipients text[] default null,
  p_venue_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_blocked uuid;
begin
  begin
    v_blocked := public.blocked_venue_for_message(p_recipients, null, p_venue_name);
  exception when others then
    raise warning 'venue message block check failed, sending normally: %', sqlerrm;
    v_blocked := null;
  end;

  if v_blocked is not null then
    return jsonb_build_object('granted', false, 'reason', 'venue_blocked', 'venue_id', v_blocked);
  end if;

  return public.acquire_resend_send_slot(p_priority, p_max_total, p_max_bulk, p_window_ms, p_now_ms);
end;
$$;

revoke all on function public.acquire_message_send_slot(text, integer, integer, integer, bigint, text[], text) from public;
revoke all on function public.acquire_message_send_slot(text, integer, integer, integer, bigint, text[], text) from anon;
revoke all on function public.acquire_message_send_slot(text, integer, integer, integer, bigint, text[], text) from authenticated;
grant execute on function public.acquire_message_send_slot(text, integer, integer, integer, bigint, text[], text) to service_role;

comment on function public.acquire_message_send_slot(text, integer, integer, integer, bigint, text[], text) is
  'Refuses a blocked venue''s email, otherwise claims a send slot via acquire_resend_send_slot. A failed block check never stops a send. EXECUTE: service_role only.';
