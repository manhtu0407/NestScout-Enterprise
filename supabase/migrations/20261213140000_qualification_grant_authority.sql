create function nestscout_private.release_qualification_grant_claim()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('nestscout.qualification_grant', true), '') <> 'on' then
    update nestscout_private.worker_qualifications set grant_revoked = false where user_id = old.user_id and grant_revoked;
  end if;
  return null;
end;
$$;
revoke all on function nestscout_private.release_qualification_grant_claim() from public, anon, authenticated, service_role;

create trigger worker_access_grants_release_qualification_claim
after update or delete on public.worker_access_grants
for each row execute function nestscout_private.release_qualification_grant_claim();

create or replace function nestscout_private.revoke_worker_grant_for_qualification(p_worker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('nestscout.qualification_grant', 'on', true);
  update public.worker_access_grants set status = 'revoked', revoked_at = now() where user_id = p_worker and status = 'active';
  if found then
    update nestscout_private.worker_qualifications set grant_revoked = true where user_id = p_worker;
  end if;
  perform set_config('nestscout.qualification_grant', 'off', true);
end;
$$;
revoke all on function nestscout_private.revoke_worker_grant_for_qualification(uuid) from public, anon, authenticated, service_role;

create or replace function nestscout_private.restore_worker_grant_for_qualification(p_worker uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from nestscout_private.worker_qualifications q where q.user_id = p_worker and q.grant_revoked) then
    perform set_config('nestscout.qualification_grant', 'on', true);
    update public.worker_access_grants set status = 'active', granted_at = now(), revoked_at = null where user_id = p_worker and status = 'revoked';
    perform set_config('nestscout.qualification_grant', 'off', true);
    update nestscout_private.worker_qualifications set grant_revoked = false where user_id = p_worker;
  end if;
  insert into public.worker_access_grants (user_id, status) values (p_worker, 'active') on conflict (user_id) do nothing;
end;
$$;
revoke all on function nestscout_private.restore_worker_grant_for_qualification(uuid) from public, anon, authenticated, service_role;

create or replace function nestscout_private.current_workspace_worker()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
    and exists (select 1 from auth.users u where u.id = auth.uid()
      and (u.banned_until is null or u.banned_until <= statement_timestamp()))
    and exists (select 1 from auth.sessions s
      where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid and s.user_id = auth.uid()
        and (s.not_after is null or s.not_after > statement_timestamp()));
$$;
revoke all on function nestscout_private.current_workspace_worker() from public, anon, authenticated;
grant execute on function nestscout_private.current_workspace_worker() to authenticated;
