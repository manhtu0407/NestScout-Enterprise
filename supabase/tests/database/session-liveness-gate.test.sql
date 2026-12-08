begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role, email, email_confirmed_at, is_anonymous) values
  ('b0600000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'gate-customer@example.invalid', now(), false);
insert into auth.sessions (id, user_id, created_at, not_after) values
  ('b0600000-0000-4000-8000-000000000101', 'b0600000-0000-4000-8000-000000000001', now(), null);

create function pg_temp.claims_as(p_user uuid, p_session uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('sub', p_user, 'role', 'authenticated',
    'is_anonymous', false, 'session_id', p_session))::text, true);
end;
$$;

select ok((select rolconfig @> array['pgrst.db_pre_request=nestscout_gate.require_live_session'] from pg_roles where rolname = 'authenticator'),
  'Every API request runs the session liveness gate');
select is_empty($$
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'nestscout_gate' and p.proname <> 'require_live_session'
$$, 'The gate schema holds nothing else');

select pg_temp.claims_as('b0600000-0000-4000-8000-000000000001', 'b0600000-0000-4000-8000-000000000101');
select lives_ok($$select nestscout_gate.require_live_session()$$, 'A live session passes the gate');
select ok(nestscout_private.current_session_live(), 'A live session is live');

update auth.sessions set not_after = now() - interval '1 second' where id = 'b0600000-0000-4000-8000-000000000101';
select throws_ok($$select nestscout_gate.require_live_session()$$, 'PT401', 'session revoked', 'An expired session is refused');
update auth.sessions set not_after = null where id = 'b0600000-0000-4000-8000-000000000101';

update auth.users set banned_until = now() + interval '1 day' where id = 'b0600000-0000-4000-8000-000000000001';
select throws_ok($$select nestscout_gate.require_live_session()$$, 'PT401', 'session revoked', 'A banned account is refused');
update auth.users set banned_until = null where id = 'b0600000-0000-4000-8000-000000000001';

select pg_temp.claims_as('b0600000-0000-4000-8000-000000000001', null);
select throws_ok($$select nestscout_gate.require_live_session()$$, 'PT401', 'session revoked', 'A token without a session identifier is refused');

select pg_temp.claims_as('b0600000-0000-4000-8000-000000000001', 'b0600000-0000-4000-8000-000000000199');
select throws_ok($$select nestscout_gate.require_live_session()$$, 'PT401', 'session revoked', 'A session that never existed is refused');

select pg_temp.claims_as('b0600000-0000-4000-8000-000000000001', 'b0600000-0000-4000-8000-000000000101');
delete from auth.sessions where id = 'b0600000-0000-4000-8000-000000000101';
select throws_ok($$select nestscout_gate.require_live_session()$$, 'PT401', 'session revoked', 'A revoked session is refused');

select set_config('request.jwt.claims', '{"role":"anon"}', true);
select lives_ok($$select nestscout_gate.require_live_session()$$, 'An anonymous request without a user passes the gate');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok($$select nestscout_gate.require_live_session()$$, 'A service request without a user passes the gate');

select ok(has_function_privilege('anon', 'nestscout_gate.require_live_session()', 'execute')
  and has_function_privilege('authenticated', 'nestscout_gate.require_live_session()', 'execute')
  and not has_function_privilege('public', 'nestscout_gate.require_live_session()', 'execute'), 'Only API roles execute the gate');

select * from finish();
rollback;
