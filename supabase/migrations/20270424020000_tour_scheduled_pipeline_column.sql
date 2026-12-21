-- When a scheduled tour is inserted, place the lead on Tour Scheduled
-- in both sales_stage and the active venue board column.
-- Forward-only: Proposal Sent, Booked, Lost, and later stages stay put.
-- Customized pipelines are not rewritten. Existing leads are not backfilled.

create or replace function public._advance_lead_on_tour_scheduled()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stage_id uuid;
  v_sales_stage text;
  v_pipeline_stage_id uuid;
  v_stored_canonical text;
  v_stored_name text;
begin
  if NEW.status = 'scheduled' and NEW.lead_id is not null then
    update public.leads
    set sales_stage = 'tour_scheduled'
    where id = NEW.lead_id
      and venue_id = NEW.venue_id
      and sales_stage in ('new_inquiry', 'outreach_sent', 'enrolled_in_sequence');

    select l.sales_stage, l.pipeline_stage_id
      into v_sales_stage, v_pipeline_stage_id
    from public.leads l
    where l.id = NEW.lead_id
      and l.venue_id = NEW.venue_id;

    if v_sales_stage is distinct from 'tour_scheduled' then
      return NEW;
    end if;

    select s.id into v_stage_id
    from public.pipeline_templates t
    join public.pipeline_stages s
      on s.pipeline_template_id = t.id
     and s.venue_id = t.venue_id
    where t.venue_id = NEW.venue_id
      and t.is_active = true
      and s.canonical_stage = 'tour'
    order by
      case
        when regexp_replace(lower(s.name), '[^a-z0-9]+', '', 'g') like '%scheduled%' then 0
        when regexp_replace(lower(s.name), '[^a-z0-9]+', '', 'g') = 'tour' then 1
        when regexp_replace(lower(s.name), '[^a-z0-9]+', '', 'g') not like '%complete%' then 2
        else 3
      end,
      t.updated_at desc,
      s.sort_order
    limit 1;

    if v_stage_id is null or v_pipeline_stage_id is not distinct from v_stage_id then
      return NEW;
    end if;

    if v_pipeline_stage_id is not null then
      select s.canonical_stage, s.name
        into v_stored_canonical, v_stored_name
      from public.pipeline_stages s
      join public.pipeline_templates t
        on t.id = s.pipeline_template_id
       and t.venue_id = s.venue_id
      where s.id = v_pipeline_stage_id
        and s.venue_id = NEW.venue_id
        and t.is_active = true;

      if v_stored_canonical = 'tour'
         and regexp_replace(lower(coalesce(v_stored_name, '')), '[^a-z0-9]+', '', 'g') not like '%complete%' then
        return NEW;
      end if;
    end if;

    update public.leads
    set pipeline_stage_id = v_stage_id
    where id = NEW.lead_id
      and venue_id = NEW.venue_id
      and sales_stage = 'tour_scheduled';
  end if;
  return NEW;
exception when others then
  raise warning '_advance_lead_on_tour_scheduled failed for appointment %: %', NEW.id, sqlerrm;
  return NEW;
end;
$$;

revoke all on function public._advance_lead_on_tour_scheduled() from public;

drop trigger if exists advance_lead_on_tour_scheduled on public.tour_appointments;
create trigger advance_lead_on_tour_scheduled
  after insert on public.tour_appointments
  for each row execute function public._advance_lead_on_tour_scheduled();

notify pgrst, 'reload schema';
