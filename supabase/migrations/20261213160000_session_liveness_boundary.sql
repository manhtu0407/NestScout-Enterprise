create function nestscout_private.current_session_live()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and exists (select 1 from auth.users u where u.id = auth.uid() and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= statement_timestamp()))
    and (nullif(auth.jwt() ->> 'session_id', '') is null
      or exists (select 1 from auth.sessions s
        where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid and s.user_id = auth.uid()
          and (s.not_after is null or s.not_after > statement_timestamp())));
$$;
revoke all on function nestscout_private.current_session_live() from public, anon, authenticated;

create or replace function nestscout_private.current_workspace_worker()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
    and nullif(auth.jwt() ->> 'session_id', '') is not null
    and nestscout_private.current_session_live();
$$;
revoke all on function nestscout_private.current_workspace_worker() from public, anon, authenticated;
grant execute on function nestscout_private.current_workspace_worker() to authenticated;

create or replace function nestscout_private.lock_current_worker()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_worker uuid := auth.uid();
begin
  if v_worker is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.current_session_live() then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  perform 1 from public.worker_public_profiles p where p.worker_id = v_worker for update;
  perform 1 from nestscout_private.worker_qualifications q where q.user_id = v_worker for share;
  perform 1 from public.worker_access_grants g where g.user_id = v_worker and g.status = 'active' for share;
  if not found then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  perform 1 from nestscout_private.worker_dispatch_eligibility e where e.user_id = v_worker for share;
  if not nestscout_private.worker_operationally_eligible(v_worker) then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  return v_worker;
end;
$$;

create or replace function nestscout_private.current_worker_eligible()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
    and nestscout_private.current_session_live()
    and nestscout_private.worker_operationally_eligible(auth.uid());
$$;
