create function nestscout_private.worker_document_registered(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.worker_documents d where d.path = p_path);
$$;

revoke all on function nestscout_private.worker_document_registered(text) from public, anon;
grant execute on function nestscout_private.worker_document_registered(text) to authenticated;

drop policy worker_documents_delete_owner on storage.objects;

create policy worker_documents_delete_owner on storage.objects
  for delete to authenticated
  using (bucket_id = 'worker-documents' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select nestscout_private.current_workspace_worker())
    and not (select nestscout_private.worker_document_registered(name)));
