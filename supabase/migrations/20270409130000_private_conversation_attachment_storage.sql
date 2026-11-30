-- Private storage for selected-participant conversation attachments.
-- Does NOT flip couple-messages to private (shared/legacy delivery stays public).
-- Objects here are reachable only via service-role signed URLs after app ACL.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'conversation-private-attachments',
  'conversation-private-attachments',
  false,
  20971520, -- 20 MB (match couple-messages conversation ceiling)
  array[
    'image/jpeg','image/png','image/gif','image/webp',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- No anon/authenticated storage policies: uploads and signed reads use the
-- service role after conversation membership checks in app routes.
drop policy if exists conversation_private_attachments_select on storage.objects;
drop policy if exists conversation_private_attachments_insert on storage.objects;
drop policy if exists conversation_private_attachments_update on storage.objects;
drop policy if exists conversation_private_attachments_delete on storage.objects;

notify pgrst, 'reload schema';
