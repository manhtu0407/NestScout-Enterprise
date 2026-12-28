begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users(id,aud,role) values
  ('10000000-0000-4000-8000-000000006401','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000006402','authenticated','authenticated');
insert into public.consent_events(user_id,purpose,granted,policy_version)
values ('10000000-0000-4000-8000-000000006401','ai_sharing',true,'2026-11-09'),
  ('10000000-0000-4000-8000-000000006402','ai_sharing',true,'2026-11-09');
insert into public.kael_conversations(id,owner_id,mode) values
  ('10000000-0000-4000-8000-000000006411','10000000-0000-4000-8000-000000006401','client'),
  ('10000000-0000-4000-8000-000000006412','10000000-0000-4000-8000-000000006401','client');
insert into public.kael_runs(id,conversation_id,owner_id,request_id,status,finished_at) values
  ('10000000-0000-4000-8000-000000006421','10000000-0000-4000-8000-000000006411','10000000-0000-4000-8000-000000006401',gen_random_uuid(),'completed',now()),
  ('10000000-0000-4000-8000-000000006424','10000000-0000-4000-8000-000000006411','10000000-0000-4000-8000-000000006401',gen_random_uuid(),'completed',now()-interval '1 day'),
  ('10000000-0000-4000-8000-000000006422','10000000-0000-4000-8000-000000006411','10000000-0000-4000-8000-000000006401',gen_random_uuid(),'running',null),
  ('10000000-0000-4000-8000-000000006423','10000000-0000-4000-8000-000000006412','10000000-0000-4000-8000-000000006401',gen_random_uuid(),'running',null);
insert into nestscout_private.kael_durable_runs(run_id,conversation_id,owner_id,mode,holder,lease_expires_at) values
  ('10000000-0000-4000-8000-000000006422','10000000-0000-4000-8000-000000006411','10000000-0000-4000-8000-000000006401','client','edge-test',now()+interval '5 minutes'),
  ('10000000-0000-4000-8000-000000006423','10000000-0000-4000-8000-000000006412','10000000-0000-4000-8000-000000006401','client','edge-test',now()+interval '5 minutes');
insert into nestscout_private.kael_pilot_budgets(id,enabled,authorized_at,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,rates_checked_at,source_sha,stack_id)
values ('10000000-0000-4000-8000-000000006430',false,now(),array['10000000-0000-4000-8000-000000006401'::uuid],
  now()+interval '30 minutes',100000,2,0.30,0.006,1.20,'https://api-docs.deepseek.com/quick_start/pricing/',now(),repeat('f',40),'local:market-fixture');
insert into nestscout_private.kael_pilot_search_attempts(run_id,pilot_id,actor_id,outcome,provider_request_id,market_evidence)
values ('10000000-0000-4000-8000-000000006421','10000000-0000-4000-8000-000000006430','10000000-0000-4000-8000-000000006401','ok','synthetic-provider-id',
  '{"case_id":"plumbing.tap-replace","units":1,"query":"public faucet labor table","kind":"insufficient","selected":[{"private_fixture":"exclude from planner"}],"rejected":[{"reason":"service_row_missing"}]}');
insert into nestscout_private.kael_pilot_search_attempts(run_id,pilot_id,actor_id,outcome,provider_request_id,attempted_at,market_evidence)
values ('10000000-0000-4000-8000-000000006424','10000000-0000-4000-8000-000000006430','10000000-0000-4000-8000-000000006401','ok','synthetic-earlier-id',now()-interval '1 day',
  '{"case_id":"plumbing.tap-replace","units":3,"query":"yesterday faucet labor table","kind":"insufficient","selected":[],"rejected":[]}');

select ok(not has_function_privilege('authenticated','public.kael_prior_market_research(uuid,uuid,text,integer)','execute'),'Customer cannot call the server read');
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
set local request.headers = '{"x-kael-lease":"edge-test:1"}';
select is(public.kael_prior_market_research('10000000-0000-4000-8000-000000006401','10000000-0000-4000-8000-000000006422','plumbing.tap-replace',1),
  '[{"query":"public faucet labor table","kind":"insufficient","selected_count":1,"reasons":["service_row_missing"]}]'::jsonb,'Same-conversation research returns only query and reason metadata');
select is(public.kael_prior_market_research('10000000-0000-4000-8000-000000006401','10000000-0000-4000-8000-000000006422','plumbing.tap-replace',2),
  '[]'::jsonb,'A different quantity has no prior evidence');
select is(public.kael_prior_market_research('10000000-0000-4000-8000-000000006401','10000000-0000-4000-8000-000000006422','plumbing.tap-replace',3),
  '[]'::jsonb,'Research from an earlier day never blocks a new lookup');
select is(public.kael_prior_market_research('10000000-0000-4000-8000-000000006401','10000000-0000-4000-8000-000000006423','plumbing.tap-replace',1),
  '[]'::jsonb,'Another conversation cannot read prior evidence');
select is(public.kael_prior_market_research('10000000-0000-4000-8000-000000006402','10000000-0000-4000-8000-000000006422','plumbing.tap-replace',1),
  null::jsonb,'Another actor cannot read prior evidence');
set local request.headers = '{"x-kael-lease":"edge-test:2"}';
select is(public.kael_prior_market_research('10000000-0000-4000-8000-000000006401','10000000-0000-4000-8000-000000006422','plumbing.tap-replace',1),
  null::jsonb,'A stale lease cannot read prior evidence');
reset role;

select * from finish();
rollback;
