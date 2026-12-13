-- Guest-facing planning tips for wedding-site "From the venue" + concierge grounding.
-- Companion to 20270414010000_venue_planning_tips (portal clients RPC).

create or replace function public.get_planning_tips_for_guest(p_rsvp_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_guest public.couple_guests%rowtype;
begin
  select * into v_guest
  from public.couple_guests
  where rsvp_token = p_rsvp_token;

  if v_guest.id is null or v_guest.venue_id is null then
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
    where t.venue_id = v_guest.venue_id
      and t.published = true
      and t.audience in ('guests', 'both')
  ), '[]'::jsonb);
end;
$$;

comment on function public.get_planning_tips_for_guest(text) is
  'RSVP token → published guest-facing planning tips (audience guests|both). Empty array when none.';

grant execute on function public.get_planning_tips_for_guest(text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
