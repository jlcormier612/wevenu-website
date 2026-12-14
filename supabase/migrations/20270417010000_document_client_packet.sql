-- ============================================================================
-- Client packet — venue Library documents that wait in the couple portal
-- Documents list when portal content is released for an event.
--
-- Venue-level library rows (all entity FKs null) may set include_in_client_packet.
-- On prepare/release portal, those files are copied onto the event as
-- couple-visible document rows (same storage object; no second upload).
-- ============================================================================

alter table public.documents
  add column if not exists include_in_client_packet boolean not null default false;

comment on column public.documents.include_in_client_packet is
  'Venue Library only: when true, copied onto the event as couple-visible at portal release.';

create index if not exists documents_client_packet_library
  on public.documents (venue_id)
  where include_in_client_packet = true
    and lead_id is null
    and client_id is null
    and event_id is null
    and vendor_id is null;
