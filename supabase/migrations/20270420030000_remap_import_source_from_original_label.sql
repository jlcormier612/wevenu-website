-- One-time repair: reclassify historical import rows stuck on source/acquisition
-- `other` when source_data.original_source_label carries a recognizable family
-- (Personal Referral → referral, Tiktok → tiktok, ChatGPT/AI → chatgpt_ai).
-- Mirrors lib/leads/constants.ts resolveLeadSourceKey (approximate SQL).
-- Apply on Sandbox first; Production requires separate authorization.
--
-- Note: first Sandbox apply of this version failed on an invalid POSIX character
-- class (`[\s\-./]`); file was not recorded. Safe to re-apply after this fix.

create or replace function public.resolve_import_source_from_original_label(p_label text)
returns text
language sql
immutable
set search_path = public
as $$
  with norm as (
    select nullif(
      trim(both '_' from regexp_replace(
        lower(regexp_replace(btrim(coalesce(p_label, '')), '[[:space:]./_-]+', '_', 'g')),
        '_+',
        '_',
        'g'
      )),
      ''
    ) as n
  )
  select case
    when (select n from norm) is null then null
    when (select n from norm) in ('other', 'unknown', 'not_recorded') then null
    when (select n from norm) ~ 'tiktok|tik_tok' then 'tiktok'
    when (select n from norm) ~ 'chatgpt|chat_gpt|chat_ai|openai|generative_ai' then 'chatgpt_ai'
    when (select n from norm) ~ 'referral' then 'referral'
    when (select n from norm) ~ 'instagram' or (select n from norm) = 'ig' then 'instagram'
    when (select n from norm) ~ 'facebook' or (select n from norm) = 'fb' then 'facebook'
    when (select n from norm) ~ 'wedding_wire|weddingwire' then 'wedding_wire'
    when (select n from norm) ~ 'the_knot|theknot' then 'the_knot'
    when (select n from norm) ~ 'zola' then 'zola'
    when (select n from norm) ~ 'here_comes_the_guide|hctg' then 'here_comes_the_guide'
    when (select n from norm) ~ 'walk_in|walkin' then 'walk_in'
    when (select n from norm) ~ 'website|web_form|webform' then 'website'
    else null
  end;
$$;

comment on function public.resolve_import_source_from_original_label(text) is
  'Import repair helper: map source_data.original_source_label onto lead_sources keys. Null means leave unchanged.';

do $repair$
declare
  v_leads int;
  v_snaps int;
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'leads' and column_name = 'acquisition_source'
  ) then
    raise notice 'leads.acquisition_source missing — skipping import source remap';
    return;
  end if;

  alter table public.leads disable trigger leads_acquisition_source_before_update;
  alter table public.lifecycle_booking_events disable trigger lifecycle_booking_acquisition_source_before_update;

  with targets as (
    select
      l.id as lead_id,
      public.resolve_import_source_from_original_label(l.source_data->>'original_source_label') as intended
    from public.leads l
    where l.merged_into_lead_id is null
      and coalesce(l.acquisition_source, l.source, 'other') = 'other'
      and coalesce(l.source, 'other') = 'other'
      and public.resolve_import_source_from_original_label(l.source_data->>'original_source_label') is not null
      and exists (
        select 1 from public.lead_sources s
        where s.key = public.resolve_import_source_from_original_label(l.source_data->>'original_source_label')
          and s.is_enabled
      )
  )
  update public.leads l
  set
    source = t.intended,
    acquisition_source = t.intended
  from targets t
  where l.id = t.lead_id;
  get diagnostics v_leads = row_count;

  update public.lifecycle_booking_events e
  set acquisition_source = l.acquisition_source
  from public.leads l
  where e.lead_id = l.id
    and e.event_kind = 'first_booked'
    and coalesce(e.acquisition_source, 'other') = 'other'
    and l.acquisition_source is not null
    and l.acquisition_source <> 'other';
  get diagnostics v_snaps = row_count;

  alter table public.leads enable trigger leads_acquisition_source_before_update;
  alter table public.lifecycle_booking_events enable trigger lifecycle_booking_acquisition_source_before_update;

  raise notice 'remap_import_source_from_original_label: leads=%, lifecycle_snapshots=%', v_leads, v_snaps;
end
$repair$;
