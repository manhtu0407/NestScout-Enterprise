create or replace function nestscout_private.touch_worker_qualification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker uuid := case when tg_op = 'DELETE' then old.worker_id else new.worker_id end;
begin
  if not exists (select 1 from auth.users u where u.id = v_worker) then
    return null;
  end if;
  perform 1 from public.worker_public_profiles p where p.worker_id = v_worker for update;
  insert into nestscout_private.worker_qualifications (user_id, status)
  select v_worker, nestscout_private.worker_qualification_status(v_worker)
  where not exists (select 1 from nestscout_private.worker_qualifications e where e.user_id = v_worker)
  on conflict (user_id) do nothing;
  update nestscout_private.worker_qualifications
  set profile_version = profile_version + 1, updated_at = now()
  where user_id = v_worker;
  perform nestscout_private.invalidate_worker_qualification(v_worker, 'Profile changed; submit again for review');
  return null;
end;
$$;

create or replace function nestscout_private.worker_document_registered(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (storage.foldername(p_path))[1] = (select auth.uid())::text
    and exists (select 1 from public.worker_documents d where d.path = p_path);
$$;
