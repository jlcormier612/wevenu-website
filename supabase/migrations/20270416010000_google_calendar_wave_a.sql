-- ============================================================================
-- Google Calendar Wave A — outbound busy mirror (HTC → Google).
--
-- Product rules locked for this wave:
--   • Hello to Cheers remains the sole authority for bookings, holds, blocks.
--   • One-way push only. Google edits never mutate HTC availability.
--   • Sync does not start until the venue picks an explicit target calendar.
--   • Short/safe event titles only (no client PII in Google by default).
-- Safer inbound Google busy warnings (later wave) are intentionally
-- absent from this migration.
-- ============================================================================

-- ── google_calendar_connections — one row per venue ─────────────────────────
create table public.google_calendar_connections (
  id                          uuid primary key default gen_random_uuid(),
  venue_id                    uuid not null unique references public.venues (id) on delete cascade,

  access_token                text not null default '',
  access_token_expires_at     timestamptz not null default to_timestamp(0),
  refresh_token               text not null default '',

  -- Null until the venue picks which Google calendar receives HTC busy events.
  -- No outbound sync runs while this is null (prevents dumping onto personal).
  selected_calendar_id        text,
  selected_calendar_name      text,
  selected_calendar_timezone  text,

  -- Wave A locks short titles. Column reserved so a later optional "detailed"
  -- mode does not need another migration; check constrains allowed values.
  title_mode                  text not null default 'short'
                                check (title_mode in ('short')),

  status                      text not null default 'connected'
                                check (status in (
                                  'connected',
                                  'connected_pending_calendar',
                                  'disconnected',
                                  'error'
                                )),
  last_synced_at              timestamptz,
  last_reconcile_at           timestamptz,
  last_error                  text,
  last_error_at               timestamptz,
  google_account_email        text,

  connected_at                timestamptz not null default now(),
  disconnected_at             timestamptz,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);

create index google_calendar_connections_venue
  on public.google_calendar_connections (venue_id);

create trigger google_calendar_connections_updated_at
  before update on public.google_calendar_connections
  for each row execute function public.set_updated_at();

alter table public.google_calendar_connections enable row level security;
create policy google_calendar_connections_all on public.google_calendar_connections
  for all using (venue_id = public.current_user_venue_id())
  with check (venue_id = public.current_user_venue_id());

grant select, insert, update, delete on public.google_calendar_connections to authenticated;
grant select, insert, update, delete on public.google_calendar_connections to service_role;

comment on table public.google_calendar_connections is
  'Wave A Google Calendar OAuth + target calendar. HTC→Google busy mirror only.';
comment on column public.google_calendar_connections.selected_calendar_id is
  'Google calendar that receives HTC busy events. Required before any push.';
comment on column public.google_calendar_connections.title_mode is
  'Wave A: short safe titles only (no client PII).';

-- ── google_calendar_sync_mappings — HTC source ↔ Google event ───────────────
create table public.google_calendar_sync_mappings (
  id                  uuid primary key default gen_random_uuid(),
  venue_id            uuid not null references public.venues (id) on delete cascade,

  source_type         text not null check (source_type in (
                        'event', 'date_hold', 'calendar_block', 'tour'
                      )),
  source_id           uuid not null,
  google_calendar_id  text not null,
  google_event_id     text not null,
  payload_hash        text not null,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  unique (venue_id, source_type, source_id)
);

create index google_calendar_sync_mappings_venue
  on public.google_calendar_sync_mappings (venue_id);
create index google_calendar_sync_mappings_google_event
  on public.google_calendar_sync_mappings (venue_id, google_calendar_id, google_event_id);

create trigger google_calendar_sync_mappings_updated_at
  before update on public.google_calendar_sync_mappings
  for each row execute function public.set_updated_at();

alter table public.google_calendar_sync_mappings enable row level security;
create policy google_calendar_sync_mappings_all on public.google_calendar_sync_mappings
  for all using (venue_id = public.current_user_venue_id())
  with check (venue_id = public.current_user_venue_id());

grant select, insert, update, delete on public.google_calendar_sync_mappings to authenticated;
grant select, insert, update, delete on public.google_calendar_sync_mappings to service_role;

-- ── google_calendar_sync_queue — retryable outbound jobs ────────────────────
create table public.google_calendar_sync_queue (
  id                uuid primary key default gen_random_uuid(),
  venue_id          uuid not null references public.venues (id) on delete cascade,

  source_type       text not null check (source_type in (
                      'event', 'date_hold', 'calendar_block', 'tour', 'venue'
                    )),
  source_id         uuid not null,
  operation         text not null check (operation in ('upsert', 'delete', 'reconcile')),

  status            text not null default 'pending'
                      check (status in (
                        'pending', 'processing', 'succeeded', 'failed_retrying', 'dead_letter'
                      )),

  attempt_count     integer not null default 0,
  max_attempts      integer not null default 8,
  next_attempt_at   timestamptz not null default now(),

  last_error        text,
  last_error_at     timestamptz,
  last_attempted_at timestamptz,
  payload_hash      text not null default '',

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create unique index google_calendar_sync_queue_dedupe
  on public.google_calendar_sync_queue (venue_id, source_type, source_id, operation)
  where status in ('pending', 'processing', 'failed_retrying');

create index google_calendar_sync_queue_due
  on public.google_calendar_sync_queue (next_attempt_at)
  where status in ('pending', 'failed_retrying');

create trigger google_calendar_sync_queue_updated_at
  before update on public.google_calendar_sync_queue
  for each row execute function public.set_updated_at();

alter table public.google_calendar_sync_queue enable row level security;
create policy google_calendar_sync_queue_all on public.google_calendar_sync_queue
  for all using (venue_id = public.current_user_venue_id())
  with check (venue_id = public.current_user_venue_id());

grant select, insert, update, delete on public.google_calendar_sync_queue to authenticated;
grant select, insert, update, delete on public.google_calendar_sync_queue to service_role;

-- ── google_calendar_sync_log — append-only audit ────────────────────────────
create table public.google_calendar_sync_log (
  id             uuid primary key default gen_random_uuid(),
  venue_id       uuid not null references public.venues (id) on delete cascade,
  queue_id       uuid references public.google_calendar_sync_queue (id) on delete set null,

  source_type    text not null,
  source_id      uuid not null,
  operation      text not null,
  outcome        text not null check (outcome in ('succeeded', 'failed', 'dead_lettered')),
  attempt_number integer not null,
  google_event_id text,
  message        text,
  created_at     timestamptz not null default now()
);

create index google_calendar_sync_log_venue
  on public.google_calendar_sync_log (venue_id, created_at desc);
create index google_calendar_sync_log_source
  on public.google_calendar_sync_log (source_type, source_id, created_at desc);

alter table public.google_calendar_sync_log enable row level security;
create policy google_calendar_sync_log_all on public.google_calendar_sync_log
  for all using (venue_id = public.current_user_venue_id())
  with check (venue_id = public.current_user_venue_id());

grant select, insert on public.google_calendar_sync_log to authenticated;
grant select, insert on public.google_calendar_sync_log to service_role;
