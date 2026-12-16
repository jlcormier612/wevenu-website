-- Platform lead sources: TikTok and ChatGPT / AI.
-- Same registrable vocabulary pattern as Zola / Here Comes the Guide.
-- Import free-text still maps through resolveLeadSourceKey (TS); this only
-- registers the FK keys so those rows can persist and report as themselves.

insert into public.lead_sources (key, display_name, category, connection_type, is_external)
values
  ('tiktok', 'TikTok', 'social', 'manual_label', true),
  ('chatgpt_ai', 'ChatGPT / AI', 'other', 'manual_label', false)
on conflict (key) do nothing;
