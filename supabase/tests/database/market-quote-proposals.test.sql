begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role, raw_app_meta_data) values
  ('10000000-0000-4000-8000-000000006201', 'authenticated', 'authenticated', '{"test_run":"quote-verification","test_role":"customer"}'),
  ('10000000-0000-4000-8000-000000006202', 'authenticated', 'authenticated', '{"test_run":"quote-verification","test_role":"worker"}'),
  ('10000000-0000-4000-8000-000000006203', 'authenticated', 'authenticated', '{"test_run":"other-verification","test_role":"worker"}');
insert into public.worker_access_grants (user_id) values
  ('10000000-0000-4000-8000-000000006202'), ('10000000-0000-4000-8000-000000006203');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values
  ('10000000-0000-4000-8000-000000006202', 'local_fixture', true),
  ('10000000-0000-4000-8000-000000006203', 'local_fixture', true);
insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs)
values ('10000000-0000-4000-8000-000000006202','Test Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],true);
insert into public.consent_events (user_id, purpose, granted, policy_version)
values ('10000000-0000-4000-8000-000000006201','ai_sharing',true,'2026-11-29');
insert into public.kael_knowledge_sources (source_id, revision, is_current, source_kind, publication, visibility, locale, region, provenance, review_state,
  effective_at, content_hash, corpus_version, source, normalized_text, normalized_aliases)
values ('plumbing.quote-test', 1, true, 'synthetic_case', 'published', 'customer', 'vi-VN', 'Ho Chi Minh City', 'synthetic_seed',
  'agent_validated_provisional', now() - interval '1 day', repeat('b',64), 'db-test',
  '{"source_uri":null,"case_data":{"case_id":"plumbing.quote-test","revision":1,"provenance_type":"synthetic_seed","review_state":"agent_validated_provisional","safety_tags":["safe"]}}',
  'fixture only', array['fixture']);
insert into public.kael_conversations (id, owner_id, mode)
values ('10000000-0000-4000-8000-000000006204','10000000-0000-4000-8000-000000006201','client');
insert into public.kael_runs (id, conversation_id, owner_id, request_id, status, finished_at) values
  ('10000000-0000-4000-8000-000000006205','10000000-0000-4000-8000-000000006204','10000000-0000-4000-8000-000000006201',gen_random_uuid(),'completed',now()),
  ('10000000-0000-4000-8000-000000006206','10000000-0000-4000-8000-000000006204','10000000-0000-4000-8000-000000006201',gen_random_uuid(),'running',null);
insert into nestscout_private.kael_durable_runs (run_id, owner_id, conversation_id, mode, holder, lease_expires_at)
values ('10000000-0000-4000-8000-000000006206','10000000-0000-4000-8000-000000006201',
  '10000000-0000-4000-8000-000000006204','client','quote-test',now() + interval '5 minutes');
insert into nestscout_private.kael_pilot_budgets (id, actors, expires_at, cap_micro_usd, max_calls, input_rate, cached_rate,
  output_rate, rate_source, rates_checked_at, source_sha, stack_id)
values ('10000000-0000-4000-8000-000000006207',array['10000000-0000-4000-8000-000000006201']::uuid[],now() + interval '10 minutes',
  10000,1,1,1,1,'https://api-docs.deepseek.com/quick_start/pricing/',now(),repeat('a',40),'hosted-canary:enrnsldktcgccgsqewqv');
insert into nestscout_private.kael_pilot_search_attempts (run_id, pilot_id, actor_id, outcome, provider_request_id, market_evidence)
values ('10000000-0000-4000-8000-000000006205','10000000-0000-4000-8000-000000006207','10000000-0000-4000-8000-000000006201',
  'ok','test-transport-id',jsonb_build_object('kind','market_estimate','binding',false,'currency','VND','scope','Tap seal labor',
    'units',1,'exclusions','Parts excluded','min_vnd',120000,'formula','hcm-labor-v2','case_id','plumbing.quote-test',
    'knowledge_ref','kael:plumbing.quote-test@1#' || repeat('b',64)));
insert into public.service_requests (id, owner_id, submission_key, service_id, description, location)
values ('10000000-0000-4000-8000-000000006208','10000000-0000-4000-8000-000000006201',gen_random_uuid(),'water','Repair one leaking tap','District 7');
insert into public.kael_tasks (id, conversation_id, owner_id, title, kind, status, artifact)
values ('10000000-0000-4000-8000-000000006209','10000000-0000-4000-8000-000000006204','10000000-0000-4000-8000-000000006201',
  'Repair drip','service_request','completed',jsonb_build_object(
    'draft',jsonb_build_object('description','Repair one leaking tap','location','District 7'),
    'effect_result',jsonb_build_object('status','succeeded','resource_kind','service_request','resource_id','10000000-0000-4000-8000-000000006208'),
    'diagnostic_readiness',jsonb_build_object('market_evidence_persisted',true,'comparable_market_evidence',true,'price_rule','hcm-labor-v2',
      'research_run_id','10000000-0000-4000-8000-000000006205','scope','Tap seal labor','units',1,'provider_request_id','test-transport-id',
      'case_id','plumbing.quote-test','knowledge_ref','kael:plumbing.quote-test@1#' || repeat('b',64))));

select ok(not has_function_privilege('authenticated','public.kael_write_market_quote(uuid,uuid,uuid,integer,uuid,uuid,bigint,text)','execute'),
  'Client sessions cannot call the trusted writer');
create function pg_temp.propose(p_version integer, p_amount bigint) returns jsonb language sql as $$
  select public.kael_write_market_quote('10000000-0000-4000-8000-000000006201','10000000-0000-4000-8000-000000006206',
    '10000000-0000-4000-8000-000000006209',p_version,'10000000-0000-4000-8000-000000006208','10000000-0000-4000-8000-000000006205',p_amount,'Tap seal labor');
$$;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
set local request.headers = '{"x-kael-lease":"wrong:1"}';
select throws_ok($$select pg_temp.propose(1,120000)$$,'42501','run lease not held','An unrelated lease cannot write a quote');
set local request.headers = '{"x-kael-lease":"quote-test:1"}';
select is(pg_temp.propose(2,120000)->>'status','stale_draft','A stale task revision cannot write a quote');
select is(pg_temp.propose(1,120001)->>'status','evidence_unavailable','The writer refuses a substituted price');
select is(pg_temp.propose(1,120000)->>'status','proposed','Exact versioned evidence writes a proposal');
select is(pg_temp.propose(1,120000)->>'version','1','Writer replay preserves the version');
reset role;
select is((select count(*) from public.service_quotes where request_id='10000000-0000-4000-8000-000000006208'),1::bigint,
  'Retry does not write a second quote');
select set_config('kael_test.quote_id',(select id::text from public.service_quotes where request_id='10000000-0000-4000-8000-000000006208'),true);

set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006203","role":"authenticated"}';
select is(public.worker_scope_proposals(),'[]'::jsonb,'A different Worker cannot view proposal terms');
select is(public.worker_decide_quote_scope(current_setting('kael_test.quote_id')::uuid,1,true)->>'status','unavailable',
  'A different Worker cannot sign');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006202","role":"authenticated"}';
select is(public.worker_scope_proposals()->0->>'exclusions','Parts excluded','The designated Worker sees the exact exclusions');
select is(public.worker_decide_quote_scope(current_setting('kael_test.quote_id')::uuid,2,true)->>'status','stale','The Worker signs an exact version');
select is(public.worker_decide_quote_scope(current_setting('kael_test.quote_id')::uuid,1,true)->>'status','agreed','The Worker can agree the terms');
select is(public.worker_decide_quote_scope(current_setting('kael_test.quote_id')::uuid,1,true)->>'status','agreed','Replaying Worker agreement is idempotent');
select is(public.worker_decide_quote_scope(current_setting('kael_test.quote_id')::uuid,1,false)->>'status','stale','A replay cannot reverse the decision');
reset role;
select is((select count(*) from public.service_invitations where request_id='10000000-0000-4000-8000-000000006208'),0::bigint,
  'Worker scope agreement does not dispatch');
select is((select count(*) from public.service_jobs where request_id='10000000-0000-4000-8000-000000006208'),0::bigint,
  'Worker scope agreement does not confirm a booking');
select * from finish();
rollback;
