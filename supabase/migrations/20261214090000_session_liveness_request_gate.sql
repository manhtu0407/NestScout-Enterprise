create schema nestscout_gate;
revoke all on schema nestscout_gate from public;
grant usage on schema nestscout_gate to anon, authenticated, service_role;

create function nestscout_gate.require_live_session()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null and (nullif(auth.jwt() ->> 'session_id', '') is null
    or not nestscout_private.current_session_live()) then
    raise sqlstate 'PT401' using message = 'session revoked';
  end if;
end;
$$;
revoke all on function nestscout_gate.require_live_session() from public;
grant execute on function nestscout_gate.require_live_session() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request = 'nestscout_gate.require_live_session';
notify pgrst, 'reload config';
