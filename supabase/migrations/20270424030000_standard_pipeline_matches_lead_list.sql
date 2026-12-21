-- Default Standard board columns match the lead-list categories.
-- Untouched product Standard seeds upgrade. Customized pipelines stay.
-- Upgrading an inactive Standard template does not move leads that sit
-- on a venue's active custom pipeline.

create or replace function public._standard_pipeline_insert_stages(
  p_venue_id uuid,
  p_template_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.pipeline_stages (
    venue_id, pipeline_template_id, name, color, sort_order, canonical_stage, probability
  ) values
    (p_venue_id, p_template_id, 'New Inquiry',     '#B9D1C2', 0, 'inquiry',  10),
    (p_venue_id, p_template_id, 'In Follow-Up',    '#4F5F4F', 1, 'decision', 20),
    (p_venue_id, p_template_id, 'Tour Scheduled',  '#B9D1C2', 2, 'tour',     50),
    (p_venue_id, p_template_id, 'Tour Completed',  '#4F5F4F', 3, 'tour',     55),
    (p_venue_id, p_template_id, 'Proposal Sent',   '#DED6CA', 4, 'proposal', 60),
    (p_venue_id, p_template_id, 'Booked',          '#5D6F5D', 5, 'booked',   95),
    (p_venue_id, p_template_id, 'Lost',            '#D8A7AA', 6, 'lost',      0);
end;
$$;

create or replace function public._standard_pipeline_is_canonical(p_template_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    (select count(*) from public.pipeline_stages where pipeline_template_id = p_template_id) = 7
    and exists (
      select 1 from public.pipeline_stages
      where pipeline_template_id = p_template_id
        and sort_order = 0 and name = 'New Inquiry' and canonical_stage = 'inquiry'
        and probability = 10 and color = '#B9D1C2'
    )
    and exists (
      select 1 from public.pipeline_stages
      where pipeline_template_id = p_template_id
        and sort_order = 1 and name = 'In Follow-Up' and canonical_stage = 'decision'
        and probability = 20 and color = '#4F5F4F'
    )
    and exists (
      select 1 from public.pipeline_stages
      where pipeline_template_id = p_template_id
        and sort_order = 2 and name = 'Tour Scheduled' and canonical_stage = 'tour'
        and probability = 50 and color = '#B9D1C2'
    )
    and exists (
      select 1 from public.pipeline_stages
      where pipeline_template_id = p_template_id
        and sort_order = 3 and name = 'Tour Completed' and canonical_stage = 'tour'
        and probability = 55 and color = '#4F5F4F'
    )
    and exists (
      select 1 from public.pipeline_stages
      where pipeline_template_id = p_template_id
        and sort_order = 4 and name = 'Proposal Sent' and canonical_stage = 'proposal'
        and probability = 60 and color = '#DED6CA'
    )
    and exists (
      select 1 from public.pipeline_stages
      where pipeline_template_id = p_template_id
        and sort_order = 5 and name = 'Booked' and canonical_stage = 'booked'
        and probability = 95 and color = '#5D6F5D'
    )
    and exists (
      select 1 from public.pipeline_stages
      where pipeline_template_id = p_template_id
        and sort_order = 6 and name = 'Lost' and canonical_stage = 'lost'
        and probability = 0 and color = '#D8A7AA'
    );
$$;

-- Prior product Standard seeds, including the previous 8-stage and 9-stage locked Standards.
-- Intentional Customize Pipeline edits that do not match a fingerprint stay.
create or replace function public._standard_pipeline_is_prior_product_seed(p_template_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    (
      (select count(*) from public.pipeline_stages where pipeline_template_id = p_template_id) = 9
      and exists (
        select 1 from public.pipeline_stages
        where pipeline_template_id = p_template_id
          and sort_order = 0 and name = 'New Inquiry' and canonical_stage = 'inquiry'
          and probability = 10 and color = '#B9D1C2'
      )
      and exists (
        select 1 from public.pipeline_stages
        where pipeline_template_id = p_template_id
          and sort_order = 1 and name = 'In Workflow' and canonical_stage = 'inquiry'
          and probability = 20 and color = '#4F5F4F'
      )
      and exists (
        select 1 from public.pipeline_stages
        where pipeline_template_id = p_template_id
          and sort_order = 2 and name = 'Tour Scheduled' and canonical_stage = 'tour'
          and probability = 50 and color = '#B9D1C2'
      )
      and exists (
        select 1 from public.pipeline_stages
        where pipeline_template_id = p_template_id
          and sort_order = 3 and name = 'Tour Completed' and canonical_stage = 'tour'
          and probability = 55 and color = '#4F5F4F'
      )
      and exists (
        select 1 from public.pipeline_stages
        where pipeline_template_id = p_template_id
          and sort_order = 4 and name = 'Custom Proposal' and canonical_stage = 'proposal'
          and probability = 60 and color = '#DED6CA'
      )
      and exists (
        select 1 from public.pipeline_stages
        where pipeline_template_id = p_template_id
          and sort_order = 5 and name = 'Contract Sent' and canonical_stage = 'proposal'
          and probability = 85 and color = '#B8AEA1'
      )
      and exists (
        select 1 from public.pipeline_stages
        where pipeline_template_id = p_template_id
          and sort_order = 6 and name = 'Follow-Up' and canonical_stage = 'decision'
          and probability = 70 and color = '#4F5F4F'
      )
      and exists (
        select 1 from public.pipeline_stages
        where pipeline_template_id = p_template_id
          and sort_order = 7 and name = 'Booked' and canonical_stage = 'booked'
          and probability = 95 and color = '#5D6F5D'
      )
      and exists (
        select 1 from public.pipeline_stages
        where pipeline_template_id = p_template_id
          and sort_order = 8 and name = 'Lost' and canonical_stage = 'lost'
          and probability = 0 and color = '#D8A7AA'
      )
    )
    or (
      (select count(*) from public.pipeline_stages where pipeline_template_id = p_template_id) = 8
      and (
        (
          exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id and name = 'In Workflow' and probability = 25
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id and name = 'Custom Proposal' and probability = 70
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id and name = 'Follow-Up' and probability = 90
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id and name = 'Booked' and probability = 100
          )
        )
        or (
          exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id and name = 'New Inquiry' and probability = 20
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id and name = 'Tour Scheduled' and probability = 40
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id and name = 'Custom Proposal' and probability = 50
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id and name = 'Contract Sent' and probability = 75
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id and name = 'Follow-Up' and probability = 60
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id and name = 'Booked' and probability = 90
          )
        )
        or (
          exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id
              and sort_order = 0 and name = 'New Inquiry' and canonical_stage = 'inquiry'
              and probability = 10 and color = '#B9D1C2'
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id
              and sort_order = 1 and name = 'In Workflow' and canonical_stage = 'inquiry'
              and probability = 20 and color = '#4F5F4F'
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id
              and sort_order = 2 and name = 'Tour Scheduled' and canonical_stage = 'tour'
              and probability = 50 and color = '#B9D1C2'
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id
              and sort_order = 3 and name = 'Custom Proposal' and canonical_stage = 'proposal'
              and probability = 60 and color = '#DED6CA'
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id
              and sort_order = 4 and name = 'Contract Sent' and canonical_stage = 'proposal'
              and probability = 85 and color = '#B8AEA1'
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id
              and sort_order = 5 and name = 'Follow-Up' and canonical_stage = 'decision'
              and probability = 70 and color = '#4F5F4F'
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id
              and sort_order = 6 and name = 'Booked' and canonical_stage = 'booked'
              and probability = 95 and color = '#5D6F5D'
          )
          and exists (
            select 1 from public.pipeline_stages
            where pipeline_template_id = p_template_id
              and sort_order = 7 and name = 'Lost' and canonical_stage = 'lost'
              and probability = 0 and color = '#D8A7AA'
          )
        )
      )
    );
$$;

create or replace function public._standard_pipeline_sort_for_sales_stage(p_sales_stage text)
returns integer
language sql
immutable
parallel safe
set search_path = public
as $$
  select case p_sales_stage
    when 'new_inquiry' then 0
    when 'outreach_sent' then 0
    when 'enrolled_in_sequence' then 1
    when 'tour_scheduled' then 2
    when 'tour_completed' then 3
    when 'proposal_sent' then 4
    when 'booked' then 5
    when 'lost' then 6
    else 0
  end;
$$;

create or replace function public.ensure_standard_sales_pipeline(p_venue_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_template_id uuid;
  v_stage_count int;
  v_needs_seed boolean;
  v_has_active boolean;
  v_standard_is_active boolean;
begin
  select id into v_template_id
  from public.pipeline_templates
  where venue_id = p_venue_id
    and name in ('Standard', 'Standard Sales Pipeline')
  order by case when name = 'Standard' then 0 else 1 end
  limit 1;

  if v_template_id is null then
    select exists(
      select 1 from public.pipeline_templates
      where venue_id = p_venue_id and is_active = true
    ) into v_has_active;

    insert into public.pipeline_templates (venue_id, name, description, is_active)
    values (
      p_venue_id,
      'Standard',
      'Default sales pipeline. Active for every new venue — no setup required.',
      not coalesce(v_has_active, false)
    )
    returning id into v_template_id;
  else
    update public.pipeline_templates
    set
      name = 'Standard',
      description = 'Default sales pipeline. Active for every new venue — no setup required.',
      updated_at = now()
    where id = v_template_id
      and venue_id = p_venue_id
      and (name is distinct from 'Standard'
        or description is distinct from 'Default sales pipeline. Active for every new venue — no setup required.');
  end if;

  select exists(
    select 1 from public.pipeline_templates
    where venue_id = p_venue_id and is_active = true
  ) into v_has_active;

  if not v_has_active then
    update public.pipeline_templates
    set is_active = true, updated_at = now()
    where id = v_template_id
      and venue_id = p_venue_id;
  end if;

  if public._standard_pipeline_is_canonical(v_template_id) then
    return v_template_id;
  end if;

  select count(*) into v_stage_count
  from public.pipeline_stages
  where pipeline_template_id = v_template_id
    and venue_id = p_venue_id;

  select
    v_stage_count = 0
    or exists (
      select 1 from public.pipeline_stages
      where pipeline_template_id = v_template_id
        and venue_id = p_venue_id
        and name in (
          'Outreach Sent',
          'Enrolled in Sequence/Workflow'
        )
    )
    or public._standard_pipeline_is_prior_product_seed(v_template_id)
  into v_needs_seed;

  if not coalesce(v_needs_seed, false) then
    return v_template_id;
  end if;

  select is_active into v_standard_is_active
  from public.pipeline_templates
  where id = v_template_id
    and venue_id = p_venue_id;

  update public.leads
  set pipeline_stage_id = null
  where venue_id = p_venue_id
    and pipeline_stage_id in (
      select id from public.pipeline_stages
      where pipeline_template_id = v_template_id
    );

  delete from public.pipeline_stages
  where pipeline_template_id = v_template_id
    and venue_id = p_venue_id;

  perform public._standard_pipeline_insert_stages(p_venue_id, v_template_id);

  -- Only remap when Standard is the live board. A custom active pipeline keeps
  -- its lead placements, including venues that still have an unused Standard copy.
  if coalesce(v_standard_is_active, false) then
    update public.leads l
    set pipeline_stage_id = s.id
    from public.pipeline_stages s
    where l.venue_id = p_venue_id
      and s.venue_id = p_venue_id
      and s.pipeline_template_id = v_template_id
      and l.sales_stage is not null
      and l.sales_stage <> 'cancelled'
      and s.sort_order = public._standard_pipeline_sort_for_sales_stage(l.sales_stage);
  end if;

  return v_template_id;
end;
$$;

create or replace function public.reset_venue_to_standard_pipeline(p_venue_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_template_id uuid;
  v_other record;
begin
  v_template_id := public.ensure_standard_sales_pipeline(p_venue_id);

  update public.pipeline_templates
  set is_active = false, updated_at = now()
  where venue_id = p_venue_id
    and id <> v_template_id
    and is_active = true;

  update public.pipeline_templates
  set is_active = true, updated_at = now()
  where id = v_template_id
    and venue_id = p_venue_id
    and is_active is distinct from true;

  for v_other in
    select id
    from public.pipeline_templates
    where venue_id = p_venue_id
      and id <> v_template_id
  loop
    update public.leads
    set pipeline_stage_id = null
    where venue_id = p_venue_id
      and pipeline_stage_id in (
        select id from public.pipeline_stages
        where pipeline_template_id = v_other.id
      );
    delete from public.pipeline_stages
    where pipeline_template_id = v_other.id
      and venue_id = p_venue_id;
    delete from public.pipeline_templates
    where id = v_other.id
      and venue_id = p_venue_id;
  end loop;

  update public.leads
  set pipeline_stage_id = null
  where venue_id = p_venue_id
    and pipeline_stage_id in (
      select id from public.pipeline_stages
      where pipeline_template_id = v_template_id
    );

  delete from public.pipeline_stages
  where pipeline_template_id = v_template_id
    and venue_id = p_venue_id;

  perform public._standard_pipeline_insert_stages(p_venue_id, v_template_id);

  update public.leads l
  set pipeline_stage_id = s.id
  from public.pipeline_stages s
  where l.venue_id = p_venue_id
    and s.venue_id = p_venue_id
    and s.pipeline_template_id = v_template_id
    and l.sales_stage is not null
    and l.sales_stage <> 'cancelled'
    and s.sort_order = public._standard_pipeline_sort_for_sales_stage(l.sales_stage);

  return v_template_id;
end;
$$;

revoke all on function public.ensure_standard_sales_pipeline(uuid) from public;
grant execute on function public.ensure_standard_sales_pipeline(uuid)
  to authenticated, service_role;

revoke all on function public.reset_venue_to_standard_pipeline(uuid) from public;
grant execute on function public.reset_venue_to_standard_pipeline(uuid)
  to service_role;

revoke all on function public._standard_pipeline_insert_stages(uuid, uuid) from public;
revoke all on function public._standard_pipeline_is_canonical(uuid) from public;
revoke all on function public._standard_pipeline_is_prior_product_seed(uuid) from public;
revoke all on function public._standard_pipeline_sort_for_sales_stage(text) from public;

-- Upgrade untouched Standard pipelines. Customized pipelines are left alone.
do $$
declare
  v_id uuid;
begin
  for v_id in select id from public.venues loop
    perform public.ensure_standard_sales_pipeline(v_id);
  end loop;
end $$;

notify pgrst, 'reload schema';
