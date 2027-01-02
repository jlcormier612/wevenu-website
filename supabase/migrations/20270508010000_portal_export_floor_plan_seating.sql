-- Couple Export my data still read the retired seating tables.
-- Seating now lives on floor plans, so export uses that current model.

create or replace function public.get_portal_export(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.client_portal_sessions%rowtype;
begin
  select * into v_session
  from public.client_portal_sessions
  where access_token = p_token
    and (expires_at is null or expires_at > now());
  if not found then
    return jsonb_build_object('error', 'invalid_token');
  end if;

  if v_session.access_level != 'couple' then
    return jsonb_build_object('error', 'insufficient_access');
  end if;

  return jsonb_build_object(
    'exportedAt', now(),
    'guests', coalesce((
      select jsonb_agg(to_jsonb(g) - 'venue_id' - 'client_id' order by g.sort_order)
      from public.couple_guests g where g.client_id = v_session.client_id
    ), '[]'::jsonb),
    'budget', (
      select jsonb_build_object(
        'totalBudget', b.total_budget,
        'notes', b.notes,
        'categories', coalesce((
          select jsonb_agg(to_jsonb(bc) - 'budget_id' order by bc.display_order)
          from public.budget_categories bc where bc.budget_id = b.id
        ), '[]'::jsonb),
        'contributors', coalesce((
          select jsonb_agg(to_jsonb(bcon) - 'budget_id' order by bcon.display_order)
          from public.budget_contributors bcon where bcon.budget_id = b.id
        ), '[]'::jsonb)
      )
      from public.couple_budgets b where b.client_id = v_session.client_id
    ),
    'seating', coalesce((
      select jsonb_agg(jsonb_build_object(
        'arrangementName', fp.name,
        'tables', coalesce((
          select jsonb_agg(jsonb_build_object(
            'name', o.label,
            'tableType', coalesce(o.display_shape, o.object_type),
            'capacity', o.capacity,
            'guests', coalesce((
              select jsonb_agg(trim(g.first_name || coalesce(' ' || g.last_name, '')) order by g.first_name)
              from public.guest_seat_assignments gsa
              join public.couple_guests g on g.id = gsa.guest_id
              where gsa.table_object_id = o.id
                and gsa.floor_plan_id = fp.id
            ), '[]'::jsonb)
          ) order by o.sort_order, o.label)
          from public.floor_plan_objects o
          where o.floor_plan_id = fp.id
            and o.object_type in ('table_round', 'table_rect', 'table_oval')
        ), '[]'::jsonb)
      ) order by fp.updated_at desc)
      from public.floor_plans fp
      join public.events e on e.id = fp.event_id
      where e.client_id = v_session.client_id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_portal_export(text) from public;
grant execute on function public.get_portal_export(text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
