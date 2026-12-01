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
insert into public.service_requests (id, owner_id, submission_key, service_id, description, location)
values ('10000000-0000-4000-8000-000000006208','10000000-0000-4000-8000-000000006201',gen_random_uuid(),'water','Repair one leaking tap','District 7');
select ok(not has_function_privilege('authenticated','public.kael_write_market_quote(uuid,uuid,uuid,integer,uuid,uuid,bigint,text)','execute'),
  'Client sessions cannot call the old range-to-quote writer');
select ok(not has_function_privilege('service_role','public.kael_write_market_quote(uuid,uuid,uuid,integer,uuid,uuid,bigint,text)','execute'),
  'The runtime cannot convert a researched minimum to a fixed quote');
select ok(not has_function_privilege('service_role','nestscout_private.kael_write_market_quote(uuid,uuid,uuid,integer,uuid,uuid,bigint,text)','execute'),
  'The private writer cannot bypass the public restriction');
select is((select count(*) from public.service_quotes where request_id='10000000-0000-4000-8000-000000006208'),0::bigint,
  'No fixed market quote is issued');

insert into public.service_quotes (id,request_id,version,scope,amount_minor,currency,expires_at,basis,price_provenance)
values ('10000000-0000-4000-8000-000000006210','10000000-0000-4000-8000-000000006208',
  1,'Historical tap seal labor',120000,'VND',clock_timestamp()+interval '1 hour','market_research',
  '{"units":1,"exclusions":"Parts excluded","binding":false,"min_vnd":120000,"max_vnd":210000}');
insert into nestscout_private.service_quote_scope_reviews (quote_id,worker_id)
values ('10000000-0000-4000-8000-000000006210','10000000-0000-4000-8000-000000006202');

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
