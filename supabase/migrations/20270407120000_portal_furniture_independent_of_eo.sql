-- Floor planning works with or without Event Orders.
-- No / unshared EO → venue stock (qty>0) or untracked safety cap (qty=0).
-- Shared EO → latest share-snapshot quantities are authoritative (draft
-- revisions after share do not change client entitlements). Items not on the
-- shared order are not addable via inventory catalog. Matching unlinked
-- table_* adds are blocked when a shared EO exists (no unrestricted bypass).
-- Placement "used" counts remain per-layout (same as 202614268) so alternatives
-- do not consume entitlement; complementary setups place independently.
-- Concurrent-event stock uses existing _inventory_reserved_elsewhere
-- (client-agreed EO + venue sharing mode + occupancy windows).
-- Ceremony-row labels use object labels, not "rectangular table".

create or replace function public._event_has_shared_event_order(
  p_venue_id uuid,
  p_event_id uuid
)
returns boolean
language sql
stable
set search_path to 'public'
as $$
  select exists (
    select 1
    from public.event_orders eo
    where eo.venue_id = p_venue_id
      and eo.event_id = p_event_id
      and eo.shared_at is not null
  );
$$;

revoke all on function public._event_has_shared_event_order(uuid, uuid) from public, anon, authenticated;

-- Portal entitlement from the latest share snapshot (qty frozen at share).
-- Line→inventory identity resolved via current line/offering rows for snapshot
-- line ids only — draft-added lines are ignored. Legacy shares without a
-- snapshot fall back to live _event_order_item_quantity.
create or replace function public._shared_event_order_item_quantity(
  p_venue_id uuid,
  p_event_id uuid,
  p_inventory_item_id uuid
)
returns integer
language plpgsql
stable
set search_path to 'public'
as $$
declare
  v_order_id uuid;
  v_payload jsonb;
  v_qty int;
begin
  select eo.id into v_order_id
  from public.event_orders eo
  where eo.venue_id = p_venue_id
    and eo.event_id = p_event_id
    and eo.shared_at is not null
  order by eo.shared_at desc nulls last, eo.updated_at desc
  limit 1;

  if v_order_id is null then
    return 0;
  end if;

  select s.payload into v_payload
  from public.event_order_share_snapshots s
  where s.venue_id = p_venue_id
    and s.event_order_id = v_order_id
  order by s.shared_at desc
  limit 1;

  if v_payload is null then
    return public._event_order_item_quantity(p_venue_id, p_event_id, p_inventory_item_id);
  end if;

  select coalesce(sum((elem->>'quantity')::numeric), 0)::int
  into v_qty
  from jsonb_array_elements(coalesce(v_payload->'lines', '[]'::jsonb)) elem
  join public.event_order_lines l
    on l.id = nullif(elem->>'id', '')::uuid
   and l.venue_id = p_venue_id
   and l.event_order_id = v_order_id
  left join public.offerings o
    on o.id = l.offering_id and o.venue_id = p_venue_id
  left join public.event_order_sections sec
    on sec.id = l.section_id
  where coalesce(l.inventory_item_id, o.inventory_item_id) = p_inventory_item_id
    and coalesce(sec.not_on_floor_plan, false) = false;

  return coalesce(v_qty, 0);
end;
$$;

revoke all on function public._shared_event_order_item_quantity(uuid, uuid, uuid)
  from public, anon, authenticated;

comment on function public._shared_event_order_item_quantity(uuid, uuid, uuid) is
  'Internal: portal furniture entitlement from the latest Event Order share snapshot (draft revisions after share do not change qty).';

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
      used.n as "quantityUsed",
      greatest(0, lim.cap - used.n) as remaining,
      (lim.cap > 0) as "quantityConfigured",
      q.order_qty as "orderQuantity",
      lim.limit_source as "limitSource",
      (v_open and lim.cap > 0 and used.n < lim.cap) as addable,
      case
        when not coalesce(v_plan.couple_may_add_tables, true) then 'add_not_permitted'
        when v_plan.finalized_at is not null then 'plan_ready'
        when coalesce(v_plan.client_layout_status, 'working') in ('submitted', 'approved') then 'awaiting_review'
        when lim.cap <= 0 and lim.limit_source is null and v_shared_eo then 'quantity_not_configured'
        when lim.cap <= 0 and lim.limit_source = 'stock' then 'quantity_exceeded'
        when lim.cap <= 0 then 'quantity_not_configured'
        when used.n >= lim.cap then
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
    -- Per-layout used count (matches 202614268). Alternatives do not share a
    -- used counter; complementary setups place independently on their layouts.
    cross join lateral (
      select count(*)::int as n
      from public.floor_plan_objects o
      where o.floor_plan_id = v_plan.id
        and o.inventory_item_id = i.id
    ) used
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

  -- Plan-native unlinked seatable types. When a shared EO exists, do not offer
  -- matching table_* adds (would bypass EO quantity). Specialty labels preserved.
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
    'inventoryItems', v_items,
    'planTableTypes', v_plan_types,
    'coordinateModel', jsonb_build_object(
      'unit', 'inch',
      'note', 'Canvas coordinates are inches. When roomWidthFt/roomDepthFt are set, room bounds = feet × 12.'
    )
  );
end;
$$;

grant execute on function public.get_portal_floor_plan_furniture_catalog(text, uuid)
  to anon, authenticated;

comment on function public.get_portal_floor_plan_furniture_catalog(text, uuid) is
  'Portal furniture catalog. Shared Event Order quantities are authoritative when present; otherwise venue stock or untracked safety cap. Matching unlinked tables are not a bypass around a shared Event Order.';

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
begin
  select * into v_ids from public._resolve_portal_ids(p_token);
  if v_ids.event_id is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_token');
  end if;
  if v_ids.access_level in ('financial', 'view_only') then
    return jsonb_build_object('ok', false, 'error', 'insufficient_access');
  end if;

  select * into v_plan
  from public.floor_plans fp
  where fp.id = p_floor_plan_id
    and fp.event_id = v_ids.event_id
    and fp.venue_id = v_ids.venue_id
    and fp.shared_with_couple = true
  for update;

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
      -- Intentional: qty 0 + available_for_floor_plans uses the same safety cap
      -- as plan-native matching tables (venue-authorized, not unlimited stock).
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

    if v_used >= v_limit then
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
    -- Shared EO: matching unlinked table adds are not an entitlement bypass.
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
