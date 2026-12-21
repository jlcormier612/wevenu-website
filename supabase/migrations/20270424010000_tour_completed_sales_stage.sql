-- Tour Completed is a real lead sales stage, distinct from Tour Scheduled.
-- Untouched Standard pipelines gain the new column. Customized pipelines stay.
-- Existing tour_scheduled leads are not backfilled.

alter table public.leads
  drop constraint if exists leads_sales_stage_check;

alter table public.leads
  add constraint leads_sales_stage_check
  check (sales_stage in (
    'new_inquiry',
    'outreach_sent',
    'enrolled_in_sequence',
    'tour_scheduled',
    'tour_completed',
    'proposal_sent',
    'booked',
    'lost',
    'cancelled'
  ));

alter table public.message_sequences
  drop constraint if exists message_sequences_trigger_stage_check;

alter table public.message_sequences
  add constraint message_sequences_trigger_stage_check
  check (
    trigger_stage is null
    or trigger_stage in (
      'new_inquiry',
      'outreach_sent',
      'enrolled_in_sequence',
      'tour_scheduled',
      'tour_completed',
      'proposal_sent',
      'booked',
      'lost'
    )
  );

create or replace function public.lead_list_resolved_stage(
  p_sales_stage text,
  p_status text
) returns text
language sql
immutable
parallel safe
set search_path = public
as $$
  select case
    when p_sales_stage = 'cancelled' then 'cancelled'
    when p_sales_stage in (
      'new_inquiry',
      'outreach_sent',
      'enrolled_in_sequence',
      'tour_scheduled',
      'tour_completed',
      'proposal_sent',
      'booked',
      'lost'
    ) then p_sales_stage
    when p_status = 'new' then 'new_inquiry'
    when p_status = 'contacted' then 'outreach_sent'
    when p_status = 'qualified' then 'outreach_sent'
    when p_status = 'proposal_sent' then 'proposal_sent'
    when p_status = 'won' then 'booked'
    when p_status in ('lost', 'cancelled') then 'lost'
    else 'new_inquiry'
  end;
$$;

revoke all on function public.lead_list_resolved_stage(text, text) from public;
grant execute on function public.lead_list_resolved_stage(text, text) to authenticated;

create or replace function public.query_leads_list_counts(
  p_venue_id uuid
) returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_payload jsonb;
begin
  with eligible as (
    select
      l.id,
      l.inquiry_date,
      l.created_at,
      public.lead_list_resolved_stage(l.sales_stage, l.status) as resolved_stage,
      public.normalize_lead_event_type(l.event_type) as norm_event
    from public.leads l
    where l.venue_id = p_venue_id
      and l.merged_into_lead_id is null
      and not exists (
        select 1
        from public.venue_customer_relationships r
        where r.id = l.relationship_id
          and r.venue_id = p_venue_id
          and r.archived_at is not null
      )
  ),
  active as (
    select *
    from eligible
    where resolved_stage not in ('booked', 'lost', 'won', 'cancelled')
  ),
  reps as (
    select distinct on (norm_event)
      norm_event,
      inquiry_date as rep_inquiry,
      created_at as rep_created,
      id as rep_id
    from active
    where norm_event is not null
    order by norm_event, inquiry_date desc nulls last, created_at desc, id desc
  ),
  event_counts as (
    select a.norm_event, count(*)::int as n
    from active a
    where a.norm_event is not null
    group by a.norm_event
  )
  select jsonb_build_object(
    'total_leads', (select count(*) from eligible),
    'status_counts', jsonb_build_object(
      'all', (select count(*) from active),
      'new_inquiry', (select count(*) from active where resolved_stage = 'new_inquiry'),
      'outreach_sent', (select count(*) from active where resolved_stage = 'outreach_sent'),
      'enrolled_in_sequence', (select count(*) from active where resolved_stage = 'enrolled_in_sequence'),
      'tour_scheduled', (select count(*) from active where resolved_stage = 'tour_scheduled'),
      'tour_completed', (select count(*) from active where resolved_stage = 'tour_completed'),
      'proposal_sent', (select count(*) from active where resolved_stage = 'proposal_sent'),
      'lost', (select count(*) from eligible where resolved_stage = 'lost')
    ),
    'event_type_counts', coalesce((
      select jsonb_agg(
        jsonb_build_array(c.norm_event, c.n)
        order by c.n desc, r.rep_inquiry desc nulls last, r.rep_created desc, r.rep_id desc
      )
      from event_counts c
      join reps r on r.norm_event = c.norm_event
    ), '[]'::jsonb)
  )
  into v_payload;

  return v_payload;
end;
$$;

revoke all on function public.query_leads_list_counts(uuid) from public;
grant execute on function public.query_leads_list_counts(uuid) to authenticated;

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
    (p_venue_id, p_template_id, 'New Inquiry',      '#B9D1C2', 0, 'inquiry',  10),
    (p_venue_id, p_template_id, 'In Workflow',      '#4F5F4F', 1, 'inquiry',  20),
    (p_venue_id, p_template_id, 'Tour Scheduled',   '#B9D1C2', 2, 'tour',     50),
    (p_venue_id, p_template_id, 'Tour Completed',   '#4F5F4F', 3, 'tour',     55),
    (p_venue_id, p_template_id, 'Custom Proposal',  '#DED6CA', 4, 'proposal', 60),
    (p_venue_id, p_template_id, 'Contract Sent',    '#B8AEA1', 5, 'proposal', 85),
    (p_venue_id, p_template_id, 'Follow-Up',        '#4F5F4F', 6, 'decision', 70),
    (p_venue_id, p_template_id, 'Booked',           '#5D6F5D', 7, 'booked',   95),
    (p_venue_id, p_template_id, 'Lost',             '#D8A7AA', 8, 'lost',      0);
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
    );
$$;

-- Prior product Standard seeds, including the previous 8-stage locked Standard.
-- Intentional Customize Pipeline edits that do not match a fingerprint stay.
create or replace function public._standard_pipeline_is_prior_product_seed(p_template_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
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
    );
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
          'Enrolled in Sequence/Workflow',
          'Proposal Sent'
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
      and s.sort_order = case l.sales_stage
        when 'new_inquiry' then 0
        when 'outreach_sent' then 1
        when 'enrolled_in_sequence' then 6
        when 'tour_scheduled' then 2
        when 'tour_completed' then 3
        when 'proposal_sent' then 4
        when 'booked' then 7
        when 'lost' then 8
        else 0
      end;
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
    and s.sort_order = case l.sales_stage
      when 'new_inquiry' then 0
      when 'outreach_sent' then 1
      when 'enrolled_in_sequence' then 6
      when 'tour_scheduled' then 2
      when 'tour_completed' then 3
      when 'proposal_sent' then 4
      when 'booked' then 7
      when 'lost' then 8
      else 0
    end;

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

create or replace function public._advance_lead_on_tour_completed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stage_id uuid;
begin
  if NEW.status = 'completed'
     and NEW.lead_id is not null
     and (TG_OP = 'INSERT' or OLD.status is distinct from 'completed') then
    update public.leads
    set sales_stage = 'tour_completed'
    where id = NEW.lead_id
      and venue_id = NEW.venue_id
      and sales_stage in (
        'new_inquiry',
        'outreach_sent',
        'enrolled_in_sequence',
        'tour_scheduled'
      );

    select s.id into v_stage_id
    from public.pipeline_templates t
    join public.pipeline_stages s
      on s.pipeline_template_id = t.id
     and s.venue_id = t.venue_id
    where t.venue_id = NEW.venue_id
      and t.is_active = true
      and s.canonical_stage = 'tour'
      and regexp_replace(lower(s.name), '[^a-z0-9]+', '', 'g') like '%complete%'
    order by t.updated_at desc, s.sort_order
    limit 1;

    if v_stage_id is not null then
      update public.leads
      set pipeline_stage_id = v_stage_id
      where id = NEW.lead_id
        and venue_id = NEW.venue_id
        and sales_stage = 'tour_completed';
    end if;
  end if;
  return NEW;
exception when others then
  raise warning '_advance_lead_on_tour_completed failed for appointment %: %', NEW.id, sqlerrm;
  return NEW;
end;
$$;

revoke all on function public._advance_lead_on_tour_completed() from public;

drop trigger if exists advance_lead_on_tour_completed on public.tour_appointments;
create trigger advance_lead_on_tour_completed
  after insert or update of status on public.tour_appointments
  for each row execute function public._advance_lead_on_tour_completed();

create or replace function public.get_venue_analytics()
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_venue_id uuid;
begin
  v_venue_id := public.current_user_venue_id();
  if v_venue_id is null then return jsonb_build_object('error', 'not_found'); end if;

  return jsonb_build_object(

    'leadFunnel', (
      with l as (
        select l2.sales_stage, l2.acquisition_source as source, l2.created_at,
               (ta.lead_id is not null) as has_tour
        from public.leads l2
        left join lateral (
          select 1 as lead_id from public.tour_appointments t where t.lead_id = l2.id limit 1
        ) ta on true
        where l2.venue_id = v_venue_id
                )
      select jsonb_build_object(
        'total',        count(*),
        'contacted',    count(*) filter (where sales_stage in ('outreach_sent','enrolled_in_sequence','tour_scheduled','tour_completed','proposal_sent','booked')),
        'toured',       count(*) filter (where sales_stage in ('tour_scheduled','tour_completed','proposal_sent','booked') or has_tour),
        'proposal',     count(*) filter (where sales_stage in ('proposal_sent','booked')),
        'booked',       count(*) filter (where sales_stage = 'booked'),
        'lost',         count(*) filter (where sales_stage = 'lost'),
        'conversionRate', case
                          when count(*) filter (where sales_stage is distinct from 'lost') > 0
                          then round(100.0 * count(*) filter (where sales_stage = 'booked')
                               / nullif(count(*) filter (where sales_stage is distinct from 'lost'), 0))
                          else 0 end,
        'bookingConversionRate', (public.canonical_conversion_funnel(null, null) ->> 'bookingConversionRate')::int,
        'bySource', (
          select coalesce(jsonb_agg(
            jsonb_build_object(
              'source',  coalesce(source, 'Unknown'),
              'total',   src_total,
              'booked',  src_booked,
              'rate',    case when src_total > 0 then round(100.0 * src_booked / src_total) else 0 end
            ) order by src_total desc
          ), '[]')
          from (
            select
              public.reporting_acquisition_key(source) as source,
              count(*) as src_total,
              count(*) filter (where sales_stage = 'booked') as src_booked
            from l
            group by 1
          ) s
        )
      )
      from l
    ),

    'events', (
      with e as (
        select id, event_date, guest_count, event_type
        from public.events
        where venue_id = v_venue_id
      )
      select jsonb_build_object(
        'total',          count(*),
        'upcoming',       count(*) filter (where event_date >= current_date),
        'thisMonth',      count(*) filter (where event_date >= date_trunc('month', current_date)
                            and event_date < date_trunc('month', current_date) + interval '1 month'),
        'nextMonth',      count(*) filter (where event_date >= date_trunc('month', current_date) + interval '1 month'
                            and event_date < date_trunc('month', current_date) + interval '2 months'),
        'avgGuestCount',  coalesce(round(avg(guest_count) filter (where guest_count is not null and guest_count > 0)), 0),
        'byMonth', (
          select coalesce(jsonb_agg(
            jsonb_build_object(
              'month', to_char(mo, 'YYYY-MM'),
              'label', to_char(mo, 'Mon YYYY'),
              'count', cnt
            ) order by mo
          ), '[]')
          from (
            select date_trunc('month', event_date) as mo, count(*) as cnt
            from e
            where event_date >= date_trunc('month', current_date)
              and event_date < date_trunc('month', current_date) + interval '12 months'
            group by mo
          ) m
        )
      )
      from e
    ),

    'payments', (
      select jsonb_build_object(
        'totalOutstanding', coalesce(sum(i.balance_due) filter (where i.status not in ('paid','cancelled') and i.balance_due > 0), 0),
        'totalOverdue',     coalesce((
          select sum(pli.amount) from public.payment_line_items pli
          join public.payment_schedules ps on ps.id = pli.schedule_id and ps.venue_id = v_venue_id
          where pli.status = 'overdue'
        ), 0),
        'overdueCount',     coalesce((
          select count(distinct ps.event_id) from public.payment_line_items pli
          join public.payment_schedules ps on ps.id = pli.schedule_id and ps.venue_id = v_venue_id
          where pli.status = 'overdue'
        ), 0),
        'totalBilled',      coalesce(sum(i.total) filter (where i.status not in ('cancelled')), 0),
        'totalCollected',   coalesce(sum(i.total - i.balance_due) filter (where i.status not in ('cancelled')), 0),
        'totalCollectedCanonical', public.canonical_payments_collected(),
        'completionRate',   case
                            when sum(i.total) filter (where i.status not in ('cancelled')) > 0
                            then round(100.0
                                 * sum(i.total - i.balance_due) filter (where i.status not in ('cancelled'))
                                 / sum(i.total) filter (where i.status not in ('cancelled')))
                            else 0 end
      )
      from public.invoices i
      where i.venue_id = v_venue_id
    ),

    'featureAdoption', (
      with active_events as (
        select e.id as event_id, e.client_id
        from public.events e
        where e.venue_id = v_venue_id
          and e.event_date >= current_date
          and e.event_date <= current_date + interval '18 months'
      ),
      n as (select count(*) as total from active_events)
      select jsonb_build_object(
        'totalActiveEvents', n.total,
        'websitePublished',  (select count(distinct cw.client_id)  from public.couple_websites cw       join active_events ae on ae.client_id = cw.client_id       where cw.is_published = true),
        'websiteStarted',    (select count(distinct cw.client_id)  from public.couple_websites cw       join active_events ae on ae.client_id = cw.client_id),
        'budgetConfigured',  (select count(distinct cb.event_id)   from public.couple_budgets cb        join active_events ae on ae.event_id = cb.event_id          where cb.total_budget > 0),
        'seatingStarted',    (select count(distinct cg.client_id) from public.guest_seat_assignments gsa join public.couple_guests cg on cg.id = gsa.guest_id join active_events ae on ae.client_id = cg.client_id),
        'vendorsLinked',     (select count(distinct eva.event_id)  from public.event_vendor_assignments eva     join active_events ae on ae.event_id = eva.event_id  where eva.venue_id = v_venue_id),
        'documentsUploaded', (select count(distinct d.client_id)   from public.documents d              join active_events ae on ae.client_id = d.client_id         where d.venue_id = v_venue_id),
        'playbooksActive',   (select count(distinct et.event_id)   from public.event_tasks et           join active_events ae on ae.event_id = et.event_id          where et.venue_id = v_venue_id),
        'guestsAdded',       (select count(distinct cg.client_id)  from public.couple_guests cg        join active_events ae on ae.client_id = cg.client_id         where cg.venue_id = v_venue_id)
      )
      from n
    ),

    'coupleEngagement', (
      with active_events as (
        select e.id as event_id, e.client_id
        from public.events e
        where e.venue_id = v_venue_id
          and e.event_date >= current_date
          and e.event_date <= current_date + interval '18 months'
      ),
      n as (select count(*) as total from active_events)
      select jsonb_build_object(
        'totalActiveClients', n.total,
        'portalAdoption', (
          select case when n.total > 0
            then round(100.0 * count(distinct cps.client_id) / n.total)
            else 0 end
          from public.client_portal_sessions cps
          where cps.venue_id = v_venue_id
            and cps.client_id in (select client_id from active_events)
        ),
        'activeThisWeek', (
          select count(distinct cps.client_id)
          from public.client_portal_sessions cps
          where cps.venue_id = v_venue_id
            and cps.last_accessed_at >= now() - interval '7 days'
            and cps.client_id in (select client_id from active_events)
        ),
        'rsvpCompletionAvg', (
          select coalesce(round(avg(
            case when guest_total > 0 then responded::numeric / guest_total * 100 else 0 end
          )), 0)
          from (
            select
              ae.client_id,
              count(*) as guest_total,
              count(*) filter (where cg.rsvp_status <> 'pending') as responded
            from public.couple_guests cg
            join active_events ae on ae.client_id = cg.client_id
            where cg.venue_id = v_venue_id
            group by ae.client_id
            having count(*) > 0
          ) r
        )
      )
      from n
    )

  );
end;
$fn$;

grant execute on function public.get_venue_analytics() to authenticated;

-- Upgrade untouched Standard pipelines. Customized pipelines are left alone.
-- Existing tour_scheduled leads stay Tour Scheduled.
do $$
declare
  v_id uuid;
begin
  for v_id in select id from public.venues loop
    perform public.ensure_standard_sales_pipeline(v_id);
  end loop;
end $$;

notify pgrst, 'reload schema';
