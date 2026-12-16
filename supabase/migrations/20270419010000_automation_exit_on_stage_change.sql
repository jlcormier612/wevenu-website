-- Opt-in: stop an Automation when the lead moves to a different pipeline stage
-- (or when a tour is scheduled). Default false — existing venues unchanged.
-- Used by Oehme "Tour Requested nurture" so drip stops when they schedule/move.

alter table public.message_sequences
  add column if not exists exit_on_stage_change boolean not null default false;

comment on column public.message_sequences.exit_on_stage_change is
  'When true, active enrollments exit (exited_cancelled) if the lead pipeline stage changes or a tour is scheduled. Default false.';
