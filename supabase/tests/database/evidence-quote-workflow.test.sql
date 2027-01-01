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

insert into auth.users (id, aud, role, email, email_confirmed_at, is_anonymous, raw_app_meta_data) values
  ('10000000-0000-4000-8000-000000006401', 'authenticated', 'authenticated', 'quote-staff@example.invalid', now(), false, '{}');
insert into nestscout_private.admin_read_grants (user_id) values ('10000000-0000-4000-8000-000000006401');
insert into nestscout_private.admin_access_identity (user_id, email) values ('10000000-0000-4000-8000-000000006401', 'quote-staff@example.invalid');
insert into auth.sessions (id, user_id, created_at, not_after) values
  ('10000000-0000-4000-8000-000000006402', '10000000-0000-4000-8000-000000006401', now(), now() + interval '1 hour');
create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', (jsonb_build_object('sub', p_user, 'role', 'authenticated', 'is_anonymous', false)
    || case when p_user = '10000000-0000-4000-8000-000000006401' then
      jsonb_build_object('session_id', '10000000-0000-4000-8000-000000006402', 'amr', jsonb_build_array(jsonb_build_object('method', 'password')))
      else '{}'::jsonb end)::text, true);
  set local role authenticated;
end;
$$;
grant execute on function pg_temp.act_as(uuid) to public;
insert into public.consent_events(user_id,purpose,granted,policy_version) values ('10000000-0000-4000-8000-000000006301','ai_sharing',false,'2026-11-09');
insert into public.service_requests (id, owner_id, submission_key, service_id, description, location, area_code)
  values ('10000000-0000-4000-8000-000000006411', '10000000-0000-4000-8000-000000006301', gen_random_uuid(), 'other', 'Clean one washing machine', 'Quận 1', 'hcm-quan-1');
update public.worker_public_profiles set service_ids = array['other'] where worker_id = '10000000-0000-4000-8000-000000006305';

select pg_temp.act_as('10000000-0000-4000-8000-000000006301');
select throws_ok($$select public.admin_quote_queue()$$, '42501', 'admin access required', 'A Customer cannot read the pricing queue');
select throws_ok($$select public.admin_issue_quote('10000000-0000-4000-8000-000000006411', gen_random_uuid(), 350000, 'Clean one washing machine', 48)$$,
  '42501', 'admin access required', 'A Customer cannot price a request');
select pg_temp.act_as('10000000-0000-4000-8000-000000006401');
select throws_ok($$select public.admin_issue_quote('10000000-0000-4000-8000-000000006411', gen_random_uuid(), 350000, 'Clean one washing machine', 48)$$,
  '42501', 'admin access required', 'Reading the Admin does not allow pricing');
reset role;
insert into nestscout_private.admin_qualification_grants (user_id) values ('10000000-0000-4000-8000-000000006401');
select pg_temp.act_as('10000000-0000-4000-8000-000000006401');
select results_eq($$select (item->>'request_id')::uuid, item->>'area', item->>'last_outcome' from jsonb_array_elements(public.admin_quote_queue()->'items') item
    where item->>'request_id' in ('10000000-0000-4000-8000-000000006411', '10000000-0000-4000-8000-000000006398')$$,
  $$values ('10000000-0000-4000-8000-000000006411'::uuid, 'Quận 1', null::text)$$, 'The queue holds the request nobody priced and leaves out the one already agreed');
select throws_ok($$select public.admin_issue_quote('10000000-0000-4000-8000-000000006411', gen_random_uuid(), 350500, 'Clean one washing machine', 48)$$,
  '22023', 'invalid quote', 'A price is a whole number of thousands');
select throws_ok($$select public.admin_issue_quote('10000000-0000-4000-8000-000000006411', gen_random_uuid(), 350000, 'Clean', 48)$$,
  '22023', 'invalid quote', 'A price needs a written scope');
select set_config('test.staff_quote', public.admin_issue_quote('10000000-0000-4000-8000-000000006411', '10000000-0000-4000-8000-000000006412', 350000, 'Clean one washing machine, labor only', 48)::text, true);
select is(public.admin_issue_quote('10000000-0000-4000-8000-000000006411', '10000000-0000-4000-8000-000000006412', 350000, 'Clean one washing machine, labor only', 48)::text,
  current_setting('test.staff_quote'), 'Sending the same price twice issues one quote');
select throws_ok($$select public.admin_issue_quote('10000000-0000-4000-8000-000000006411', '10000000-0000-4000-8000-000000006412', 300000, 'Clean one washing machine, labor only', 48)$$,
  '22023', 'issue key conflict', 'A replay cannot carry another price');
select throws_ok($$select public.admin_issue_quote('10000000-0000-4000-8000-000000006411', gen_random_uuid(), 300000, 'Clean one washing machine, labor only', 48)$$,
  '22023', 'quote already open', 'A price waiting for the Customer is not replaced');
select is((select count(*) from jsonb_array_elements(public.admin_quote_queue()->'items') item where item->>'request_id' = '10000000-0000-4000-8000-000000006411'), 0::bigint,
  'A priced request leaves the queue');
reset role;
select throws_ok(format($$update public.service_quotes set amount_minor = 90000 where id = %L$$, current_setting('test.staff_quote')),
  '23514', 'issued quote terms cannot change', 'The staff price shown to the Customer cannot change');
select throws_ok(format($$insert into public.service_invitations(request_id, quote_id, worker_id, expires_at)
  values ('10000000-0000-4000-8000-000000006411', %L, '10000000-0000-4000-8000-000000006305', clock_timestamp() + interval '1 hour')$$, current_setting('test.staff_quote')),
  '42501', 'invitation does not match an accepted quote', 'No Worker is invited before the Customer accepts the staff price');
select is((select count(*) from public.notifications where request_id = '10000000-0000-4000-8000-000000006411' and kind = 'quote_received'
  and recipient_id = '10000000-0000-4000-8000-000000006301'), 1::bigint, 'The Customer is told once about the staff price');
select pg_temp.act_as('10000000-0000-4000-8000-000000006301');
select is(public.kael_evidence_quote_ready(current_setting('test.staff_quote')::uuid, 1), true, 'A staff price needs no AI consent');
select is(public.accept_service_quote(current_setting('test.staff_quote')::uuid, 1)::text, current_setting('test.staff_quote'), 'The Customer accepts the staff price');
reset role;
select set_config('test.staff_invite', (select id::text from public.service_invitations where request_id = '10000000-0000-4000-8000-000000006411' and state = 'open'), true);
select is((select worker_id from public.service_invitations where id = current_setting('test.staff_invite')::uuid), '10000000-0000-4000-8000-000000006305'::uuid,
  'Accepting the staff price starts the search among Workers of that service and area');
select ok((select i.created_at >= q.accepted_at from public.service_invitations i
  join public.service_quotes q on q.id = i.quote_id where i.id = current_setting('test.staff_invite')::uuid),
  'The invitation timestamp does not precede acceptance within the same transaction');
savepoint expired_staff_offer;
update nestscout_private.auto_dispatch_settings set enabled = false;
update public.service_invitations set state = 'expired' where id = current_setting('test.staff_invite')::uuid;
select is((select can_retry from nestscout_private.dispatch_state('10000000-0000-4000-8000-000000006301',
  array['10000000-0000-4000-8000-000000006411'::uuid])), false, 'A staff quote still respects the retry cooldown');
update public.service_dispatch_rounds set created_at = clock_timestamp() - interval '1 day'
  where request_id = '10000000-0000-4000-8000-000000006411';
select is((select can_retry from nestscout_private.dispatch_state('10000000-0000-4000-8000-000000006301',
  array['10000000-0000-4000-8000-000000006411'::uuid])), true, 'The Customer can retry a staff quote with fixture dispatch disabled');
rollback to expired_staff_offer;
select pg_temp.act_as('10000000-0000-4000-8000-000000006305');
select results_eq($$select scope, amount_minor, basis from public.worker_offers()$$,
  $$values ('Clean one washing machine, labor only'::text, 350000::bigint, 'staff_quote'::text)$$, 'The Worker sees the accepted staff terms');
select ok(public.accept_or_hold_service_invitation(current_setting('test.staff_invite')::uuid, current_setting('test.staff_quote')::uuid, 1, current_setting('test.staff_quote')::uuid)->>'id' is not null,
  'The Worker confirms the job');
reset role;
select is((select stage from public.service_jobs where request_id = '10000000-0000-4000-8000-000000006411' and worker_id = '10000000-0000-4000-8000-000000006305'), 'assigned',
  'Price, Customer, then Worker: the job exists only after all three');

insert into public.service_requests (id, owner_id, submission_key, service_id, description, location, area_code)
  values ('10000000-0000-4000-8000-000000006413', '10000000-0000-4000-8000-000000006301', gen_random_uuid(), 'other', 'Clean one dryer', 'Quận 1', 'hcm-quan-1');
select pg_temp.act_as('10000000-0000-4000-8000-000000006401');
select set_config('test.refused_quote', public.admin_issue_quote('10000000-0000-4000-8000-000000006413', gen_random_uuid(), 400000, 'Clean one dryer, labor only', 24)::text, true);
select pg_temp.act_as('10000000-0000-4000-8000-000000006301');
select lives_ok($$select public.reject_service_quote(current_setting('test.refused_quote')::uuid, 1)$$, 'The Customer turns the staff price down');
select pg_temp.act_as('10000000-0000-4000-8000-000000006401');
select results_eq($$select item->>'last_outcome', (item->>'last_amount_minor')::bigint from jsonb_array_elements(public.admin_quote_queue()->'items') item
    where item->>'request_id' = '10000000-0000-4000-8000-000000006413'$$,
  $$values ('rejected'::text, 400000::bigint)$$, 'A refused staff price returns to the queue with what was offered');
select lives_ok($$select public.admin_issue_quote('10000000-0000-4000-8000-000000006413', gen_random_uuid(), 350000, 'Clean one dryer, labor only', 24)$$, 'Staff can offer another price');
reset role;
select is((select max(version) from public.service_quotes where request_id = '10000000-0000-4000-8000-000000006413'), 2, 'The new price is a new version');

select * from finish();
rollback;
