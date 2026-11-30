-- INV-COMPLEMENT-01: peak concurrent demand across complementary working layouts.
-- Reuses venues.inventory_sharing_mode + inventory_turnaround_minutes with
-- event_space_assignments (scheduled_date, start_time, end_time) mapped from
-- setup names. Incomplete activity times → full-day conservative (no silent reuse).
-- Alternatives excluded (working layouts only). Untracked matching stays per-layout.
-- Venue Inventory Usage is reporting-only (TS); this tip enforces portal caps.

-- ── Setup name → use_key (mirrors useKeyForSetupName) ───────────────────────
create or replace function public._inventory_setup_use_key(p_name text)
returns text
language sql
immutable
set search_path to 'public'
as $$
  select case lower(trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')))
    when 'ceremony' then 'ceremony'
    when 'reception' then 'reception'
    when 'cocktail hour' then 'cocktail_hour'
    when 'cocktail' then 'cocktail_hour'
    when 'rehearsal dinner' then 'rehearsal_dinner'
    when 'getting ready' then 'getting_ready'
    else null
  end;
$$;

revoke all on function public._inventory_setup_use_key(text) from public, anon, authenticated;

-- ── Working layout rows for an event (setup id, name, plan id) ─────────────
create or replace function public._event_working_layout_rows(
  p_venue_id uuid,
  p_event_id uuid
)
returns table (
  setup_id uuid,
  setup_name text,
  floor_plan_id uuid
)
language plpgsql
stable
set search_path to 'public'
as $$
begin
  if exists (
    select 1 from public.event_floor_plan_setups s
    where s.event_id = p_event_id and s.venue_id = p_venue_id
  ) then
    return query
    select
      s.id,
      s.name,
      coalesce(
        s.operational_floor_plan_id,
        s.couple_selected_floor_plan_id,
        (
          select m.floor_plan_id
          from public.event_floor_plan_setup_members m
          where m.setup_id = s.id
          order by m.sort_order, m.floor_plan_id
          limit 1
        )
      ) as floor_plan_id
    from public.event_floor_plan_setups s
    where s.event_id = p_event_id
      and s.venue_id = p_venue_id
      and coalesce(
        s.operational_floor_plan_id,
        s.couple_selected_floor_plan_id,
        (
          select m.floor_plan_id
          from public.event_floor_plan_setup_members m
          where m.setup_id = s.id
          order by m.sort_order, m.floor_plan_id
          limit 1
        )
      ) is not null;
  else
    return query
    select fp.id, coalesce(fp.name, 'Layout'), fp.id
    from public.floor_plans fp
    where fp.event_id = p_event_id
      and fp.venue_id = p_venue_id;
  end if;
end;
$$;

revoke all on function public._event_working_layout_rows(uuid, uuid) from public, anon, authenticated;

-- ── Peak concurrent demand for one inventory item on an event ──────────────
-- p_extra_plan_id / p_extra_count: optional delta for "what-if" remaining checks.
create or replace function public._peak_complementary_item_demand(
  p_venue_id uuid,
  p_event_id uuid,
  p_inventory_item_id uuid,
  p_extra_plan_id uuid default null,
  p_extra_count int default 0
)
returns integer
language plpgsql
stable
set search_path to 'public'
as $$
declare
  v_mode text;
  v_gap int;
  v_event_date date;
  v_peak int := 0;
  v_cur int := 0;
  r record;
begin
  select
    coalesce(v.inventory_sharing_mode, 'same_day'),
    greatest(coalesce(v.inventory_turnaround_minutes, 0), 0)
  into v_mode, v_gap
  from public.venues v
  where v.id = p_venue_id;

  select e.event_date into v_event_date
  from public.events e
  where e.id = p_event_id and e.venue_id = p_venue_id;

  if v_event_date is null then
    return 0;
  end if;

  if v_mode <> 'by_time' then
    v_gap := 0;
  end if;

  for r in
    with layouts as (
      select * from public._event_working_layout_rows(p_venue_id, p_event_id)
    ),
    counted as (
      select
        l.setup_id,
        l.setup_name,
        l.floor_plan_id,
        (
          select count(*)::int
          from public.floor_plan_objects o
          where o.floor_plan_id = l.floor_plan_id
            and o.inventory_item_id = p_inventory_item_id
        )
        + case when p_extra_plan_id is not null and l.floor_plan_id = p_extra_plan_id
            then greatest(p_extra_count, 0) else 0 end as used,
        a.scheduled_date,
        a.start_time,
        a.end_time
      from layouts l
      left join public.event_space_assignments a
        on a.event_id = p_event_id
       and a.venue_id = p_venue_id
       and a.use_key = public._inventory_setup_use_key(l.setup_name)
    ),
    windows as (
      select
        used,
        -- occupancy start/end as epoch minutes
        case
          when v_mode = 'by_time'
            and start_time is not null
            and end_time is not null
          then
            (extract(epoch from (coalesce(scheduled_date, v_event_date)::timestamp + start_time)) / 60)::bigint
          else
            (extract(epoch from coalesce(scheduled_date, v_event_date)::timestamp) / 60)::bigint
        end as start_min,
        case
          when v_mode = 'by_time'
            and start_time is not null
            and end_time is not null
          then
            (extract(epoch from (
              coalesce(scheduled_date, v_event_date)::timestamp + end_time
              + case when end_time <= start_time then interval '1 day' else interval '0' end
            )) / 60)::bigint
            + v_gap
          else
            (extract(epoch from (coalesce(scheduled_date, v_event_date) + 1)::timestamp) / 60)::bigint
            + v_gap
        end as end_min
      from counted
      where used > 0
    ),
    ev as (
      select start_min as t, used as d from windows
      union all
      select end_min as t, -used as d from windows
    )
    select t, d from ev order by t, d
  loop
    v_cur := v_cur + r.d;
    if v_cur > v_peak then
      v_peak := v_cur;
    end if;
  end loop;

  return v_peak;
end;
$$;

revoke all on function public._peak_complementary_item_demand(uuid, uuid, uuid, uuid, int)
  from public, anon, authenticated;

comment on function public._peak_complementary_item_demand(uuid, uuid, uuid, uuid, int) is
  'Internal: peak concurrent inventory demand across complementary working layouts using venue sharing mode + activity windows. Incomplete times → full-day conservative.';

-- How many more may be placed on p_floor_plan_id without peak exceeding p_limit.
create or replace function public._remaining_complementary_for_plan(
  p_venue_id uuid,
  p_event_id uuid,
  p_inventory_item_id uuid,
  p_floor_plan_id uuid,
  p_limit int
)
returns integer
language plpgsql
stable
set search_path to 'public'
as $$
declare
  v_lo int := 0;
  v_hi int;
  v_mid int;
  v_best int := 0;
  v_peak int;
begin
  if p_limit is null or p_limit <= 0 then
    return 0;
  end if;
  v_hi := p_limit;
  while v_lo <= v_hi loop
    v_mid := (v_lo + v_hi) / 2;
    v_peak := public._peak_complementary_item_demand(
      p_venue_id, p_event_id, p_inventory_item_id, p_floor_plan_id, v_mid
    );
    if v_peak <= p_limit then
      v_best := v_mid;
      v_lo := v_mid + 1;
    else
      v_hi := v_mid - 1;
    end if;
  end loop;
  return v_best;
end;
$$;

revoke all on function public._remaining_complementary_for_plan(uuid, uuid, uuid, uuid, int)
  from public, anon, authenticated;

-- ── Portal catalog: remaining uses complementary peak for EO + stock ───────
create or replace function public.get_portal_floor_plan_furniture_catalog(
  p_token text,
  p_floor_plan_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_ids record;
  v_plan public.floor_plans%rowtype;
  v_items jsonb;
  v_plan_types jsonb;
  v_open boolean;
  v_shared_eo boolean;
  v_safety int;
begin
  select * into v_ids from public._resolve_portal_ids(p_token);
  if v_ids.event_id is null then
    return jsonb_build_object('error', 'invalid_token');
  end if;
  if v_ids.access_level in ('financial', 'view_only') then
    return jsonb_build_object('error', 'insufficient_access');
  end if;

  select * into v_plan
  from public.floor_plans fp
  where fp.id = p_floor_plan_id
    and fp.event_id = v_ids.event_id
    and fp.venue_id = v_ids.venue_id
    and fp.shared_with_couple = true;

  if not found then
    return jsonb_build_object('error', 'not_found_or_not_shared');
  end if;

  v_open := coalesce(v_plan.couple_may_add_tables, true)
    and v_plan.finalized_at is null
    and coalesce(v_plan.client_layout_status, 'working') in ('working', 'changes_requested');

  v_shared_eo := public._event_has_shared_event_order(v_ids.venue_id, v_ids.event_id);
  v_safety := public._portal_floor_plan_type_safety_cap();

  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.name), '[]'::jsonb)
  into v_items
  from (
    select
      i.id as "inventoryItemId",
      coalesce(nullif(trim(i.printable_name), ''), i.name) as name,
      i.shape,
      i.width,
      i.length,
      i.height,
      i.color,
      lim.cap as "quantityAvailable",
      used_here.n as "quantityUsed",
      greatest(0, rem.n) as remaining,
      (lim.cap > 0) as "quantityConfigured",
      q.order_qty as "orderQuantity",
      lim.limit_source as "limitSource",
      (v_open and lim.cap > 0 and rem.n > 0) as addable,
      case
        when not coalesce(v_plan.couple_may_add_tables, true) then 'add_not_permitted'
        when v_plan.finalized_at is not null then 'plan_ready'
        when coalesce(v_plan.client_layout_status, 'working') in ('submitted', 'approved') then 'awaiting_review'
        when lim.cap <= 0 and i.quantity_available > 0 then 'quantity_exceeded'
        when lim.cap <= 0 then 'quantity_not_configured'
        when rem.n <= 0 then
          case when lim.limit_source = 'event_order' then 'order_limit_reached' else 'quantity_exceeded' end
        else null
      end as "unavailableReason",
      m.object_type as "objectType",
      m.display_shape as "displayShape",
      coalesce(i.width, m.default_width) as "placeWidth",
      coalesce(i.length, m.default_height) as "placeHeight",
      coalesce(
        (
          select o.capacity
          from public.floor_plan_objects o
          where o.floor_plan_id = v_plan.id
            and o.inventory_item_id = i.id
            and o.capacity is not null
          order by o.sort_order
          limit 1
        ),
        m.default_capacity
      ) as capacity,
      c.name as "categoryName"
    from public.inventory_items i
    left join public.inventory_categories c
      on c.id = i.category_id and c.venue_id = i.venue_id
    join lateral public._portal_inventory_to_table_meta(i.shape) m on true
    cross join lateral (
      select public._shared_event_order_item_quantity(v_ids.venue_id, v_ids.event_id, i.id) as order_qty
    ) q
    cross join lateral (
      select
        case
          when v_shared_eo and q.order_qty > 0 then q.order_qty
          when v_shared_eo then 0
          when i.quantity_available > 0 then
            greatest(i.quantity_available - public._inventory_reserved_elsewhere(v_ids.venue_id, v_ids.event_id, i.id), 0)
          else v_safety
        end as cap,
        case
          when v_shared_eo and q.order_qty > 0 then 'event_order'
          when v_shared_eo then null
          when i.quantity_available > 0 then 'stock'
          else 'untracked'
        end as limit_source
    ) lim
    cross join lateral (
      select count(*)::int as n
      from public.floor_plan_objects o
      where o.floor_plan_id = v_plan.id
        and o.inventory_item_id = i.id
    ) used_here
    cross join lateral (
      select case
        when lim.limit_source = 'untracked' then greatest(0, lim.cap - used_here.n)
        else public._remaining_complementary_for_plan(
          v_ids.venue_id, v_ids.event_id, i.id, v_plan.id, lim.cap
        )
      end as n
    ) rem
    where i.venue_id = v_ids.venue_id
      and i.is_archived = false
      and i.available_for_floor_plans = true
      and (
        lower(coalesce(c.name, '')) = 'tables'
        or (
          lower(coalesce(i.shape, '')) in ('round', 'oval', 'rectangular', 'cocktail')
          and coalesce(i.width, m.default_width) >= 24
          and coalesce(i.length, m.default_height) >= 24
        )
      )
  ) x;

  select coalesce(jsonb_agg(row_to_json(y)::jsonb order by y.name), '[]'::jsonb)
  into v_plan_types
  from (
    select
      o.object_type as "objectType",
      max(o.display_shape) as "displayShape",
      max(o.width) as "placeWidth",
      max(o.height) as "placeHeight",
      max(o.capacity) as capacity,
      count(*)::int as "quantityUsed",
      v_safety as "quantityAvailable",
      greatest(0, v_safety - count(*)::int) as remaining,
      true as "quantityConfigured",
      (
        v_open
        and not v_shared_eo
        and count(*) < v_safety
      ) as addable,
      case
        when not coalesce(v_plan.couple_may_add_tables, true) then 'add_not_permitted'
        when v_plan.finalized_at is not null then 'plan_ready'
        when coalesce(v_plan.client_layout_status, 'working') in ('submitted', 'approved') then 'awaiting_review'
        when v_shared_eo then 'quantity_not_configured'
        when count(*) >= v_safety then 'quantity_exceeded'
        else null
      end as "unavailableReason",
      case
        when bool_or(o.label ~* 'ceremony\s*row') then 'Ceremony row'
        when bool_or(o.label ~* 'reserved') then 'Reserved seating'
        else ('Add another ' || replace(o.object_type, '_', ' '))
      end as name
    from public.floor_plan_objects o
    where o.floor_plan_id = v_plan.id
      and o.object_type in ('table_round', 'table_rect', 'table_oval')
      and o.inventory_item_id is null
    group by o.object_type
  ) y;

  return jsonb_build_object(
    'planId', v_plan.id,
    'coupleMayAddTables', coalesce(v_plan.couple_may_add_tables, true),
    'isReady', (v_plan.finalized_at is not null),
    'clientLayoutStatus', coalesce(v_plan.client_layout_status, 'working'),
    'roomWidthFt', v_plan.room_width_ft,
    'roomDepthFt', v_plan.room_depth_ft,
    'measurementUnit', v_plan.measurement_unit,
    'hasSharedEventOrder', v_shared_eo,
    'inventoryItems', coalesce(v_items, '[]'::jsonb),
    'planTableTypes', coalesce(v_plan_types, '[]'::jsonb),
    'coordinateModel', jsonb_build_object(
      'unit', 'inch',
      'note', 'Canvas coordinates are inches. When roomWidthFt/roomDepthFt are set, room bounds = feet × 12.'
    )
  );
end;
$$;

grant execute on function public.get_portal_floor_plan_furniture_catalog(text, uuid)
  to anon, authenticated;

-- ── Portal add: EO/stock enforce complementary remaining ───────────────────
create or replace function public.add_portal_floor_plan_table(
  p_token text,
  p_floor_plan_id uuid,
  p_object_type text default null,
  p_x numeric default 200,
  p_y numeric default 200,
  p_inventory_item_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_ids record;
  v_plan public.floor_plans%rowtype;
  v_item public.inventory_items%rowtype;
  v_obj_id uuid;
  v_type text;
  v_w numeric;
  v_h numeric;
  v_cap int;
  v_label text;
  v_sort int;
  v_display text;
  v_color text;
  v_used int;
  v_order int;
  v_limit int;
  v_room_w numeric;
  v_room_h numeric;
  v_meta record;
  v_shared_eo boolean;
  v_safety int;
  v_limit_source text;
  v_remaining int;
  v_lock record;
begin
  select * into v_ids from public._resolve_portal_ids(p_token);
  if v_ids.event_id is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_token');
  end if;
  if v_ids.access_level in ('financial', 'view_only') then
    return jsonb_build_object('ok', false, 'error', 'insufficient_access');
  end if;

  -- Validate membership without locking first (avoids lock-then-sibling deadlock).
  select * into v_plan
  from public.floor_plans fp
  where fp.id = p_floor_plan_id
    and fp.event_id = v_ids.event_id
    and fp.venue_id = v_ids.venue_id
    and fp.shared_with_couple = true;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_shared');
  end if;
  if v_plan.finalized_at is not null then
    return jsonb_build_object('ok', false, 'error', 'plan_ready');
  end if;
  if coalesce(v_plan.client_layout_status, 'working') in ('submitted', 'approved') then
    return jsonb_build_object('ok', false, 'error',
      case when coalesce(v_plan.client_layout_status, 'working') = 'approved'
        then 'plan_approved' else 'awaiting_review' end);
  end if;
  if not coalesce(v_plan.couple_may_add_tables, true) then
    return jsonb_build_object('ok', false, 'error', 'add_not_permitted');
  end if;

  -- Deterministic lock order: every working layout + target, ascending by id.
  -- Both concurrent adds (same or different layouts) acquire locks in the same
  -- order so entitlement checks cannot deadlock or bypass peak caps.
  for v_lock in
    select fp.id
    from public.floor_plans fp
    where fp.venue_id = v_ids.venue_id
      and fp.event_id = v_ids.event_id
      and (
        fp.id = p_floor_plan_id
        or fp.id in (
          select w.floor_plan_id
          from public._event_working_layout_rows(v_ids.venue_id, v_ids.event_id) w
        )
      )
    order by fp.id
    for update of fp
  loop
    null;
  end loop;

  select * into v_plan
  from public.floor_plans fp
  where fp.id = p_floor_plan_id;
  if not found
     or v_plan.event_id is distinct from v_ids.event_id
     or v_plan.venue_id is distinct from v_ids.venue_id
     or v_plan.shared_with_couple is not true then
    return jsonb_build_object('ok', false, 'error', 'not_shared');
  end if;
  if v_plan.finalized_at is not null then
    return jsonb_build_object('ok', false, 'error', 'plan_ready');
  end if;
  if coalesce(v_plan.client_layout_status, 'working') in ('submitted', 'approved') then
    return jsonb_build_object('ok', false, 'error',
      case when coalesce(v_plan.client_layout_status, 'working') = 'approved'
        then 'plan_approved' else 'awaiting_review' end);
  end if;
  if not coalesce(v_plan.couple_may_add_tables, true) then
    return jsonb_build_object('ok', false, 'error', 'add_not_permitted');
  end if;

  v_room_w := coalesce(v_plan.room_width_ft, 0) * 12;
  v_room_h := coalesce(v_plan.room_depth_ft, 0) * 12;
  v_shared_eo := public._event_has_shared_event_order(v_ids.venue_id, v_ids.event_id);
  v_safety := public._portal_floor_plan_type_safety_cap();

  if p_inventory_item_id is not null then
    select * into v_item
    from public.inventory_items i
    where i.id = p_inventory_item_id
      and i.venue_id = v_ids.venue_id
      and i.is_archived = false
      and i.available_for_floor_plans = true;

    if not found then
      return jsonb_build_object('ok', false, 'error', 'inventory_not_found');
    end if;

    select * into v_meta from public._portal_inventory_to_table_meta(v_item.shape);
    if not found then
      return jsonb_build_object('ok', false, 'error', 'type_not_permitted');
    end if;

    if coalesce(v_item.width, v_meta.default_width) < 24
       or coalesce(v_item.length, v_meta.default_height) < 24 then
      if not exists (
        select 1 from public.inventory_categories c
        where c.id = v_item.category_id and lower(c.name) = 'tables'
      ) then
        return jsonb_build_object('ok', false, 'error', 'type_not_permitted');
      end if;
    end if;

    v_order := public._shared_event_order_item_quantity(v_ids.venue_id, v_ids.event_id, v_item.id);
    if v_shared_eo then
      v_limit := case when v_order > 0 then v_order else 0 end;
      v_limit_source := case when v_order > 0 then 'event_order' else null end;
    elsif v_item.quantity_available > 0 then
      v_limit := greatest(
        v_item.quantity_available
          - public._inventory_reserved_elsewhere(v_ids.venue_id, v_ids.event_id, v_item.id),
        0
      );
      v_limit_source := 'stock';
    else
      v_limit := v_safety;
      v_limit_source := 'untracked';
    end if;

    if v_limit <= 0 then
      return jsonb_build_object('ok', false, 'error',
        case
          when v_shared_eo and v_order <= 0 then 'quantity_not_configured'
          when v_limit_source = 'stock' then 'quantity_exceeded'
          else 'quantity_not_configured'
        end);
    end if;

    select count(*)::int into v_used
    from public.floor_plan_objects o
    where o.floor_plan_id = v_plan.id
      and o.inventory_item_id = v_item.id;

    if v_limit_source = 'untracked' then
      v_remaining := greatest(0, v_limit - v_used);
    else
      -- Working layouts (including this plan) already locked in id order above.
      v_remaining := public._remaining_complementary_for_plan(
        v_ids.venue_id, v_ids.event_id, v_item.id, v_plan.id, v_limit
      );
    end if;

    if v_remaining <= 0 then
      return jsonb_build_object('ok', false, 'error',
        case when v_limit_source = 'event_order' then 'order_limit_reached' else 'quantity_exceeded' end);
    end if;

    v_type := v_meta.object_type;
    v_display := v_meta.display_shape;
    v_w := coalesce(v_item.width, v_meta.default_width);
    v_h := coalesce(v_item.length, v_meta.default_height);
    v_cap := coalesce(
      (
        select o.capacity from public.floor_plan_objects o
        where o.floor_plan_id = v_plan.id and o.inventory_item_id = v_item.id and o.capacity is not null
        order by o.sort_order limit 1
      ),
      v_meta.default_capacity
    );
    v_label := coalesce(nullif(trim(v_item.printable_name), ''), v_item.name);
    v_color := v_item.color;

  else
    v_type := coalesce(nullif(trim(p_object_type), ''), 'table_round');
    if v_type not in ('table_round', 'table_rect', 'table_oval') then
      return jsonb_build_object('ok', false, 'error', 'type_not_permitted');
    end if;
    if v_shared_eo then
      return jsonb_build_object('ok', false, 'error', 'quantity_not_configured');
    end if;

    select count(*)::int into v_used
    from public.floor_plan_objects o
    where o.floor_plan_id = v_plan.id
      and o.object_type = v_type
      and o.inventory_item_id is null;

    if v_used >= v_safety then
      return jsonb_build_object('ok', false, 'error', 'quantity_exceeded');
    end if;

    select o.width, o.height, o.capacity, o.display_shape
      into v_w, v_h, v_cap, v_display
    from public.floor_plan_objects o
    where o.floor_plan_id = v_plan.id
      and o.object_type = v_type
      and o.inventory_item_id is null
    order by o.sort_order
    limit 1;

    if v_w is null then
      if v_type = 'table_rect' then
        v_w := 72; v_h := 30; v_cap := 8; v_display := 'rectangular';
      elsif v_type = 'table_oval' then
        v_w := 72; v_h := 48; v_cap := 8; v_display := 'oval';
      else
        v_w := 60; v_h := 60; v_cap := 8; v_display := 'round';
      end if;
    else
      v_h := coalesce(v_h, 60);
      v_cap := coalesce(v_cap, 8);
      v_display := coalesce(v_display, case v_type
        when 'table_round' then 'round'
        when 'table_rect' then 'rectangular'
        when 'table_oval' then 'oval'
        else null end);
    end if;

    v_label := case
      when exists (
        select 1 from public.floor_plan_objects o
        where o.floor_plan_id = v_plan.id and o.object_type = v_type
          and o.inventory_item_id is null and o.label ~* 'ceremony\s*row'
      ) then 'Ceremony row'
      else 'Table'
    end;
    v_color := null;
  end if;

  if v_room_w > 0 and v_room_h > 0 then
    if coalesce(p_x, 200) < (v_w / 2) or coalesce(p_y, 200) < (v_h / 2)
       or coalesce(p_x, 200) > (v_room_w - v_w / 2)
       or coalesce(p_y, 200) > (v_room_h - v_h / 2) then
      return jsonb_build_object('ok', false, 'error', 'outside_room');
    end if;
  elsif coalesce(p_x, 200) < -500 or coalesce(p_y, 200) < -500
     or coalesce(p_x, 200) > 20000 or coalesce(p_y, 200) > 20000 then
    return jsonb_build_object('ok', false, 'error', 'invalid_coordinates');
  end if;

  select coalesce(max(sort_order), 0) + 1 into v_sort
  from public.floor_plan_objects where floor_plan_id = v_plan.id;

  insert into public.floor_plan_objects (
    venue_id, floor_plan_id, object_type, label, capacity,
    x, y, width, height, rotation, sort_order, locked, display_shape,
    inventory_item_id, color
  ) values (
    v_ids.venue_id, v_plan.id, v_type, v_label, v_cap,
    coalesce(p_x, 200), coalesce(p_y, 200), v_w, v_h, 0, v_sort, false, v_display,
    p_inventory_item_id, v_color
  )
  returning id into v_obj_id;

  return jsonb_build_object(
    'ok', true,
    'objectId', v_obj_id,
    'objectType', v_type,
    'inventoryItemId', p_inventory_item_id,
    'capacity', v_cap,
    'width', v_w,
    'height', v_h,
    'label', v_label
  );
end;
$$;

grant execute on function public.add_portal_floor_plan_table(text, uuid, text, numeric, numeric, uuid)
  to anon, authenticated;

notify pgrst, 'reload schema';
