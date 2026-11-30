-- Private / selected-participant conversations (founder-approved architecture)
-- Portal membership ≠ conversation access. Explicit participants are SoT for clients.
-- Historical venue_couple threads become relationship_shared; no invented audiences.

-- ── Columns ──────────────────────────────────────────────────────────────────

alter table public.conversations
  add column if not exists audience_mode text,
  add column if not exists title text,
  add column if not exists created_by_staff_id uuid references public.venue_staff(id) on delete set null,
  add column if not exists history_shared_at timestamptz;

update public.conversations
set audience_mode = 'relationship_shared'
where audience_mode is null
  and conversation_kind = 'venue_couple';

update public.conversations
set audience_mode = coalesce(audience_mode, 'relationship_shared')
where audience_mode is null;

alter table public.conversations
  alter column audience_mode set default 'relationship_shared',
  alter column audience_mode set not null;

alter table public.conversations
  drop constraint if exists conversations_audience_mode_check;

alter table public.conversations
  add constraint conversations_audience_mode_check
  check (audience_mode in ('relationship_shared', 'selected_participants'));

-- One shared venue_couple thread per relationship; unlimited selected threads.
drop index if exists public.conversations_relationship_uniq;

create unique index conversations_relationship_shared_uniq
  on public.conversations (relationship_id)
  where relationship_id is not null
    and conversation_kind = 'venue_couple'
    and audience_mode = 'relationship_shared';

create index if not exists conversations_relationship_audience_idx
  on public.conversations (relationship_id, audience_mode, last_message_at desc nulls last)
  where relationship_id is not null and conversation_kind = 'venue_couple';

-- Participants: soft-remove + history policy + per-actor portal read cursor
alter table public.conversation_participants
  add column if not exists removed_at timestamptz,
  add column if not exists added_by_staff_id uuid references public.venue_staff(id) on delete set null,
  add column if not exists history_access text,
  add column if not exists last_read_at timestamptz;

update public.conversation_participants
set history_access = coalesce(history_access, 'from_add')
where history_access is null;

alter table public.conversation_participants
  drop constraint if exists conversation_participants_history_access_check;

alter table public.conversation_participants
  add constraint conversation_participants_history_access_check
  check (history_access is null or history_access in ('from_add', 'shared_history', 'start_fresh'));

create index if not exists conversation_participants_active_actor_idx
  on public.conversation_participants (participant_type, participant_id)
  where removed_at is null;

-- ── Conservative couple participant backfill (shared threads only) ───────────
-- Uses clients / leads linked to the relationship. Does not invent contacts
-- from partner_email text fields. Does not create selected threads.

insert into public.conversation_participants (
  conversation_id, venue_id, participant_type, participant_id, history_access
)
select c.id, c.venue_id, 'lead_or_client', cl.id, 'from_add'
from public.conversations c
join public.clients cl on cl.relationship_id = c.relationship_id
where c.conversation_kind = 'venue_couple'
  and c.audience_mode = 'relationship_shared'
  and c.relationship_id is not null
on conflict (conversation_id, participant_type, participant_id) do nothing;

insert into public.conversation_participants (
  conversation_id, venue_id, participant_type, participant_id, history_access
)
select c.id, c.venue_id, 'lead_or_client', l.id, 'from_add'
from public.conversations c
join public.leads l on l.relationship_id = c.relationship_id
where c.conversation_kind = 'venue_couple'
  and c.audience_mode = 'relationship_shared'
  and c.relationship_id is not null
  and not exists (
    select 1 from public.clients cl
    where cl.relationship_id = c.relationship_id
      and lower(coalesce(cl.email, '')) = lower(coalesce(l.email, ''))
      and coalesce(cl.email, '') <> ''
  )
on conflict (conversation_id, participant_type, participant_id) do nothing;

-- ── Portal access helper ─────────────────────────────────────────────────────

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

  if v_client_id is not null then
    v_relationship_id := public.resolve_relationship_id_for_client(v_client_id);
  else
    select cl.relationship_id into v_relationship_id
    from public.client_contacts cc
    join public.clients cl on cl.id = cc.client_id
    where cc.id = v_contact_id
    limit 1;
  end if;

  if v_relationship_id is null or v_convo_rel is distinct from v_relationship_id then
    return false;
  end if;

  -- Shared: primary couple client only (not contacts), via participant row or
  -- legacy fallback when participant rows missing for this client.
  if v_audience = 'relationship_shared' then
    if v_contact_id is not null and v_client_id is null then
      return false; -- contacts never auto-join shared
    end if;
    if exists (
      select 1 from public.conversation_participants cp
      where cp.conversation_id = p_conversation_id
        and cp.removed_at is null
        and cp.participant_type = 'lead_or_client'
        and cp.participant_id = v_client_id
    ) then
      return true;
    end if;
    -- Conservative legacy: if shared has no client participant rows yet, allow
    -- the relationship's client (pre-backfill safety). Never for contacts.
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

  -- Selected: explicit active participant only
  if v_client_id is not null and exists (
    select 1 from public.conversation_participants cp
    where cp.conversation_id = p_conversation_id
      and cp.removed_at is null
      and cp.participant_type = 'lead_or_client'
      and cp.participant_id = v_client_id
  ) then
    return true;
  end if;

  if v_contact_id is not null and exists (
    select 1 from public.conversation_participants cp
    where cp.conversation_id = p_conversation_id
      and cp.removed_at is null
      and cp.participant_type = 'contact'
      and cp.participant_id = v_contact_id
  ) then
    return true;
  end if;

  return false;
end;
$$;

revoke all on function public.portal_session_may_access_conversation(text, uuid) from public;
grant execute on function public.portal_session_may_access_conversation(text, uuid) to anon, authenticated;

-- ── List authorized portal conversations ─────────────────────────────────────

create or replace function public.list_portal_conversations(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_id uuid;
  v_contact_id uuid;
  v_relationship_id uuid;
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

  if v_client_id is not null then
    v_relationship_id := public.resolve_relationship_id_for_client(v_client_id);
  else
    select cl.relationship_id into v_relationship_id
    from public.client_contacts cc
    join public.clients cl on cl.id = cc.client_id
    where cc.id = v_contact_id
    limit 1;
  end if;

  if v_relationship_id is null then
    return '{"error":"no_relationship"}'::jsonb;
  end if;

  return (
    select jsonb_build_object(
      'conversations', coalesce(
        (
          select coalesce(jsonb_agg(to_jsonb(x) order by x.sort_at desc nulls last), '[]'::jsonb)
          from (
            select
              c.id as conversation_id,
              c.audience_mode,
              c.title,
              case
                when c.audience_mode = 'selected_participants' then (
                  select coalesce(count(*)::int, 0)
                  from public.conversation_messages cm
                  where cm.conversation_id = c.id
                    and cm.sender_type in ('venue_staff', 'system')
                    and cm.channel not in ('internal_note', 'phone_log', 'voicemail', 'push')
                    and cm.sent_at > coalesce((
                      select cp.last_read_at
                      from public.conversation_participants cp
                      where cp.conversation_id = c.id
                        and cp.removed_at is null
                        and (
                          (v_client_id is not null
                            and cp.participant_type = 'lead_or_client'
                            and cp.participant_id = v_client_id)
                          or
                          (v_contact_id is not null
                            and cp.participant_type = 'contact'
                            and cp.participant_id = v_contact_id)
                        )
                      limit 1
                    ), '-infinity'::timestamptz)
                    and not exists (
                      select 1
                      from public.conversation_participants cp
                      where cp.conversation_id = c.id
                        and cp.removed_at is null
                        and cp.history_access = 'start_fresh'
                        and (
                          (v_client_id is not null
                            and cp.participant_type = 'lead_or_client'
                            and cp.participant_id = v_client_id)
                          or
                          (v_contact_id is not null
                            and cp.participant_type = 'contact'
                            and cp.participant_id = v_contact_id)
                        )
                        and cm.sent_at < cp.created_at
                    )
                )
                else c.contact_unread
              end as contact_unread,
              c.last_message_at as sort_at,
              (
                select cm.body from public.conversation_messages cm
                where cm.conversation_id = c.id
                  and cm.channel not in ('internal_note', 'phone_log', 'voicemail', 'push')
                  and not exists (
                    select 1
                    from public.conversation_participants cp
                    where cp.conversation_id = c.id
                      and cp.removed_at is null
                      and cp.history_access = 'start_fresh'
                      and (
                        (v_client_id is not null
                          and cp.participant_type = 'lead_or_client'
                          and cp.participant_id = v_client_id)
                        or
                        (v_contact_id is not null
                          and cp.participant_type = 'contact'
                          and cp.participant_id = v_contact_id)
                      )
                      and cm.sent_at < cp.created_at
                  )
                order by cm.sent_at desc
                limit 1
              ) as latest_body
            from public.conversations c
            where c.relationship_id = v_relationship_id
              and c.conversation_kind = 'venue_couple'
              and public.portal_session_may_access_conversation(p_token, c.id)
          ) x
        ),
        '[]'::jsonb
      )
    )
  );
end;
$$;

grant execute on function public.list_portal_conversations(text) to anon, authenticated;

-- ── get_portal_conversation: optional conversation id + ACL ──────────────────

drop function if exists public.get_portal_conversation(text);
drop function if exists public.get_portal_conversation(text, boolean);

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
begin
  select cps.client_id, cps.contact_id
  into v_client_id, v_contact_id
  from public.client_portal_sessions cps
  where cps.access_token = p_token
    and (cps.expires_at is null or cps.expires_at > now())
  limit 1;

  -- Contact-only sessions are valid; client_id may be null.
  if v_client_id is null and v_contact_id is null then
    return '{"error":"invalid_token"}'::jsonb;
  end if;

  if p_conversation_id is not null then
    v_conversation_id := p_conversation_id;
  else
    -- Default: shared thread for couple clients only
    if v_client_id is null then
      return '{"error":"conversation_required"}'::jsonb;
    end if;
    v_relationship_id := public.resolve_relationship_id_for_client(v_client_id);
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
      -- Per-participant cursor only — never clear shared contact_unread /
      -- contact_read_at for other independently authorized participants.
      update public.conversation_participants
      set last_read_at = now()
      where conversation_id = v_conversation_id
        and removed_at is null
        and (
          (v_client_id is not null
            and participant_type = 'lead_or_client'
            and participant_id = v_client_id)
          or
          (v_contact_id is not null
            and participant_type = 'contact'
            and participant_id = v_contact_id)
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
              -- start_fresh: hide messages strictly before this portal actor joined.
              -- shared_history / from_add / null → full authorized thread.
              not exists (
                select 1
                from public.conversation_participants cp
                where cp.conversation_id = v_conversation_id
                  and cp.removed_at is null
                  and cp.history_access = 'start_fresh'
                  and (
                    (v_client_id is not null
                      and cp.participant_type = 'lead_or_client'
                      and cp.participant_id = v_client_id)
                    or
                    (v_contact_id is not null
                      and cp.participant_type = 'contact'
                      and cp.participant_id = v_contact_id)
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

-- Compatibility wrapper for older 2-arg callers
create or replace function public.get_portal_conversation(p_token text, p_mark_read boolean default true)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.get_portal_conversation(p_token, p_mark_read, null::uuid);
$$;

grant execute on function public.get_portal_conversation(text, boolean) to anon, authenticated;

-- ── send_portal_conversation_message: optional conversation id + ACL ─────────
-- Drop legacy 2-arg overload (Sandbox still has a pre-audience definition that
-- selects any conversation by relationship_id without audience_mode / ACL).

drop function if exists public.send_portal_conversation_message(text, text);

create or replace function public.send_portal_conversation_message(
  p_token text,
  p_body text,
  p_has_attachment boolean default false,
  p_conversation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_id  uuid;
  v_contact_id uuid;
  v_venue_id   uuid;
  v_access_level text;
  v_relationship_id uuid;
  v_conversation_id uuid;
  v_msg_id     uuid;
  v_sender_type text;
  v_sender_id uuid;
begin
  select cps.client_id, cps.contact_id, cps.venue_id, cps.access_level
  into v_client_id, v_contact_id, v_venue_id, v_access_level
  from public.client_portal_sessions cps
  where cps.access_token = p_token
    and (cps.expires_at is null or cps.expires_at > now())
  limit 1;

  if v_client_id is null and v_contact_id is null then
    return '{"ok":false,"error":"invalid_token"}'::jsonb;
  end if;

  if v_access_level = 'view_only' then
    return '{"ok":false,"error":"insufficient_access"}'::jsonb;
  end if;

  if length(trim(coalesce(p_body, ''))) = 0 and not p_has_attachment then
    return '{"ok":false,"error":"empty_body"}'::jsonb;
  end if;

  if p_conversation_id is not null then
    v_conversation_id := p_conversation_id;
  else
    if v_client_id is null then
      return '{"ok":false,"error":"conversation_required"}'::jsonb;
    end if;
    v_relationship_id := public.resolve_relationship_id_for_client(v_client_id);
    if v_relationship_id is null then
      return '{"ok":false,"error":"no_relationship"}'::jsonb;
    end if;
    select id into v_conversation_id
    from public.conversations
    where relationship_id = v_relationship_id
      and conversation_kind = 'venue_couple'
      and audience_mode = 'relationship_shared'
    limit 1;
  end if;

  if v_conversation_id is null then
    return '{"ok":false,"error":"no_conversation"}'::jsonb;
  end if;

  if not public.portal_session_may_access_conversation(p_token, v_conversation_id) then
    return '{"ok":false,"error":"forbidden"}'::jsonb;
  end if;

  if v_client_id is not null then
    v_sender_type := 'lead_or_client';
    v_sender_id := v_client_id;
  else
    v_sender_type := 'contact';
    v_sender_id := v_contact_id;
  end if;

  insert into public.conversation_messages (
    conversation_id, venue_id, sender_type, sender_id, channel, body
  )
  values (
    v_conversation_id, v_venue_id, v_sender_type, v_sender_id, 'portal',
    trim(coalesce(p_body, ''))
  )
  returning id into v_msg_id;

  return jsonb_build_object('ok', true, 'message_id', v_msg_id);
end;
$$;

grant execute on function public.send_portal_conversation_message(text, text, boolean, uuid)
  to anon, authenticated;

-- Keep 3-arg and 2-arg overloads for existing callers (shared-thread default)
create or replace function public.send_portal_conversation_message(
  p_token text,
  p_body text,
  p_has_attachment boolean default false
)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.send_portal_conversation_message(p_token, p_body, p_has_attachment, null::uuid);
$$;

grant execute on function public.send_portal_conversation_message(text, text, boolean)
  to anon, authenticated;

create or replace function public.send_portal_conversation_message(
  p_token text,
  p_body text
)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.send_portal_conversation_message(p_token, p_body, false, null::uuid);
$$;

grant execute on function public.send_portal_conversation_message(text, text)
  to anon, authenticated;

-- Attachment path: require message's conversation is authorized
create or replace function public.add_portal_conversation_message_attachment(
  p_token text,
  p_message_id uuid,
  p_file_url text,
  p_file_name text,
  p_file_size bigint default null,
  p_mime_type text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conversation_id uuid;
  v_att_id uuid;
begin
  select cm.conversation_id into v_conversation_id
  from public.conversation_messages cm
  where cm.id = p_message_id;

  if v_conversation_id is null then
    return '{"ok":false,"error":"message_not_found"}'::jsonb;
  end if;

  if not public.portal_session_may_access_conversation(p_token, v_conversation_id) then
    return '{"ok":false,"error":"forbidden"}'::jsonb;
  end if;

  insert into public.conversation_message_attachments (
    message_id, file_url, file_name, file_size, mime_type
  )
  values (p_message_id, p_file_url, p_file_name, p_file_size, p_mime_type)
  returning id into v_att_id;

  return jsonb_build_object('ok', true, 'attachment_id', v_att_id);
end;
$$;

grant execute on function public.add_portal_conversation_message_attachment(
  text, uuid, text, text, bigint, text
) to anon, authenticated;

-- ── Client-initiated private thread (selected, self only) ────────────────────

create or replace function public.create_portal_private_conversation(
  p_token text,
  p_title text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_id uuid;
  v_venue_id uuid;
  v_access_level text;
  v_relationship_id uuid;
  v_conversation_id uuid;
begin
  select cps.client_id, cps.venue_id, cps.access_level
  into v_client_id, v_venue_id, v_access_level
  from public.client_portal_sessions cps
  where cps.access_token = p_token
    and (cps.expires_at is null or cps.expires_at > now())
  limit 1;

  if v_client_id is null then
    return '{"ok":false,"error":"client_only"}'::jsonb;
  end if;

  if v_access_level = 'view_only' then
    return '{"ok":false,"error":"insufficient_access"}'::jsonb;
  end if;

  v_relationship_id := public.resolve_relationship_id_for_client(v_client_id);
  if v_relationship_id is null then
    return '{"ok":false,"error":"no_relationship"}'::jsonb;
  end if;

  insert into public.conversations (
    venue_id, relationship_id, conversation_kind, audience_mode, title, inbox_owner_kind
  )
  values (
    v_venue_id, v_relationship_id, 'venue_couple', 'selected_participants',
    nullif(trim(coalesce(p_title, '')), ''), 'lead'
  )
  returning id into v_conversation_id;

  insert into public.conversation_participants (
    conversation_id, venue_id, participant_type, participant_id, history_access
  )
  values (
    v_conversation_id, v_venue_id, 'lead_or_client', v_client_id, 'from_add'
  )
  on conflict (conversation_id, participant_type, participant_id) do nothing;

  return jsonb_build_object('ok', true, 'conversation_id', v_conversation_id);
end;
$$;

grant execute on function public.create_portal_private_conversation(text, text)
  to anon, authenticated;
