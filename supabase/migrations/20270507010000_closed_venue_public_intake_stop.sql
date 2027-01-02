-- Closed venues must not accept leftover public intake.
-- Staff login is already locked; these triggers stop lead and tour writes
-- even if a public RPC is called directly.

create or replace function public.venue_is_closed(p_venue_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select v.access_disabled = true or v.account_status = 'suspended'
      from public.venues v
      where v.id = p_venue_id
    ),
    false
  );
$$;

revoke all on function public.venue_is_closed(uuid) from public;
grant execute on function public.venue_is_closed(uuid) to anon, authenticated, service_role;

create or replace function public.refuse_closed_venue_public_intake()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.venue_is_closed(NEW.venue_id) then
    raise exception 'closed_venue_public_intake'
      using errcode = 'P0001';
  end if;
  return NEW;
end;
$$;

drop trigger if exists refuse_closed_venue_lead_insert on public.leads;
create trigger refuse_closed_venue_lead_insert
  before insert on public.leads
  for each row
  execute function public.refuse_closed_venue_public_intake();

drop trigger if exists refuse_closed_venue_tour_insert on public.tour_appointments;
create trigger refuse_closed_venue_tour_insert
  before insert on public.tour_appointments
  for each row
  execute function public.refuse_closed_venue_public_intake();

notify pgrst, 'reload schema';
