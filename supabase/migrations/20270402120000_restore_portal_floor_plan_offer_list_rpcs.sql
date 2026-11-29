-- Repair: restore portal floor-plan offer list + preview RPCs.
-- Evidence (2026-11-29): Production eovxuojwmqqufactxtqq ledger has
-- 20261251000000_floor_plan_phase2_offers_and_selection but is missing
-- get_portal_floor_plan_offers and get_portal_floor_plan_offer_preview while
-- select_portal_floor_plan_offer remains. Sandbox wvpsldwwjqdannqasrdf has all three.
-- Symptom: venue waits on couple selection among offered layouts; portal shows
-- "hasn't shared a floor plan yet" because offer list RPC 500s / returns empty.
-- Idempotent create-or-replace. Do not mutate event_floor_plan_offers rows.

create or replace function public.get_portal_floor_plan_offers(p_token text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_ids record;
  v_selected uuid;
  v_selected_template uuid;
begin
  select * into v_ids from public._resolve_portal_ids(p_token);
  if v_ids.event_id is null then
    return jsonb_build_object('error', 'invalid_token');
  end if;
  if v_ids.access_level = 'financial' then
    return jsonb_build_object(
      'offers', '[]'::jsonb,
      'coupleSelectedFloorPlanId', null,
      'coupleSelectedTemplateId', null
    );
  end if;

  select e.couple_selected_floor_plan_id into v_selected
  from public.events e
  where e.id = v_ids.event_id and e.venue_id = v_ids.venue_id;

  if v_selected is not null then
    select fp.source_template_id into v_selected_template
    from public.floor_plans fp
    where fp.id = v_selected
      and fp.event_id = v_ids.event_id
      and fp.venue_id = v_ids.venue_id;
  end if;

  return jsonb_build_object(
    'coupleSelectedFloorPlanId', v_selected,
    'coupleSelectedTemplateId', v_selected_template,
    'offers', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'offerId', o.id,
          'templateId', t.id,
          'name', coalesce(nullif(trim(o.couple_label), ''), t.name),
          'blurb', o.couple_blurb,
          'spaceId', t.space_id,
          'sortOrder', o.sort_order,
          'objectCount', (
            select count(*)::int from public.floor_plan_template_objects tobj
            where tobj.template_id = t.id
          ),
          'isCurrentSelection', (
            v_selected_template is not null and t.id = v_selected_template
          ),
          'roomWidthFt', t.room_width_ft,
          'roomDepthFt', t.room_depth_ft
        )
        order by o.sort_order asc, o.created_at asc
      )
      from public.event_floor_plan_offers o
      join public.floor_plan_templates t
        on t.id = o.floor_plan_template_id
       and t.venue_id = o.venue_id
      where o.event_id = v_ids.event_id
        and o.venue_id = v_ids.venue_id
        and o.is_offered = true
        and t.is_archived = false
    ), '[]'::jsonb)
  );
end;
$$;

-- ── 5. Portal: preview an offered template (read-only master snapshot) ──────
create or replace function public.get_portal_floor_plan_offer_preview(
  p_token text,
  p_offer_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_ids record;
  v_offer public.event_floor_plan_offers%rowtype;
  v_template public.floor_plan_templates%rowtype;
  v_selected uuid;
  v_selected_template uuid;
begin
  select * into v_ids from public._resolve_portal_ids(p_token);
  if v_ids.event_id is null then
    return jsonb_build_object('error', 'invalid_token');
  end if;
  if v_ids.access_level = 'financial' then
    return jsonb_build_object('error', 'insufficient_access');
  end if;

  select * into v_offer
  from public.event_floor_plan_offers o
  where o.id = p_offer_id
    and o.event_id = v_ids.event_id
    and o.venue_id = v_ids.venue_id
    and o.is_offered = true;

  if not found then
    return jsonb_build_object('error', 'not_found_or_not_offered');
  end if;

  select * into v_template
  from public.floor_plan_templates t
  where t.id = v_offer.floor_plan_template_id
    and t.venue_id = v_ids.venue_id
    and t.is_archived = false;

  if not found then
    return jsonb_build_object('error', 'template_unavailable');
  end if;

  select e.couple_selected_floor_plan_id into v_selected
  from public.events e
  where e.id = v_ids.event_id and e.venue_id = v_ids.venue_id;

  if v_selected is not null then
    select fp.source_template_id into v_selected_template
    from public.floor_plans fp
    where fp.id = v_selected and fp.event_id = v_ids.event_id;
  end if;

  return jsonb_build_object(
    'offer', jsonb_build_object(
      'offerId', v_offer.id,
      'templateId', v_template.id,
      'name', coalesce(nullif(trim(v_offer.couple_label), ''), v_template.name),
      'blurb', v_offer.couple_blurb,
      'isCurrentSelection', (v_selected_template is not null and v_template.id = v_selected_template)
    ),
    'plan', jsonb_build_object(
      'id', v_template.id,
      'name', coalesce(nullif(trim(v_offer.couple_label), ''), v_template.name),
      'spaceId', v_template.space_id,
      'backgroundImageUrl', v_template.background_image_url,
      'backgroundImageOpacity', v_template.background_image_opacity,
      'roomWidthFt', v_template.room_width_ft,
      'roomDepthFt', v_template.room_depth_ft,
      'measurementUnit', v_template.measurement_unit
    ),
    'objects', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'objectType', o.object_type,
          'label', o.label,
          'capacity', o.capacity,
          'x', o.x,
          'y', o.y,
          'width', o.width,
          'height', o.height,
          'rotation', o.rotation,
          'sortOrder', o.sort_order,
          'color', o.color,
          'notes', o.notes,
          'displayShape', o.display_shape,
          'inventoryItemId', o.inventory_item_id
        )
        order by o.sort_order, o.created_at
      )
      from public.floor_plan_template_objects o
      where o.template_id = v_template.id
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.get_portal_floor_plan_offers(text) to anon, authenticated;
grant execute on function public.get_portal_floor_plan_offer_preview(text, uuid) to anon, authenticated;

notify pgrst, 'reload schema';
