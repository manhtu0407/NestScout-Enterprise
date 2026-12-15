create or replace function nestscout_community.community_access_state()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_worker boolean;
  v_role text;
begin
  if v_uid is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' or not nestscout_private.current_session_live() then
    return 'guest';
  end if;
  v_worker := exists (select 1 from public.worker_access_grants g where g.user_id = v_uid and g.status = 'active');
  v_role := case when v_worker then 'worker' else 'customer' end;
  if exists (select 1 from public.community_sanctions s
      where s.user_id = v_uid and s.kind <> 'warning' and s.revoked_at is null
        and s.starts_at <= statement_timestamp() and s.ends_at > statement_timestamp()
        and (s.scope = 'all' or v_role = 'worker')) then
    return 'muted';
  end if;
  if v_worker and not nestscout_private.worker_operationally_eligible(v_uid) then
    return 'worker_incomplete';
  end if;
  return v_role;
end;
$$;
revoke all on function nestscout_community.community_access_state() from public, anon, authenticated, service_role;
grant execute on function nestscout_community.community_access_state() to authenticated;
