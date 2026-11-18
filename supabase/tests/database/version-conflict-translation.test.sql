begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values ('00000000-0000-4000-8000-0000000000b2');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active)
  values ('00000000-0000-4000-8000-0000000000b2', 'local_fixture', true);
insert into public.service_requests (id, owner_id, submission_key, description)
  values ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1',
    '20000000-0000-4000-8000-000000000001', 'Conflict fixture');
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at)
  values ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 1, 'Synthetic scope', 100, 'VND',
    now() + interval '1 day');
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state)
  values ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b2', now() + interval '1 day', 'open');

create temporary table callable_wrappers on commit drop as
with recursive functions as (
  select p.oid, n.nspname as schema_name, p.proname as name, p.prosrc as source,
    p.proname || '(' as needle,
    p.prosrc ~* '(40001|serialization_failure)' as raises_directly
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'nestscout_private') and p.prokind = 'f'
), edges as (
  select a.oid as caller, b.oid as callee
  from functions a join functions b on a.oid <> b.oid and position(b.needle in a.source) > 0
    and position(b.schema_name || '.' || b.needle in a.source) > 0
), reach as (
  select oid as root, oid as node from functions
  union
  select r.root, e.callee from reach r join edges e on e.caller = r.node
)
select f.oid, f.name, f.source
from functions f
join reach r on r.root = f.oid
join functions g on g.oid = r.node
where f.schema_name = 'public'
  and has_function_privilege('authenticated', f.oid, 'execute')
group by f.oid, f.name, f.source
having bool_or(g.raises_directly);

select ok((select count(*) from callable_wrappers) > 0, 'Wrappers that can raise a version conflict are discovered');
select is(
  (select coalesce(string_agg(name, ', ' order by name), '') from callable_wrappers
    where source !~* 'exception\s+when\s+serialization_failure'),
  '', 'Every client-callable wrapper that can raise a version conflict translates it for REST');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);
select throws_ok($$select public.accept_or_hold_service_invitation('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 2, gen_random_uuid())$$,
  'PGRST', nestscout_private.conflict_body('stale terms'), 'A stale quote version on an offer is reported as a conflict');
do $$
declare v_detail text;
begin
  begin
    perform public.accept_or_hold_service_invitation('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 2, gen_random_uuid());
  exception when others then
    get stacked diagnostics v_detail = pg_exception_detail;
  end;
  perform set_config('test.conflict_detail', v_detail, true);
end;
$$;
select is(current_setting('test.conflict_detail'), '{"status":409,"headers":{}}', 'The stale offer conflict carries HTTP 409 for PostgREST');
reset role;
select throws_ok($$select nestscout_private.accept_or_hold_service_invitation('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 2, gen_random_uuid())$$,
  '40001', 'stale terms', 'The private operation keeps SQLSTATE 40001 for in-database callers');

select * from finish();
rollback;
