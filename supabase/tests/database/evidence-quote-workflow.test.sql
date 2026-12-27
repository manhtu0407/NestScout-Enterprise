begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id,aud,role,raw_app_meta_data) values
  ('10000000-0000-4000-8000-000000006301','authenticated','authenticated','{"test_role":"customer","test_run":"run-1"}'),
  ('10000000-0000-4000-8000-000000006302','authenticated','authenticated','{"test_role":"worker","test_run":"run-1"}'),
  ('10000000-0000-4000-8000-000000006303','authenticated','authenticated','{"test_role":"worker","test_run":"run-1"}'),
  ('10000000-0000-4000-8000-000000006304','authenticated','authenticated','{"test_role":"worker","test_run":"run-1"}'),
  ('10000000-0000-4000-8000-000000006305','authenticated','authenticated','{"test_role":"worker","test_run":"run-1"}'),
  ('10000000-0000-4000-8000-000000006294','authenticated','authenticated','{"test_role":"worker","test_run":"run-2"}'),
  ('10000000-0000-4000-8000-000000006295','authenticated','authenticated','{"test_role":"worker","test_run":"run-1"}'),
  ('10000000-0000-4000-8000-000000006296','authenticated','authenticated','{"test_role":"worker","test_run":"run-1"}'),
  ('10000000-0000-4000-8000-000000006300','authenticated','authenticated','{}');
insert into public.worker_access_grants(user_id) select id from auth.users where id in ('10000000-0000-4000-8000-000000006294','10000000-0000-4000-8000-000000006295','10000000-0000-4000-8000-000000006296');
insert into nestscout_private.worker_dispatch_eligibility(user_id,basis,active) select id,'local_fixture',true from auth.users where id in ('10000000-0000-4000-8000-000000006294','10000000-0000-4000-8000-000000006295','10000000-0000-4000-8000-000000006296');
insert into public.worker_access_grants(user_id) values ('10000000-0000-4000-8000-000000006302'),('10000000-0000-4000-8000-000000006303'),('10000000-0000-4000-8000-000000006300'),('10000000-0000-4000-8000-000000006304'),('10000000-0000-4000-8000-000000006305');
insert into nestscout_private.worker_dispatch_eligibility(user_id,basis,active) values
  ('10000000-0000-4000-8000-000000006302','local_fixture',true),('10000000-0000-4000-8000-000000006303','local_fixture',true),('10000000-0000-4000-8000-000000006300','local_fixture',true),('10000000-0000-4000-8000-000000006304','local_fixture',true),('10000000-0000-4000-8000-000000006305','local_fixture',true);
insert into public.consent_events(user_id,purpose,granted,policy_version)
values ('10000000-0000-4000-8000-000000006301','ai_sharing',true,'2026-11-09');
insert into public.worker_public_profiles(worker_id,display_name,trade,area,experience_years,about,skills,service_ids,accepting_jobs)
values ('10000000-0000-4000-8000-000000006300','Untagged Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],true),
  ('10000000-0000-4000-8000-000000006294','Other Run Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],true),
  ('10000000-0000-4000-8000-000000006295','Aircon Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['aircon'],true),
  ('10000000-0000-4000-8000-000000006296','Resting Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],false),
  ('10000000-0000-4000-8000-000000006302','Test Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],true),
  ('10000000-0000-4000-8000-000000006303','Another Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],true),
  ('10000000-0000-4000-8000-000000006304','Third Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],true),
  ('10000000-0000-4000-8000-000000006305','Fourth Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],true);
insert into public.service_requests(id,owner_id,submission_key,service_id,description,location)
values ('10000000-0000-4000-8000-000000006308','10000000-0000-4000-8000-000000006301',gen_random_uuid(),'water','Repair one leaking tap','District 7');
insert into public.service_quotes(id,request_id,version,scope,amount_minor,currency,expires_at,basis,price_provenance)
values ('10000000-0000-4000-8000-000000006310','10000000-0000-4000-8000-000000006308',1,'Tap repair, labor only',140000,'VND',clock_timestamp()+interval '1 hour','kael_evidence','{}');

select throws_ok($$insert into public.service_invitations(request_id,quote_id,worker_id,expires_at)
  values ('10000000-0000-4000-8000-000000006308','10000000-0000-4000-8000-000000006310','10000000-0000-4000-8000-000000006302',clock_timestamp()+interval '1 hour')$$,
  '42501','invitation does not match an accepted quote','No Worker is invited before the Customer accepts the price');
select throws_ok($$update public.service_quotes set amount_minor=90000 where id='10000000-0000-4000-8000-000000006310'$$,
  '23514','issued quote terms cannot change','The price shown to the Customer cannot change under the same version');
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006302","role":"authenticated"}';
select is(public.worker_scope_proposals(),'[]'::jsonb,'A Worker is not asked about a price the Customer has not accepted');
select is((select count(*) from public.worker_offers()),0::bigint,'A Worker sees no offer before the Customer accepts');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006303","role":"authenticated"}';
select is(public.kael_evidence_quote_ready('10000000-0000-4000-8000-000000006310',1),false,'An account that owns neither the request nor an invitation cannot read the quote state');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006301","role":"authenticated"}';
select is(public.kael_evidence_quote_ready('10000000-0000-4000-8000-000000006310',1),true,'The Customer can decide as soon as the price is issued');
reset role;
insert into public.service_quotes(id,request_id,version,scope,amount_minor,currency,expires_at,basis,price_provenance)
values ('10000000-0000-4000-8000-000000006311','10000000-0000-4000-8000-000000006308',2,'Tap repair, labor only',160000,'VND',clock_timestamp()+interval '1 hour','kael_evidence','{}');
insert into public.consent_events(user_id,purpose,granted,policy_version) values ('10000000-0000-4000-8000-000000006301','ai_sharing',false,'2026-11-09');
set local role authenticated;
select is(public.kael_evidence_quote_ready('10000000-0000-4000-8000-000000006310',1),false,'A superseded version can no longer be accepted');
select is(public.kael_evidence_quote_ready('10000000-0000-4000-8000-000000006311',2),false,'A withdrawn AI consent closes the Kael price');
select throws_ok($$select public.accept_service_quote('10000000-0000-4000-8000-000000006311',2)$$,'22023','production pricing unavailable',
  'A Kael price cannot be accepted without consent');
reset role;
insert into public.consent_events(user_id,purpose,granted,policy_version) values ('10000000-0000-4000-8000-000000006301','ai_sharing',true,'2026-11-09');
insert into public.kael_autonomy(user_id,role,mode) values ('10000000-0000-4000-8000-000000006302','worker','auto');
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006301","role":"authenticated"}';
select is(public.accept_service_quote('10000000-0000-4000-8000-000000006311',2),'10000000-0000-4000-8000-000000006311'::uuid,'The Customer accepts the exact scope and price first');
select is(public.accept_service_quote('10000000-0000-4000-8000-000000006311',2),'10000000-0000-4000-8000-000000006311'::uuid,'Customer approval replays without searching again');
reset role;
select is((select array_agg(worker_id order by worker_id) from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and state='open'),
  array['10000000-0000-4000-8000-000000006302','10000000-0000-4000-8000-000000006303','10000000-0000-4000-8000-000000006304']::uuid[],
  'Acceptance starts the search and leaves out an untagged account, another test run, another service and a Worker not taking jobs');
select is((select count(*) from public.service_dispatch_rounds where request_id='10000000-0000-4000-8000-000000006308'),1::bigint,'One acceptance starts one search');
select is((select count(*) from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308'),0::bigint,'A Kael price always waits for a Worker to confirm in person');
select throws_ok($$insert into public.service_invitations(request_id,quote_id,worker_id,expires_at)
  values ('10000000-0000-4000-8000-000000006308','10000000-0000-4000-8000-000000006311',
    '10000000-0000-4000-8000-000000006300',clock_timestamp()+interval '1 hour')$$,
  '42501','invitation does not match an accepted quote','An unpaired Worker cannot be invited to the quote');
select set_config('test.first_invite',(select id::text from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and worker_id='10000000-0000-4000-8000-000000006302'),true);
select set_config('test.second_invite',(select id::text from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and worker_id='10000000-0000-4000-8000-000000006303'),true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006305","role":"authenticated"}';
select is((select count(*) from public.worker_offers()),0::bigint,'A Worker who was not invited sees no offer');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006302","role":"authenticated"}';
select results_eq($$select scope, amount_minor from public.worker_offers()$$,$$values ('Tap repair, labor only'::text,160000::bigint)$$,'The Worker sees the terms the Customer accepted');
select throws_ok(format($$select public.accept_or_hold_service_invitation(%L,%L,1,%L)$$,current_setting('test.first_invite'),'10000000-0000-4000-8000-000000006311','10000000-0000-4000-8000-000000006311'),
  null,null,'A Worker must confirm the exact version');
select lives_ok(format($$select public.decline_service_invitation(%L,%L,2)$$,current_setting('test.first_invite'),'10000000-0000-4000-8000-000000006311'),'A Worker can decline the price');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006303","role":"authenticated"}';
select set_config('test.evidence_job',public.accept_or_hold_service_invitation(current_setting('test.second_invite')::uuid,
  '10000000-0000-4000-8000-000000006311',2,'10000000-0000-4000-8000-000000006311')->>'id',true);
select is(public.accept_or_hold_service_invitation(current_setting('test.second_invite')::uuid,'10000000-0000-4000-8000-000000006311',2,'10000000-0000-4000-8000-000000006311')->>'id',
  current_setting('test.evidence_job'),'A repeated confirmation replays the same job');
reset role;
select is((select count(*) from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308' and quote_id='10000000-0000-4000-8000-000000006311' and id::text=current_setting('test.evidence_job')
  and worker_id='10000000-0000-4000-8000-000000006303' and stage='assigned'),1::bigint,'Exactly one assigned job binds the accepted quote and the confirming Worker');
select is((select count(*) from public.service_booking_holds where request_id='10000000-0000-4000-8000-000000006308'),0::bigint,'No booking hold or collection flow is created');
select set_config('test.first_reference',(select order_reference from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308'),true);
select is(current_setting('test.first_reference') ~ '^NS(-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$',true,'The first job carries a canonical Order Reference');
select is(nestscout_private.dispatch_request('10000000-0000-4000-8000-000000006308','10000000-0000-4000-8000-000000006311','recovery')->>'outcome','already_assigned','A further dispatch cannot create a second job');
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006304","role":"authenticated"}';
select is((select count(*) from public.worker_offers()),0::bigint,'The other invited Workers no longer see the offer once one confirms');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006303","role":"authenticated"}';
select is(public.release_service_job(current_setting('test.evidence_job')::uuid,1,'10000000-0000-4000-8000-000000006320','unavailable',null)->>'outcome','released','The confirming Worker releases the job');
reset role;
select is((select count(*) from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308'),0::bigint,'Release leaves no job until another Worker confirms');
select is((select array_agg(worker_id) from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and state='open'),
  array['10000000-0000-4000-8000-000000006304']::uuid[],'The Worker already invited can still confirm after the release');
select is((select count(*) from public.service_quotes where request_id='10000000-0000-4000-8000-000000006308'),2::bigint,'Release creates no new quote');
select is((select accepted_at is not null from public.service_quotes where id='10000000-0000-4000-8000-000000006311'),true,'The Customer approval of the unchanged price is preserved');
update public.service_invitations set expires_at=clock_timestamp()-interval '1 minute' where request_id='10000000-0000-4000-8000-000000006308' and state='open';
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006304","role":"authenticated"}';
select is((select count(*) from public.worker_offers()),0::bigint,'An expired offer cannot be confirmed');
reset role;
select ok(nestscout_private.sweep_expired_invitations(10)>=1,'The sweeper resolves the expired offer');
select is((select array_agg(worker_id) from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and state='open'),
  array['10000000-0000-4000-8000-000000006305']::uuid[],'The search moves on without the Workers who declined, released or let the offer expire');
select set_config('test.replacement_invite',(select id::text from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and state='open'),true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006305","role":"authenticated"}';
select set_config('test.replacement_job',public.accept_or_hold_service_invitation(current_setting('test.replacement_invite')::uuid,'10000000-0000-4000-8000-000000006311',2,'10000000-0000-4000-8000-000000006311')->>'id',true);
reset role;
select is((select order_reference from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308' and worker_id='10000000-0000-4000-8000-000000006305' and quote_id='10000000-0000-4000-8000-000000006311' and stage='assigned'),current_setting('test.first_reference'),'The replacement job keeps the original Order Reference');
select is((select count(*) from nestscout_private.service_order_references where request_id='10000000-0000-4000-8000-000000006308'),1::bigint,'A replacement creates no second Order Reference');
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006305","role":"authenticated"}';
select is(public.release_service_job(current_setting('test.replacement_job')::uuid,1,'10000000-0000-4000-8000-000000006321','unavailable',null)->>'outcome','released','The replacement releases the job');
reset role;
select is((select count(*) from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and state='open'),0::bigint,'No Worker is asked twice in a row');
select is((select reference from nestscout_private.service_order_references where request_id='10000000-0000-4000-8000-000000006308'),current_setting('test.first_reference'),'The Order Reference is unchanged after repeated releases');
insert into public.service_requests (id, owner_id, submission_key, service_id, description, location, area_code)
  values ('10000000-0000-4000-8000-000000006398', '10000000-0000-4000-8000-000000006301', gen_random_uuid(), 'water', 'Repair one tap', 'Quận 7', 'hcm-quan-7'),
    ('10000000-0000-4000-8000-000000006399', '10000000-0000-4000-8000-000000006301', gen_random_uuid(), 'water', 'Repair one tap', 'Quận 7', 'hcm-quan-7');
insert into public.service_quotes(id,request_id,version,scope,amount_minor,currency,expires_at,basis,price_provenance) values
  ('10000000-0000-4000-8000-000000006312','10000000-0000-4000-8000-000000006398',1,'Tap repair, labor only',160000,'VND',clock_timestamp()+interval '1 hour','kael_evidence','{}'),
  ('10000000-0000-4000-8000-000000006313','10000000-0000-4000-8000-000000006399',1,'Tap repair, labor only',160000,'VND',clock_timestamp()+interval '1 hour','kael_evidence','{}');
update public.worker_public_profiles set accepting_jobs = worker_id in ('10000000-0000-4000-8000-000000006304', '10000000-0000-4000-8000-000000006305'),
  area_codes = case worker_id when '10000000-0000-4000-8000-000000006304' then array['hcm-quan-1'] else array['hcm-quan-7'] end;
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006301","role":"authenticated"}';
select lives_ok($$select public.accept_service_quote('10000000-0000-4000-8000-000000006312',1)$$,'The Customer accepts a price for a request with an area');
reset role;
select is((select array_agg(worker_id) from public.service_invitations where request_id='10000000-0000-4000-8000-000000006398'),
  array['10000000-0000-4000-8000-000000006305']::uuid[],'Only a Worker of the requested area is invited');
update public.worker_public_profiles set area_codes = array['hcm-quan-1'] where worker_id = '10000000-0000-4000-8000-000000006305';
set local role authenticated;
select lives_ok($$select public.accept_service_quote('10000000-0000-4000-8000-000000006313',1)$$,'A missing Worker does not stop the Customer from accepting the price');
reset role;
select is((select outcome from public.service_dispatch_rounds where request_id='10000000-0000-4000-8000-000000006399'),'no_eligible_worker','The search records that nobody serves the area');
select is((select count(*) from public.notifications where request_id='10000000-0000-4000-8000-000000006399' and kind='dispatch_exhausted' and recipient_id='10000000-0000-4000-8000-000000006301'),1::bigint,
  'The Customer is told that nobody is available yet');

select * from finish();
rollback;
