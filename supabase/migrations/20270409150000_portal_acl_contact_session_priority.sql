-- Contact portal sessions may still carry a host client_id (NOT NULL schema).
-- Authorize as the contact when contact_id is present — never inherit couple ACL.

create or replace function public.portal_session_may_access_conversation(
  p_token text,
  p_conversation_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_client_id uuid;
  v_contact_id uuid;
  v_venue_id uuid;
  v_relationship_id uuid;
  v_kind text;
  v_audience text;
  v_convo_rel uuid;
begin
  select cps.client_id, cps.contact_id, cps.venue_id
  into v_client_id, v_contact_id, v_venue_id
  from public.client_portal_sessions cps
  where cps.access_token = p_token
    and (cps.expires_at is null or cps.expires_at > now())
  limit 1;

  if v_client_id is null and v_contact_id is null then
    return false;
  end if;

  select conversation_kind, audience_mode, relationship_id, venue_id
  into v_kind, v_audience, v_convo_rel, v_venue_id
  from public.conversations
  where id = p_conversation_id;

  if v_kind is null or v_kind <> 'venue_couple' then
    return false;
  end if;

  if v_contact_id is not null then
    select cl.relationship_id into v_relationship_id
    from public.client_contacts cc
    join public.clients cl on cl.id = cc.client_id
    where cc.id = v_contact_id
    limit 1;
  else
    v_relationship_id := public.resolve_relationship_id_for_client(v_client_id);
  end if;

  if v_relationship_id is null or v_convo_rel is distinct from v_relationship_id then
    return false;
  end if;

  -- Contact-present sessions authorize as that contact only.
  if v_contact_id is not null then
    if v_audience = 'relationship_shared' then
      return false;
    end if;
    return exists (
      select 1 from public.conversation_participants cp
      where cp.conversation_id = p_conversation_id
        and cp.removed_at is null
        and cp.participant_type = 'contact'
        and cp.participant_id = v_contact_id
    );
  end if;

  if v_audience = 'relationship_shared' then
    if exists (
      select 1 from public.conversation_participants cp
      where cp.conversation_id = p_conversation_id
        and cp.removed_at is null
        and cp.participant_type = 'lead_or_client'
        and cp.participant_id = v_client_id
    ) then
      return true;
    end if;
    if v_client_id is not null and not exists (
      select 1 from public.conversation_participants cp
      where cp.conversation_id = p_conversation_id
        and cp.removed_at is null
        and cp.participant_type in ('lead_or_client', 'contact')
    ) then
      return true;
    end if;
    return false;
  end if;

  if v_client_id is not null and exists (
    select 1 from public.conversation_participants cp
    where cp.conversation_id = p_conversation_id
      and cp.removed_at is null
      and cp.participant_type = 'lead_or_client'
      and cp.participant_id = v_client_id
  ) then
    return true;
  end if;

  return false;
end;
$$;

revoke all on function public.portal_session_may_access_conversation(text, uuid) from public;
grant execute on function public.portal_session_may_access_conversation(text, uuid) to anon, authenticated;

-- Prefer contact actor for start_fresh / last_read when contact_id is present.
create or replace function public.get_portal_conversation(
  p_token text,
  p_mark_read boolean default true,
  p_conversation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_id uuid;
  v_contact_id uuid;
  v_relationship_id uuid;
  v_conversation_id uuid;
  v_audience text;
  v_actor_client uuid;
  v_actor_contact uuid;
begin
  select cps.client_id, cps.contact_id
  into v_client_id, v_contact_id
  from public.client_portal_sessions cps
  where cps.access_token = p_token
    and (cps.expires_at is null or cps.expires_at > now())
  limit 1;

  if v_client_id is null and v_contact_id is null then
    return '{"error":"invalid_token"}'::jsonb;
  end if;

  -- Contact-present sessions act as the contact only.
  if v_contact_id is not null then
    v_actor_contact := v_contact_id;
    v_actor_client := null;
  else
    v_actor_client := v_client_id;
    v_actor_contact := null;
  end if;

  if p_conversation_id is not null then
    v_conversation_id := p_conversation_id;
  else
    if v_actor_client is null then
      return '{"error":"conversation_required"}'::jsonb;
    end if;
    v_relationship_id := public.resolve_relationship_id_for_client(v_actor_client);
    if v_relationship_id is null then
      return '{"error":"no_relationship"}'::jsonb;
    end if;
    select id into v_conversation_id
    from public.conversations
    where relationship_id = v_relationship_id
      and conversation_kind = 'venue_couple'
      and audience_mode = 'relationship_shared'
    limit 1;
  end if;

  if v_conversation_id is null then
    return '{"error":"no_conversation"}'::jsonb;
  end if;

  if not public.portal_session_may_access_conversation(p_token, v_conversation_id) then
    return '{"error":"forbidden"}'::jsonb;
  end if;

  select audience_mode into v_audience
  from public.conversations
  where id = v_conversation_id;

  if coalesce(p_mark_read, true) then
    if v_audience = 'selected_participants' then
      update public.conversation_participants
      set last_read_at = now()
      where conversation_id = v_conversation_id
        and removed_at is null
        and (
          (v_actor_client is not null
            and participant_type = 'lead_or_client'
            and participant_id = v_actor_client)
          or
          (v_actor_contact is not null
            and participant_type = 'contact'
            and participant_id = v_actor_contact)
        );
    else
      update public.conversation_messages set contact_read_at = now()
      where conversation_id = v_conversation_id
        and sender_type in ('venue_staff', 'system')
        and contact_read_at is null
        and channel not in ('internal_note', 'phone_log', 'voicemail', 'push');

      update public.conversations set contact_unread = 0 where id = v_conversation_id;
    end if;
  end if;

  return (
    select jsonb_build_object(
      'conversation_id', v_conversation_id,
      'audience_mode', c.audience_mode,
      'title', c.title,
      'messages', coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'id', cm.id, 'sender_type', cm.sender_type, 'channel', cm.channel,
              'body', cm.body,
              'sent_at', cm.sent_at, 'contact_read_at', cm.contact_read_at,
              'venue_read_at', cm.venue_read_at,
              'attachments', coalesce(
                (select jsonb_agg(jsonb_build_object(
                    'id', a.id, 'fileUrl', a.file_url, 'fileName', a.file_name,
                    'fileSize', a.file_size, 'mimeType', a.mime_type
                  ) order by a.created_at)
                 from public.conversation_message_attachments a
                 where a.message_id = cm.id),
                '[]'::jsonb
              )
            )
            order by cm.sent_at asc
          )
          from public.conversation_messages cm
          where cm.conversation_id = v_conversation_id
            and cm.channel not in ('internal_note', 'phone_log', 'voicemail', 'push')
            and (
              not exists (
                select 1
                from public.conversation_participants cp
                where cp.conversation_id = v_conversation_id
                  and cp.removed_at is null
                  and cp.history_access = 'start_fresh'
                  and (
                    (v_actor_client is not null
                      and cp.participant_type = 'lead_or_client'
                      and cp.participant_id = v_actor_client)
                    or
                    (v_actor_contact is not null
                      and cp.participant_type = 'contact'
                      and cp.participant_id = v_actor_contact)
                  )
                  and cm.sent_at < cp.created_at
              )
            )
        ),
        '[]'::jsonb
      )
    )
    from public.conversations c
    where c.id = v_conversation_id
  );
end;
$$;

grant execute on function public.get_portal_conversation(text, boolean, uuid) to anon, authenticated;
