-- Accidental booking undo. Booking is a real occupancy decision, so leaving
-- Booked cannot be a pipeline-label change. This restores the previous sales
-- stage, releases the date, returns the preparing workspace, and keeps
-- documents, contracts, payments, and history. Cancel remains the path for a
-- booking that actually fell through.

alter table public.leads
  add column if not exists pre_booking_sales_stage text,
  add column if not exists pre_booking_pipeline_stage_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'leads_pre_booking_pipeline_stage_id_fkey'
      and conrelid = 'public.leads'::regclass
  ) then
    alter table public.leads
      add constraint leads_pre_booking_pipeline_stage_id_fkey
      foreign key (pre_booking_pipeline_stage_id)
      references public.pipeline_stages (id)
      on delete set null;
  end if;
end $$;

comment on column public.leads.pre_booking_sales_stage is
  'Sales stage immediately before the latest Booked transition. Used only to undo an accidental booking.';
comment on column public.leads.pre_booking_pipeline_stage_id is
  'Pipeline column immediately before the latest Booked transition. Used only to undo an accidental booking.';

create or replace function public.leads_snapshot_pre_booking_stage()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if NEW.sales_stage is not distinct from 'booked'
     and OLD.sales_stage is distinct from 'booked' then
    if OLD.sales_stage in (
      'new_inquiry',
      'outreach_sent',
      'enrolled_in_sequence',
      'tour_scheduled',
      'tour_completed',
      'proposal_sent'
    ) then
      NEW.pre_booking_sales_stage := OLD.sales_stage;
      NEW.pre_booking_pipeline_stage_id := OLD.pipeline_stage_id;
    else
      NEW.pre_booking_sales_stage := null;
      NEW.pre_booking_pipeline_stage_id := null;
    end if;
  end if;
  return NEW;
end;
$$;

drop trigger if exists leads_snapshot_pre_booking_stage on public.leads;
create trigger leads_snapshot_pre_booking_stage
  before update of sales_stage on public.leads
  for each row
  execute function public.leads_snapshot_pre_booking_stage();

-- Existing booked leads: recover the previous sales stage from booking history
-- when that history was recorded. Pipeline column restore still needs staff
-- choice only when neither the snapshot nor a matching column exists.
update public.leads l
  set pre_booking_sales_stage = history.previous_sales_stage
from (
  select distinct on (e.lead_id)
    e.lead_id,
    e.previous_sales_stage
  from public.lifecycle_booking_events e
  where e.lead_id is not null
    and e.previous_sales_stage in (
      'new_inquiry',
      'outreach_sent',
      'enrolled_in_sequence',
      'tour_scheduled',
      'tour_completed',
      'proposal_sent'
    )
  order by e.lead_id, e.occurred_at desc nulls last, e.created_at desc
) history
where l.id = history.lead_id
  and l.sales_stage = 'booked'
  and l.pre_booking_sales_stage is null;

create or replace function public.undo_accidental_booking(
  p_venue_id uuid,
  p_lead_id uuid,
  p_return_sales_stage text default null,
  p_return_pipeline_stage_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead public.leads%rowtype;
  v_client public.clients%rowtype;
  v_event public.events%rowtype;
  v_return_stage text;
  v_return_pipeline uuid;
  v_hold record;
begin
  if auth.role() is distinct from 'service_role' and not exists (
    select 1 from public.venue_users vu
    where vu.venue_id = p_venue_id and vu.user_id = auth.uid() and vu.is_active
  ) then
    return jsonb_build_object('ok', false, 'message', 'Not allowed.');
  end if;

  select * into v_lead
  from public.leads
  where id = p_lead_id and venue_id = p_venue_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'Lead not found.');
  end if;
  if v_lead.sales_stage is distinct from 'booked' then
    return jsonb_build_object('ok', false, 'message', 'This lead is not currently Booked.');
  end if;

  select * into v_client
  from public.clients
  where lead_id = p_lead_id and venue_id = p_venue_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'message', 'There is no client linked to this inquiry.');
  end if;
  if v_client.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'message', 'This booking was cancelled. Undo is only for an accidental booking.');
  end if;

  select * into v_event
  from public.events
  where venue_id = p_venue_id
    and client_id = v_client.id
    and booked_at is not null
    and status <> 'cancelled'
  order by created_at
  limit 1
  for update;

  v_return_stage := nullif(btrim(coalesce(p_return_sales_stage, '')), '');
  if v_return_stage is null then
    v_return_stage := v_lead.pre_booking_sales_stage;
  end if;
  if v_return_stage is null or v_return_stage not in (
    'new_inquiry',
    'outreach_sent',
    'enrolled_in_sequence',
    'tour_scheduled',
    'tour_completed',
    'proposal_sent'
  ) then
    return jsonb_build_object(
      'ok', false,
      'needs_return_stage', true,
      'message', 'Choose the sales stage this lead should return to.'
    );
  end if;

  v_return_pipeline := p_return_pipeline_stage_id;
  if v_return_pipeline is null then
    v_return_pipeline := v_lead.pre_booking_pipeline_stage_id;
  end if;
  if v_return_pipeline is not null and not exists (
    select 1
    from public.pipeline_stages ps
    join public.pipeline_templates pt
      on pt.id = ps.pipeline_template_id
    where ps.id = v_return_pipeline
      and ps.venue_id = p_venue_id
      and pt.venue_id = p_venue_id
      and pt.is_active = true
      and ps.canonical_stage = v_return_stage
  ) then
    v_return_pipeline := null;
  end if;
  if v_return_pipeline is null then
    select ps.id into v_return_pipeline
    from public.pipeline_stages ps
    join public.pipeline_templates pt
      on pt.id = ps.pipeline_template_id
    where ps.venue_id = p_venue_id
      and pt.venue_id = p_venue_id
      and pt.is_active = true
      and ps.canonical_stage = v_return_stage
    order by pt.updated_at desc, ps.sort_order, ps.id
    limit 1;
  end if;

  if v_event.id is not null then
    -- Confirmed events occupy even without booked_at, so occupancy has to
    -- leave confirmed as well as clear the booked stamp.
    update public.events
      set status = 'draft',
          booked_at = null,
          booking_celebration_pending = false,
          original_booked_on = case
            when original_booking_provenance = 'htc' then null
            else original_booked_on
          end,
          original_booking_provenance = case
            when original_booking_provenance = 'htc' then null
            else original_booking_provenance
          end
    where id = v_event.id and venue_id = p_venue_id;

    -- Return preparing-workspace records to the client. Keep the files.
    update public.event_tasks
      set event_id = null
    where venue_id = p_venue_id and client_id = v_client.id and event_id = v_event.id;

    update public.event_playbook_applications
      set event_id = null
    where venue_id = p_venue_id and client_id = v_client.id and event_id = v_event.id;

    update public.timeline_sections
      set event_id = null
    where venue_id = p_venue_id and client_id = v_client.id and event_id = v_event.id;

    update public.timeline_entries
      set event_id = null
    where venue_id = p_venue_id and client_id = v_client.id and event_id = v_event.id;

    update public.floor_plans
      set event_id = null
    where venue_id = p_venue_id and client_id = v_client.id and event_id = v_event.id;

    update public.event_orders
      set event_id = null
    where venue_id = p_venue_id and client_id = v_client.id and event_id = v_event.id;

    update public.event_vendor_assignments
      set event_id = null
    where venue_id = p_venue_id and client_id = v_client.id and event_id = v_event.id;

    update public.invoices
      set event_id = null
    where venue_id = p_venue_id and client_id = v_client.id and event_id = v_event.id;

    update public.contracts
      set event_id = null
    where venue_id = p_venue_id and client_id = v_client.id and event_id = v_event.id;

    update public.payment_schedules
      set event_id = null
    where venue_id = p_venue_id and client_id = v_client.id and event_id = v_event.id;

    update public.documents
      set lead_id = null,
          client_id = v_client.id,
          event_id = null
    where venue_id = p_venue_id
      and event_id = v_event.id
      and vendor_id is null;

    -- Restore holds this booking converted, when they have not expired and
    -- this lead does not already have an active hold on that date.
    for v_hold in
      select h.id
      from public.date_holds h
      where h.venue_id = p_venue_id
        and h.lead_id = p_lead_id
        and h.status = 'converted'
        and (h.expires_at is null or h.expires_at > now())
        and v_event.event_date is not null
        and h.hold_date >= v_event.event_date
        and h.hold_date <= coalesce(v_event.event_end_date, v_event.event_date)
        and not exists (
          select 1
          from public.date_holds active
          where active.venue_id = p_venue_id
            and active.lead_id = p_lead_id
            and active.status = 'active'
            and active.hold_date = h.hold_date
        )
    loop
      begin
        update public.date_holds
          set status = 'active'
        where id = v_hold.id and venue_id = p_venue_id;
      exception when others then
        null;
      end;
    end loop;
  end if;

  update public.clients
    set status = 'booking',
        lifecycle_booked_at = null,
        lifecycle_booking_origin = null
  where id = v_client.id and venue_id = p_venue_id;

  update public.leads
    set sales_stage = v_return_stage,
        pipeline_stage_id = v_return_pipeline,
        first_booked_at = null,
        pre_booking_sales_stage = null,
        pre_booking_pipeline_stage_id = null,
        lost_reason = null,
        lost_reason_detail = null,
        lost_at = null
  where id = p_lead_id and venue_id = p_venue_id;

  return jsonb_build_object(
    'ok', true,
    'lead_id', p_lead_id,
    'client_id', v_client.id,
    'event_id', v_event.id,
    'sales_stage', v_return_stage,
    'pipeline_stage_id', v_return_pipeline
  );
end;
$$;

revoke all on function public.undo_accidental_booking(uuid, uuid, text, uuid) from public;
grant execute on function public.undo_accidental_booking(uuid, uuid, text, uuid) to authenticated, service_role;

comment on function public.undo_accidental_booking(uuid, uuid, text, uuid) is
  'Undo an accidental Booked transition: restore the previous sales stage, release occupancy, return the preparing workspace, restore unexpired converted holds, and keep documents, contracts, payments, and history. Does not cancel the relationship and does not send a message.';

notify pgrst, 'reload schema';
