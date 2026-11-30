-- Fix relationship→conversation provision after audience_mode unique index change.
-- Old ON CONFLICT (relationship_id) WHERE venue_couple no longer matches
-- conversations_relationship_shared_uniq (requires audience_mode = relationship_shared).

create or replace function public.provision_conversation_for_relationship()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead_id uuid;
  v_client_id uuid;
  v_owner text;
begin
  select l.id into v_lead_id
  from public.leads l
  where l.relationship_id = new.id and l.venue_id = new.venue_id
  order by l.created_at desc
  limit 1;

  select cl.id into v_client_id
  from public.clients cl
  where cl.relationship_id = new.id and cl.venue_id = new.venue_id
  order by cl.created_at desc
  limit 1;

  if v_lead_id is not null then
    v_owner := 'lead';
  elsif v_client_id is not null then
    v_owner := 'client';
  else
    v_owner := 'lead';
  end if;

  insert into public.conversations (
    venue_id, relationship_id, conversation_kind, audience_mode,
    inbox_owner_kind, inbox_owner_lead_id, inbox_owner_client_id
  )
  values (
    new.venue_id, new.id, 'venue_couple', 'relationship_shared',
    v_owner,
    case when v_owner = 'lead' then v_lead_id else null end,
    case when v_owner = 'client' then v_client_id else null end
  )
  on conflict (relationship_id)
    where relationship_id is not null
      and conversation_kind = 'venue_couple'
      and audience_mode = 'relationship_shared'
  do nothing;

  return new;
end;
$$;
