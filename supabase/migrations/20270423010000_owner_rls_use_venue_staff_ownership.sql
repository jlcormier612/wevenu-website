-- Replace legacy single-UUID `venues.owner_user_id = auth.uid()` RLS checks
-- with active `venue_staff` ownership/administrator helpers.
--
-- Why:
-- 1. `venues.owner_user_id` only holds one legacy user UUID. Any second active
--    owner (or a migrated owner when `owner_user_id` still pointed at the old
--    signup user) was silently blocked by RLS on UPDATE (PostgREST 204, 0 rows).
-- 2. Non-owner Administrators (`access_title = 'administrator'`) are granted
--    venue settings, client, and vendor capabilities in `lib/authorization/presets.ts`,
--    so they also need UPDATE access on `venues` and operational client/vendor
--    tables while keeping ownership-only actions (deleting the venue, editing
--    owner/administrator staff rows, changing `owner_user_id`) strictly Owner-only.
--
-- Notes:
-- - `venues_insert` stays `owner_user_id = (select auth.uid())` for initial
--   venue creation before a `venue_staff` row exists.
-- - HQ operator sessions remain routed strictly through their dedicated
--   `*_hq_operator_*` policies (`hq_operator_active_venue_id() is null` guard
--   on `venues` and `venue_staff`).
-- - Functions are wrapped in `(select ...)` for per-statement initPlan caching.

create or replace function public.current_user_is_owner_or_administrator()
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
      and (s.is_owner = true or s.access_title = 'administrator')
      and s.is_active = true
      and s.accepted_at is not null
  );
end;
$$;

-- Prevent non-owner administrators from altering `venues.owner_user_id`.
-- (Service-role callers have `auth.uid() is null`; HQ operator sessions are
-- already blocked by `hq_operator_protect_venue_identity`.)
create or replace function public.non_owner_protect_venue_owner_id()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and new.owner_user_id is distinct from old.owner_user_id
     and not public.current_user_is_owner()
  then
    raise exception 'Only a venue owner may change owner_user_id'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists non_owner_protect_venue_owner_id on public.venues;
create trigger non_owner_protect_venue_owner_id
  before update on public.venues
  for each row
  execute function public.non_owner_protect_venue_owner_id();

-- 1) venues (UPDATE = owner or administrator; DELETE = owner only)
drop policy if exists venues_update on public.venues;
create policy venues_update on public.venues
  for update
  using (
    id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner_or_administrator())
    and (select public.hq_operator_active_venue_id()) is null
  )
  with check (
    id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner_or_administrator())
    and (select public.hq_operator_active_venue_id()) is null
  );

drop policy if exists venues_delete on public.venues;
create policy venues_delete on public.venues
  for delete
  using (
    id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner())
    and (select public.hq_operator_active_venue_id()) is null
  );

-- 2) venue_staff (INSERT / UPDATE — owner branch stays strictly Owner-only)
drop policy if exists venue_staff_insert on public.venue_staff;
create policy venue_staff_insert on public.venue_staff
  for insert
  with check (
    (select public.hq_operator_active_venue_id()) is null
    and venue_id = (select public.current_user_venue_id())
    and (
      (select public.current_user_is_owner())
      or (
        (select public.current_user_role()) = 'manager'::text
        and role = any (array['staff'::text, 'coordinator'::text])
      )
    )
  );

drop policy if exists venue_staff_update on public.venue_staff;
create policy venue_staff_update on public.venue_staff
  for update
  using (
    (select public.hq_operator_active_venue_id()) is null
    and venue_id = (select public.current_user_venue_id())
    and (
      (select public.current_user_is_owner())
      or (
        (select public.current_user_role()) = 'manager'::text
        and is_owner = false
        and role = any (array['staff'::text, 'coordinator'::text])
      )
    )
  )
  with check (
    (select public.hq_operator_active_venue_id()) is null
    and venue_id = (select public.current_user_venue_id())
    and (
      (select public.current_user_is_owner())
      or (
        (select public.current_user_role()) = 'manager'::text
        and is_owner = false
        and role = any (array['staff'::text, 'coordinator'::text])
      )
    )
  );

-- 3) client_contacts
drop policy if exists "venue owner manages client contacts" on public.client_contacts;
create policy "venue owner manages client contacts" on public.client_contacts
  for all
  using (
    venue_id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner_or_administrator())
  )
  with check (
    venue_id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner_or_administrator())
  );

-- 4) client_portal_sessions
drop policy if exists "venue owner manages portal sessions" on public.client_portal_sessions;
create policy "venue owner manages portal sessions" on public.client_portal_sessions
  for all
  using (
    venue_id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner_or_administrator())
  )
  with check (
    venue_id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner_or_administrator())
  );

-- 5) event_vendor_assignments
drop policy if exists eva_all on public.event_vendor_assignments;
create policy eva_all on public.event_vendor_assignments
  for all
  using (
    venue_id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner_or_administrator())
  )
  with check (
    venue_id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner_or_administrator())
  );

-- 6) vendor_invitations
drop policy if exists venues_manage_invitations on public.vendor_invitations;
create policy venues_manage_invitations on public.vendor_invitations
  for all
  using (
    venue_id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner_or_administrator())
  )
  with check (
    venue_id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner_or_administrator())
  );

-- 7) vendor_reviews
drop policy if exists venues_manage_reviews on public.vendor_reviews;
create policy venues_manage_reviews on public.vendor_reviews
  for all
  using (
    venue_id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner_or_administrator())
  )
  with check (
    venue_id = (select public.current_user_venue_id())
    and (select public.current_user_is_owner_or_administrator())
  );

-- 8) vendor read policies (preserve vendor_users branch)
drop policy if exists venues_see_vendor_availability on public.vendor_availability;
create policy venues_see_vendor_availability on public.vendor_availability
  for select
  using (
    exists (
      select 1
      from public.venue_vendor_relationships vvr
      where vvr.vendor_id = vendor_availability.vendor_id
        and vvr.status <> 'inactive'::text
        and vvr.venue_id = (select public.current_user_venue_id())
        and (select public.current_user_is_owner_or_administrator())
    )
    or exists (
      select 1
      from public.vendor_users vu
      where vu.vendor_id = vendor_availability.vendor_id
        and vu.user_id = (select auth.uid())
        and vu.is_active = true
    )
  );

drop policy if exists venues_see_vendor_faqs on public.vendor_faqs;
create policy venues_see_vendor_faqs on public.vendor_faqs
  for select
  using (
    exists (
      select 1
      from public.venue_vendor_relationships vvr
      where vvr.vendor_id = vendor_faqs.vendor_id
        and vvr.status <> 'inactive'::text
        and vvr.venue_id = (select public.current_user_venue_id())
        and (select public.current_user_is_owner_or_administrator())
    )
    or exists (
      select 1
      from public.vendor_users vu
      where vu.vendor_id = vendor_faqs.vendor_id
        and vu.user_id = (select auth.uid())
        and vu.is_active = true
    )
  );

drop policy if exists venues_see_vendor_packages on public.vendor_packages;
create policy venues_see_vendor_packages on public.vendor_packages
  for select
  using (
    exists (
      select 1
      from public.venue_vendor_relationships vvr
      where vvr.vendor_id = vendor_packages.vendor_id
        and vvr.status <> 'inactive'::text
        and vvr.venue_id = (select public.current_user_venue_id())
        and (select public.current_user_is_owner_or_administrator())
    )
    or exists (
      select 1
      from public.vendor_users vu
      where vu.vendor_id = vendor_packages.vendor_id
        and vu.user_id = (select auth.uid())
        and vu.is_active = true
    )
  );
