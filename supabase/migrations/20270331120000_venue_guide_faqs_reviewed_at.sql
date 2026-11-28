-- Venue Guide FAQ section completion: starter FAQ rows alone must not
-- mark the section Complete. venues record review via faqs_reviewed_at.

alter table public.venue_operational_info
  add column if not exists faqs_reviewed_at timestamptz;

comment on column public.venue_operational_info.faqs_reviewed_at is
  'Set when the venue marks FAQs as reviewed (section-level). Null means Review needed when FAQ rows exist — including unpublished Hello to Cheers starters. Publishing every FAQ is not required.';
