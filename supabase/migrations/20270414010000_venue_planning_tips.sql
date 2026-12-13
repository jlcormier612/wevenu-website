-- Planning tips: venue-authored advice for clients (Wave 1) and optional guests (Wave 2).
-- Empty / unpublished tips never appear on outbound surfaces.

create table public.venue_planning_tips (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  category text not null default 'General',
  title text not null,
  body text not null default '',
  published boolean not null default false,
  audience text not null default 'clients'
    check (audience in ('clients', 'guests', 'both')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint venue_planning_tips_title_nonempty check (length(trim(title)) > 0),
  constraint venue_planning_tips_category_nonempty check (length(trim(category)) > 0)
);

create index venue_planning_tips_venue_sort_idx
  on public.venue_planning_tips (venue_id, sort_order, created_at);

create index venue_planning_tips_venue_published_idx
  on public.venue_planning_tips (venue_id)
  where published = true;

comment on table public.venue_planning_tips is
  'Venue-authored planning tips. Portal/guest surfaces show only published rows matching audience.';

alter table public.venue_planning_tips enable row level security;

create policy venue_planning_tips_select on public.venue_planning_tips
  for select
  using (venue_id = public.current_user_venue_id());

create policy venue_planning_tips_insert on public.venue_planning_tips
  for insert
  with check (venue_id = public.current_user_venue_id());

create policy venue_planning_tips_update on public.venue_planning_tips
  for update
  using (venue_id = public.current_user_venue_id())
  with check (venue_id = public.current_user_venue_id());

create policy venue_planning_tips_delete on public.venue_planning_tips
  for delete
  using (venue_id = public.current_user_venue_id());

grant select, insert, update, delete on public.venue_planning_tips to authenticated;
grant select, insert, update, delete on public.venue_planning_tips to service_role;

-- Couple portal: published tips for clients (and both). Security definer + portal token.
create or replace function public.get_planning_tips_for_portal(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ids record;
begin
  select * into v_ids from public._resolve_portal_ids(p_token);
  if v_ids.venue_id is null then
    return null;
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'category', t.category,
        'title', t.title,
        'body', t.body,
        'sortOrder', t.sort_order
      )
      order by t.sort_order asc, t.created_at asc
    )
    from public.venue_planning_tips t
    where t.venue_id = v_ids.venue_id
      and t.published = true
      and t.audience in ('clients', 'both')
  ), '[]'::jsonb);
end;
$$;

comment on function public.get_planning_tips_for_portal(text) is
  'Portal token → published client-facing planning tips (audience clients|both). Empty array when none.';

grant execute on function public.get_planning_tips_for_portal(text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
