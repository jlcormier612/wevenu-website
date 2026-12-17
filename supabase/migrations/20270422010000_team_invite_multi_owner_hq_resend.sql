-- Team invite: allow multiple pending Owner invites, and let HQ/WG operators
-- send invite lifecycle updates without changing ownership identity fields.

-- 1) Multiple concurrent Owner invitations per venue
drop index if exists public.venue_staff_one_pending_owner_invite;

-- 2) HQ operator staff identity lock: still block user_id / email / is_owner /
--    venue_id changes. Allow invite lifecycle fields (owner_invite_pending,
--    invite_token, invited_at, invited_by) so white-glove can send Owner invites.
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
  ) then
    raise exception using
      errcode = '42501',
      message = 'hq_operator_staff_identity_locked';
  end if;

  return new;
end;
$$;

comment on function public.hq_operator_protect_staff_identity() is
  'HQ operator sessions cannot bind themselves, move venues, or change staff user_id/email/is_owner. Invite lifecycle updates are allowed for white-glove Owner/team invites.';
