-- Per-venue outbound message block.
--
-- One row = one venue whose outbound email and texts are refused at the send
-- boundary, whatever its notification settings say. No row, or active = false,
-- means normal sending. Creating this table blocks nobody.
--
-- Block:   insert into public.venue_message_blocks (venue_id, reason, set_by) values (...);
-- Reverse: update public.venue_message_blocks
--            set active = false, released_at = now(), released_by = '...' where venue_id = ...;

create table if not exists public.venue_message_blocks (
  venue_id uuid primary key references public.venues(id) on delete cascade,
  active boolean not null default true,
  reason text not null,
  set_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  released_at timestamptz,
  released_by text
);

alter table public.venue_message_blocks enable row level security;
revoke all on table public.venue_message_blocks from public, anon, authenticated;
grant select, insert, update, delete on table public.venue_message_blocks to service_role;

comment on table public.venue_message_blocks is
  'Venues whose outbound email and texts are refused at the send boundary. Service role only.';

-- Returns the blocked venue id when a send must be refused, otherwise null.
--
-- 1. The sending venue is known by id: only that venue decides.
-- 2. The sending venue is known by name: the blocked venue is refused, and any
--    other venue may still write to a contact it shares with a blocked venue.
-- 3. The sending venue is unknown (for example platform email): refused when the
--    recipient belongs to a blocked venue.
create or replace function public.blocked_venue_for_message(
  p_recipients text[] default null,
  p_venue_id uuid default null,
  p_venue_name text default null
)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_blocked uuid;
  v_name text := nullif(lower(btrim(coalesce(p_venue_name, ''))), '');
  v_named_other boolean := false;
  v_to text[];
begin
  if not exists (select 1 from public.venue_message_blocks where active) then
    return null;
  end if;

  if p_venue_id is not null then
    select b.venue_id into v_blocked
    from public.venue_message_blocks b
    where b.active and b.venue_id = p_venue_id;
    return v_blocked;
  end if;

  if v_name is not null then
    select v.id into v_blocked
    from public.venue_message_blocks b
    join public.venues v on v.id = b.venue_id
    where b.active
      and v_name in (lower(btrim(coalesce(v.name, ''))), lower(btrim(coalesce(v.business_name, ''))))
    limit 1;

    select exists (
      select 1 from public.venues v
      where v_name in (lower(btrim(coalesce(v.name, ''))), lower(btrim(coalesce(v.business_name, ''))))
        and not exists (
          select 1 from public.venue_message_blocks b where b.active and b.venue_id = v.id
        )
    ) into v_named_other;

    -- If a blocked and an unblocked venue share a name, the recipient decides.
    if v_blocked is not null and not v_named_other then return v_blocked; end if;
    if v_blocked is null and v_named_other then return null; end if;
    v_blocked := null;
  end if;

  select array_agg(distinct lower(btrim(coalesce(substring(r from '<([^<>]+)>'), r))))
    into v_to
  from unnest(coalesce(p_recipients, array[]::text[])) r
  where btrim(coalesce(r, '')) <> '';

  if v_to is null then return null; end if;

  select b.venue_id into v_blocked
  from public.venue_message_blocks b
  where b.active and (
    exists (select 1 from public.venues t where t.id = b.venue_id and lower(btrim(t.email)) = any (v_to))
    or exists (
      select 1 from public.venues t join auth.users u on u.id = t.owner_user_id
      where t.id = b.venue_id and lower(btrim(u.email)) = any (v_to))
    or exists (
      select 1 from public.venue_staff t left join auth.users u on u.id = t.user_id
      where t.venue_id = b.venue_id
        and (lower(btrim(t.email)) = any (v_to) or lower(btrim(u.email)) = any (v_to)))
    or exists (
      select 1 from public.venue_enrollments t where t.venue_id = b.venue_id
        and (lower(btrim(t.owner_email)) = any (v_to) or lower(btrim(t.invited_owner_email)) = any (v_to)))
    or exists (
      select 1 from public.clients t where t.venue_id = b.venue_id
        and (lower(btrim(t.email)) = any (v_to) or lower(btrim(t.partner_email)) = any (v_to)))
    or exists (
      select 1 from public.leads t where t.venue_id = b.venue_id
        and (lower(btrim(t.email)) = any (v_to) or lower(btrim(t.partner_email)) = any (v_to)))
    or exists (select 1 from public.client_contacts t where t.venue_id = b.venue_id and lower(btrim(t.email)) = any (v_to))
    or exists (select 1 from public.client_invitations t where t.venue_id = b.venue_id and lower(btrim(t.email)) = any (v_to))
    or exists (select 1 from public.contract_signers t where t.venue_id = b.venue_id and lower(btrim(t.signer_email)) = any (v_to))
    or exists (select 1 from public.couple_portal_participants t where t.venue_id = b.venue_id and lower(btrim(t.email)) = any (v_to))
    or exists (select 1 from public.couple_guests t where t.venue_id = b.venue_id and lower(btrim(t.email)) = any (v_to))
    or exists (select 1 from public.couple_referrals t where t.venue_id = b.venue_id and lower(btrim(t.referral_email)) = any (v_to))
    or exists (select 1 from public.tour_appointments t where t.venue_id = b.venue_id and lower(btrim(t.contact_email)) = any (v_to))
    or exists (select 1 from public.tour_protection_requests t where t.venue_id = b.venue_id and lower(btrim(t.contact_email)) = any (v_to))
    or exists (select 1 from public.venue_customer_relationships t where t.venue_id = b.venue_id and lower(btrim(t.email)) = any (v_to))
  )
  limit 1;

  return v_blocked;
end;
$$;

revoke all on function public.blocked_venue_for_message(text[], uuid, text) from public;
revoke all on function public.blocked_venue_for_message(text[], uuid, text) from anon;
revoke all on function public.blocked_venue_for_message(text[], uuid, text) from authenticated;
grant execute on function public.blocked_venue_for_message(text[], uuid, text) to service_role;

comment on function public.blocked_venue_for_message(text[], uuid, text) is
  'Blocked venue id when an outbound email or text must be refused, else null. EXECUTE: service_role only.';
