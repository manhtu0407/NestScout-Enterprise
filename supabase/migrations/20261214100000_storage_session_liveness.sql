create function nestscout_private.request_session_live()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(auth.jwt() ->> 'session_id', '') is not null and nestscout_private.current_session_live();
$$;
revoke all on function nestscout_private.request_session_live() from public, anon, authenticated;
grant execute on function nestscout_private.request_session_live() to authenticated;

create policy objects_require_live_session on storage.objects
  as restrictive for all to authenticated
  using ((select nestscout_private.request_session_live()))
  with check ((select nestscout_private.request_session_live()));
