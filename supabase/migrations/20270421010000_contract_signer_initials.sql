-- Required client-initials anchors (additive).
-- Body tokens {{client_initials:slug}} stay in stored content; this table is
-- per-signer evidence. Already-sent/signed contracts are untouched.
-- No couple/lead outbound is introduced by this migration.

create table if not exists public.contract_signer_initials (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  contract_id uuid not null references public.contracts(id) on delete cascade,
  signer_id uuid not null references public.contract_signers(id) on delete cascade,
  anchor_key text not null
    check (anchor_key ~ '^[a-z][a-z0-9_]{0,63}$'),
  anchor_label text not null,
  initials_text text not null
    check (char_length(trim(initials_text)) between 1 and 10),
  initialed_at timestamptz not null default now(),
  signer_ip text,
  signer_user_agent text,
  content_hash text,
  created_at timestamptz not null default now(),
  constraint contract_signer_initials_signer_anchor_unique unique (signer_id, anchor_key)
);

create index if not exists contract_signer_initials_contract_idx
  on public.contract_signer_initials (contract_id);

create index if not exists contract_signer_initials_venue_idx
  on public.contract_signer_initials (venue_id);

comment on table public.contract_signer_initials is
  'Per-signer initials evidence for {{client_initials:slug}} anchors. Render-time fill only; does not rewrite contract content.';

alter table public.contract_signer_initials enable row level security;

drop policy if exists contract_signer_initials_select on public.contract_signer_initials;
create policy contract_signer_initials_select on public.contract_signer_initials
  for select using (venue_id = public.current_user_venue_id());

-- Inserts happen only via SECURITY DEFINER sign RPCs (anon token path).
-- Venue staff never insert initials rows directly.

-- Replace 7-arg overload so initials gating cannot be bypassed.
drop function if exists public.sign_contract_signer(uuid, text, text, text, boolean, text, text);

-- ── Extend sign_contract_signer to require + store initials when anchors exist ──
create or replace function public.sign_contract_signer(
  p_token uuid,
  p_signer text,
  p_ip text default null,
  p_user_agent text default null,
  p_consent boolean default false,
  p_consent_text text default null,
  p_content_hash text default null,
  p_initials jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_signer public.contract_signers%rowtype;
  v_contract public.contracts%rowtype;
  v_required_unsigned int;
  v_hash_mismatch boolean := false;
  v_all_hashes text[];
  v_venue_unsigned boolean;
  v_anchor_keys text[];
  v_key text;
  v_label text;
  v_text text;
  v_provided jsonb;
  v_count int;
begin
  if not p_consent then
    return jsonb_build_object('ok', false);
  end if;

  select * into v_signer
  from public.contract_signers
  where sign_token = p_token and signer_type = 'client' and signed_at is null;

  if v_signer.id is null then
    return jsonb_build_object('ok', false);
  end if;

  select * into v_contract from public.contracts where id = v_signer.contract_id;

  if v_contract.id is null or v_contract.status <> 'sent' then
    return jsonb_build_object('ok', false);
  end if;

  if v_contract.expires_at is not null and v_contract.expires_at < (timezone('utc', now()))::date then
    return jsonb_build_object('ok', false);
  end if;

  -- Required initials anchors from frozen sent content (unique, first-seen order).
  select coalesce(array_agg(k order by min_ord), '{}')
  into v_anchor_keys
  from (
    select m[1] as k, min(ordinality) as min_ord
    from regexp_matches(
      v_contract.content,
      '\{\{client_initials:([a-z][a-z0-9_]{0,63})\}\}',
      'g'
    ) with ordinality as x(m, ordinality)
    group by m[1]
  ) d;

  if coalesce(cardinality(v_anchor_keys), 0) > 0 then
    if p_initials is null or jsonb_typeof(p_initials) <> 'array' then
      return jsonb_build_object('ok', false, 'reason', 'initials_required');
    end if;

    foreach v_key in array v_anchor_keys
    loop
      v_provided := null;
      select elem into v_provided
      from jsonb_array_elements(p_initials) elem
      where elem->>'key' = v_key
      limit 1;

      if v_provided is null then
        return jsonb_build_object('ok', false, 'reason', 'initials_required', 'anchor', v_key);
      end if;

      v_text := upper(trim(both from coalesce(v_provided->>'text', '')));
      v_text := regexp_replace(v_text, '\s+', '', 'g');
      if v_text is null
         or char_length(v_text) < 1
         or char_length(v_text) > 10
         or v_text !~ '^[A-Z][A-Z.''-]{0,9}$' then
        return jsonb_build_object('ok', false, 'reason', 'initials_invalid', 'anchor', v_key);
      end if;

      v_label := coalesce(nullif(trim(v_provided->>'label'), ''), initcap(replace(v_key, '_', ' ')));

      insert into public.contract_signer_initials (
        venue_id, contract_id, signer_id, anchor_key, anchor_label,
        initials_text, signer_ip, signer_user_agent, content_hash
      ) values (
        v_contract.venue_id, v_contract.id, v_signer.id, v_key, v_label,
        v_text, p_ip, p_user_agent, p_content_hash
      )
      on conflict (signer_id, anchor_key) do nothing;
    end loop;

    select count(*) into v_count
    from public.contract_signer_initials
    where signer_id = v_signer.id
      and anchor_key = any (v_anchor_keys);

    if v_count < cardinality(v_anchor_keys) then
      return jsonb_build_object('ok', false, 'reason', 'initials_required');
    end if;
  end if;

  update public.contract_signers set
    signed_at = now(),
    signer_name = coalesce(nullif(trim(signer_name), ''), trim(p_signer)),
    signer_ip = p_ip,
    signer_user_agent = p_user_agent,
    consent_confirmed = p_consent,
    consent_text = coalesce(p_consent_text, 'I agree this constitutes my legal signature on this agreement.'),
    content_hash = p_content_hash,
    updated_at = now()
  where id = v_signer.id
    and signed_at is null;

  if not found then
    return jsonb_build_object('ok', false);
  end if;

  update public.contracts set
    signer_name = trim(p_signer),
    signer_ip = p_ip,
    signer_user_agent = p_user_agent,
    consent_confirmed = p_consent
  where id = v_contract.id and signed_at is null;

  insert into public.contract_activities (venue_id, contract_id, type, title, description, actor_id, actor_label)
  values (
    v_contract.venue_id, v_contract.id, 'signed',
    'A client signed the contract',
    trim(p_signer) || ' signed',
    null,
    trim(p_signer)
  );

  perform public.create_venue_notification(
    v_contract.venue_id, v_contract.event_id, 'contract_signed',
    'A client signed the contract',
    trim(p_signer) || ' signed "' || coalesce(v_contract.title, 'your contract') || '"',
    '/contracts/' || v_contract.id::text,
    '📝'
  );

  select count(*) into v_required_unsigned
  from public.contract_signers
  where contract_id = v_contract.id
    and signer_type = 'client'
    and is_required = true
    and signed_at is null;

  if v_required_unsigned = 0 then
    select array_agg(distinct content_hash) into v_all_hashes
    from public.contract_signers
    where contract_id = v_contract.id
      and is_required = true
      and content_hash is not null;

    if v_all_hashes is not null and cardinality(v_all_hashes) > 1 then
      v_hash_mismatch := true;
    end if;

    if v_hash_mismatch then
      return jsonb_build_object('ok', false, 'reason', 'content_hash_mismatch');
    end if;

    select not exists (
      select 1 from public.contract_signers
      where contract_id = v_contract.id and signer_type = 'venue' and signed_at is not null
    ) into v_venue_unsigned;

    if v_venue_unsigned then
      perform public.create_venue_notification(
        v_contract.venue_id, v_contract.event_id, 'contract_requires_attention',
        'Contract awaiting your signature',
        '"' || coalesce(v_contract.title, 'Your contract') || '" has been signed by the client and needs your signature',
        '/contracts/' || v_contract.id::text,
        '✍️'
      );
    end if;

    return jsonb_build_object('ok', true, 'fully_executed', false, 'celebrated', false, 'awaiting_venue', true);
  end if;

  return jsonb_build_object('ok', true, 'fully_executed', false, 'celebrated', false);
end;
$$;

-- New overload with p_initials; keep prior 7-arg grant working via default.
grant execute on function public.sign_contract_signer(uuid, text, text, text, boolean, text, text, jsonb) to anon, authenticated;
