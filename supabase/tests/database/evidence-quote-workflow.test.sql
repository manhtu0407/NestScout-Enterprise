begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id,aud,role,raw_app_meta_data) values
  ('10000000-0000-4000-8000-000000006301','authenticated','authenticated','{"test_role":"customer","test_run":"run-1"}'),
  ('10000000-0000-4000-8000-000000006302','authenticated','authenticated','{"test_role":"worker","test_run":"run-1"}'),
  ('10000000-0000-4000-8000-000000006303','authenticated','authenticated','{"test_role":"worker","test_run":"run-1"}'),
  ('10000000-0000-4000-8000-000000006304','authenticated','authenticated','{"test_role":"worker","test_run":"run-1"}'),
  ('10000000-0000-4000-8000-000000006305','authenticated','authenticated','{"test_role":"worker","test_run":"run-1"}'),
  ('10000000-0000-4000-8000-000000006300','authenticated','authenticated','{}');
insert into public.worker_access_grants(user_id) values ('10000000-0000-4000-8000-000000006302'),('10000000-0000-4000-8000-000000006303'),('10000000-0000-4000-8000-000000006300'),('10000000-0000-4000-8000-000000006304'),('10000000-0000-4000-8000-000000006305');
insert into nestscout_private.worker_dispatch_eligibility(user_id,basis,active) values
  ('10000000-0000-4000-8000-000000006302','local_fixture',true),('10000000-0000-4000-8000-000000006303','local_fixture',true),('10000000-0000-4000-8000-000000006300','local_fixture',true),('10000000-0000-4000-8000-000000006304','local_fixture',true),('10000000-0000-4000-8000-000000006305','local_fixture',true);
insert into public.consent_events(user_id,purpose,granted,policy_version)
values ('10000000-0000-4000-8000-000000006301','ai_sharing',true,'2026-11-09');
insert into public.worker_public_profiles(worker_id,display_name,trade,area,experience_years,about,skills,service_ids,accepting_jobs)
values ('10000000-0000-4000-8000-000000006300','Untagged Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],true),
  ('10000000-0000-4000-8000-000000006302','Test Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],true),
  ('10000000-0000-4000-8000-000000006303','Another Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],true),
  ('10000000-0000-4000-8000-000000006304','Third Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],true),
  ('10000000-0000-4000-8000-000000006305','Fourth Worker','Plumbing','District 7',5,'Test plumbing',array['Tap repairs'],array['water'],true);
insert into public.service_requests(id,owner_id,submission_key,service_id,description,location)
values ('10000000-0000-4000-8000-000000006308','10000000-0000-4000-8000-000000006301',gen_random_uuid(),'water','Repair one leaking tap','District 7');
insert into public.service_quotes(id,request_id,version,scope,amount_minor,currency,expires_at,basis,price_provenance)
values ('10000000-0000-4000-8000-000000006310','10000000-0000-4000-8000-000000006308',1,'Tap repair, labor only',140000,'VND',clock_timestamp()+interval '1 hour','kael_evidence','{}');
insert into nestscout_private.service_quote_scope_reviews(quote_id,worker_id,attested_terms)
select id,'10000000-0000-4000-8000-000000006302',nestscout_private.kael_quote_terms(q) from public.service_quotes q where q.id='10000000-0000-4000-8000-000000006310';

set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006301","role":"authenticated"}';
select is(public.kael_evidence_quote_ready('10000000-0000-4000-8000-000000006310',1),false,'Unsigned terms are not ready for Customer approval');
select throws_ok($$select public.accept_service_quote('10000000-0000-4000-8000-000000006310',1)$$,'22023','production pricing unavailable',
  'Customer cannot dispatch an unsigned proposal');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006303","role":"authenticated"}';
select is(public.worker_scope_proposals(),'[]'::jsonb,'Only the selected reviewer sees the terms');
select is(public.worker_decide_quote_scope('10000000-0000-4000-8000-000000006310',1,true)->>'status','unavailable','Another Worker cannot agree');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006302","role":"authenticated"}';
select is(public.worker_counter_quote_scope('10000000-0000-4000-8000-000000006310',1,160000,'Same repair with standard access')->>'status','countered','Worker can submit a reasoned counter');
select is(public.worker_counter_quote_scope('10000000-0000-4000-8000-000000006310',1,160000,'Same repair with standard access')->>'status','countered','Exact counter replay is stable');
select is(public.worker_decide_quote_scope('10000000-0000-4000-8000-000000006310',1,true)->>'status','stale','A counter is not an agreement');
reset role;
select is((select count(*) from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308'),0::bigint,'A counter cannot dispatch');
insert into public.service_quotes(id,request_id,version,scope,amount_minor,currency,expires_at,basis,price_provenance)
values ('10000000-0000-4000-8000-000000006311','10000000-0000-4000-8000-000000006308',2,'Tap repair, labor only',160000,'VND',clock_timestamp()+interval '1 hour','kael_evidence','{}');
insert into nestscout_private.service_quote_scope_reviews(quote_id,worker_id,attested_terms)
select id,'10000000-0000-4000-8000-000000006302',nestscout_private.kael_quote_terms(q) from public.service_quotes q where q.id='10000000-0000-4000-8000-000000006311';
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006302","role":"authenticated"}';
select is(public.worker_decide_quote_scope('10000000-0000-4000-8000-000000006311',1,true)->>'status','stale','Worker must confirm the new exact version');
select is(public.worker_decide_quote_scope('10000000-0000-4000-8000-000000006311',2,true)->>'status','agreed','Worker can agree the new scope and price');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006301","role":"authenticated"}';
select is(public.kael_evidence_quote_ready('10000000-0000-4000-8000-000000006311',2),true,'Customer can review the version that the Worker agreed to');
select is(public.accept_service_quote('10000000-0000-4000-8000-000000006311',2),'10000000-0000-4000-8000-000000006311'::uuid,'Customer approves exact scope and price');
select is(public.accept_service_quote('10000000-0000-4000-8000-000000006311',2),'10000000-0000-4000-8000-000000006311'::uuid,'Customer approval replays without dispatching again');
reset role;
select is((select count(*) from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and worker_id='10000000-0000-4000-8000-000000006302' and state='open'),1::bigint,'Official dispatch goes once to the signing Worker');
select throws_ok($$insert into public.service_invitations(request_id,quote_id,worker_id,expires_at)
  values ('10000000-0000-4000-8000-000000006308','10000000-0000-4000-8000-000000006311',
    '10000000-0000-4000-8000-000000006303',clock_timestamp()+interval '1 hour')$$,
  '42501','invitation does not match the agreed quote reviewer','A different Worker cannot be invited to the agreed quote');
select is((select count(*) from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308'),0::bigint,'Customer approval does not book');
select set_config('test.evidence_invite',coalesce((select id::text from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308'),''),true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006303","role":"authenticated"}';
select is((select count(*) from public.worker_offers()),0::bigint,'Another Worker cannot see the official invitation');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006302","role":"authenticated"}';
select is((select count(*) from public.worker_offers() where quote_id='10000000-0000-4000-8000-000000006311'),1::bigint,'Worker receives the exact agreed terms');
select set_config('test.evidence_job',public.accept_or_hold_service_invitation(nullif(current_setting('test.evidence_invite'),'')::uuid,
  '10000000-0000-4000-8000-000000006311',2,'10000000-0000-4000-8000-000000006311')->>'id',true);
select is(public.accept_or_hold_service_invitation(nullif(current_setting('test.evidence_invite'),'')::uuid,'10000000-0000-4000-8000-000000006311',2,'10000000-0000-4000-8000-000000006311')->>'kind',
  'job','Second Worker confirmation replays the authoritative job');
reset role;
select is((select count(*) from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308' and quote_id='10000000-0000-4000-8000-000000006311' and id::text=current_setting('test.evidence_job')
  and worker_id='10000000-0000-4000-8000-000000006302' and stage='assigned'),1::bigint,'Exactly one assigned job binds the exact quote and the Worker');
select is((select count(*) from public.service_booking_holds where request_id='10000000-0000-4000-8000-000000006308'),0::bigint,'No booking hold or collection flow is created');
select set_config('test.first_reference',(select order_reference from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308'),true);
select is(current_setting('test.first_reference') ~ '^NS(-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$',true,'The first job carries a canonical Order Reference');
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006302","role":"authenticated"}';
select is(public.release_service_job(current_setting('test.evidence_job')::uuid,1,'10000000-0000-4000-8000-000000006320','unavailable',null)->>'outcome','released','The signing Worker releases the agreed job');
reset role;
select is((select count(*) from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308'),0::bigint,'Release leaves no job while the replacement is pending');
select is((select count(*) from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and worker_id='10000000-0000-4000-8000-000000006303' and state='open'),0::bigint,'The replacement is not invited before agreeing to the exact terms');
select is((select count(*) from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and worker_id in ('10000000-0000-4000-8000-000000006302','10000000-0000-4000-8000-000000006300') and state='open'),0::bigint,'Neither the releasing Worker nor an untagged Worker is invited');
select is((select worker_id from nestscout_private.service_quote_scope_reviews where quote_id='10000000-0000-4000-8000-000000006311'),'10000000-0000-4000-8000-000000006303'::uuid,'The pending review is addressed to the replacement');
select is((select decision from nestscout_private.service_quote_scope_reviews where quote_id='10000000-0000-4000-8000-000000006311'),null,'The replacement has not inherited the original agreement');
select is((select count(*) from nestscout_private.service_quote_reviewer_handoffs where quote_id='10000000-0000-4000-8000-000000006311' and from_worker_id='10000000-0000-4000-8000-000000006302' and to_worker_id='10000000-0000-4000-8000-000000006303' and reason='worker_released' and state='pending' and from_decision='agreed' and from_decided_at is not null),1::bigint,'The original agreement is archived with the handoff');
select is((select from_attested_terms from nestscout_private.service_quote_reviewer_handoffs where quote_id='10000000-0000-4000-8000-000000006311'),(select nestscout_private.kael_quote_terms(q) from public.service_quotes q where q.id='10000000-0000-4000-8000-000000006311'),'The archived terms equal the current exact terms');
select is((select count(*) from public.service_quotes where request_id='10000000-0000-4000-8000-000000006308'),2::bigint,'Release creates no new quote');
select is((select accepted_at is not null from public.service_quotes where id='10000000-0000-4000-8000-000000006311'),true,'The Customer approval of the unchanged terms is preserved');
select throws_ok($$insert into public.service_invitations(request_id,quote_id,worker_id,expires_at)
  values ('10000000-0000-4000-8000-000000006308','10000000-0000-4000-8000-000000006311','10000000-0000-4000-8000-000000006303',clock_timestamp()+interval '1 hour')$$,
  '42501','invitation does not match the agreed quote reviewer','No invitation can bypass the replacement agreement');
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006302","role":"authenticated"}';
select is(public.worker_decide_quote_scope('10000000-0000-4000-8000-000000006311',2,true)->>'status','unavailable','The releasing Worker cannot re-agree');
select is((select count(*) from public.worker_offers()),0::bigint,'The released Worker sees no offer');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006300","role":"authenticated"}';
select is(public.worker_decide_quote_scope('10000000-0000-4000-8000-000000006311',2,true)->>'status','unavailable','An undesignated Worker cannot agree');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006303","role":"authenticated"}';
select is(jsonb_array_length(public.worker_scope_proposals()),1,'The replacement is shown the exact scope, price and version');
select is(public.worker_decide_quote_scope('10000000-0000-4000-8000-000000006311',99,true)->>'status','stale','A stale quote version cannot be agreed');
select is(public.worker_decide_quote_scope('10000000-0000-4000-8000-000000006311',2,true)->>'status','agreed','The replacement explicitly agrees to the exact quote');
reset role;
select is((select count(*) from nestscout_private.service_quote_reviewer_handoffs where quote_id='10000000-0000-4000-8000-000000006311' and state='agreed'),1::bigint,'The handoff records the replacement agreement');
select is((select count(*) from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and worker_id='10000000-0000-4000-8000-000000006303' and quote_id='10000000-0000-4000-8000-000000006311' and state='open'),1::bigint,'Only after agreeing is the replacement invited');
select set_config('test.replacement_invite',(select id::text from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and worker_id='10000000-0000-4000-8000-000000006303' and state='open'),true);
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006303","role":"authenticated"}';
select is((select count(*) from public.worker_offers() where quote_id='10000000-0000-4000-8000-000000006311'),1::bigint,'The replacement sees the offer');
select set_config('test.replacement_job',public.accept_or_hold_service_invitation(current_setting('test.replacement_invite')::uuid,'10000000-0000-4000-8000-000000006311',2,'10000000-0000-4000-8000-000000006311')->>'id',true);
reset role;
select is((select count(*) from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308'),1::bigint,'Exactly one replacement job exists');
select is((select order_reference from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308' and worker_id='10000000-0000-4000-8000-000000006303' and quote_id='10000000-0000-4000-8000-000000006311' and stage='assigned'),current_setting('test.first_reference'),'The replacement job keeps the original Order Reference');
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006303","role":"authenticated"}';
select set_config('test.repeat_job',coalesce(public.accept_or_hold_service_invitation(current_setting('test.replacement_invite')::uuid,'10000000-0000-4000-8000-000000006311',2,'10000000-0000-4000-8000-000000006311')->>'id',''),true);
reset role;
select is(current_setting('test.repeat_job'),current_setting('test.replacement_job'),'A repeated confirmation returns the same job');
select is((select count(*) from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308'),1::bigint,'A repeated confirmation creates no second job');
select is((select count(*) from nestscout_private.service_order_references where request_id='10000000-0000-4000-8000-000000006308'),1::bigint,'A repeated confirmation creates no second Order Reference');
select is(nestscout_private.dispatch_request('10000000-0000-4000-8000-000000006308','10000000-0000-4000-8000-000000006311','recovery')->>'outcome','already_assigned','A further dispatch cannot create a second job');
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006303","role":"authenticated"}';
select is(public.release_service_job(current_setting('test.replacement_job')::uuid,1,'10000000-0000-4000-8000-000000006321','unavailable',null)->>'outcome','released','The replacement releases the job');
reset role;
select is((select to_worker_id from nestscout_private.service_quote_reviewer_handoffs where quote_id='10000000-0000-4000-8000-000000006311' and state='pending'),'10000000-0000-4000-8000-000000006304'::uuid,'A second handoff is addressed to the next eligible Worker');
select is((select from_decision from nestscout_private.service_quote_reviewer_handoffs where quote_id='10000000-0000-4000-8000-000000006311' and from_worker_id='10000000-0000-4000-8000-000000006303'),'agreed','The replacement own agreement is archived, not reused');
select is((select decision from nestscout_private.service_quote_scope_reviews where quote_id='10000000-0000-4000-8000-000000006311'),null,'The next Worker starts undecided');
update nestscout_private.service_quote_reviewer_handoffs set expires_at=clock_timestamp()-interval '1 minute' where quote_id='10000000-0000-4000-8000-000000006311' and state='pending';
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006304","role":"authenticated"}';
select is(public.worker_decide_quote_scope('10000000-0000-4000-8000-000000006311',2,true)->>'status','stale','An expired replacement offer cannot be agreed');
reset role;
select ok(nestscout_private.sweep_expired_invitations(10)>=1,'The sweeper resolves the expired replacement offer');
select is((select count(*) from nestscout_private.service_quote_reviewer_handoffs where quote_id='10000000-0000-4000-8000-000000006311' and to_worker_id='10000000-0000-4000-8000-000000006304' and state='expired'),1::bigint,'The lapsed handoff is marked expired');
select is((select to_worker_id from nestscout_private.service_quote_reviewer_handoffs where quote_id='10000000-0000-4000-8000-000000006311' and state='pending'),'10000000-0000-4000-8000-000000006305'::uuid,'The sweeper hands the quote to the next Worker');
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000006305","role":"authenticated"}';
select is(public.worker_decide_quote_scope('10000000-0000-4000-8000-000000006311',2,false)->>'status','declined','The next Worker declines');
reset role;
select is((select count(*) from nestscout_private.service_quote_reviewer_handoffs where quote_id='10000000-0000-4000-8000-000000006311' and to_worker_id='10000000-0000-4000-8000-000000006305' and state='declined'),1::bigint,'The decline is recorded');
select is((select count(*) from public.service_jobs where request_id='10000000-0000-4000-8000-000000006308'),0::bigint,'No job or invitation exists after every Worker lapsed or declined');
select is((select count(*) from public.service_invitations where request_id='10000000-0000-4000-8000-000000006308' and state='open'),0::bigint,'No open invitation remains');
select is((select reference from nestscout_private.service_order_references where request_id='10000000-0000-4000-8000-000000006308'),current_setting('test.first_reference'),'The Order Reference is unchanged after repeated handoffs');
insert into nestscout_private.service_quote_reviewer_handoffs (quote_id, request_id, from_worker_id, to_worker_id, reason, expires_at)
  values ('10000000-0000-4000-8000-000000006311', '10000000-0000-4000-8000-000000006308', '10000000-0000-4000-8000-000000006305', '10000000-0000-4000-8000-000000006304', 'expired', clock_timestamp() - interval '1 minute');
update nestscout_private.booking_v3_settings set enabled = true;
select ok(nestscout_private.sweep_expired_invitations(10) >= 1, 'The sweeper handles a lapsed replacement offer even while dispatch is disabled');
select is((select count(*) from nestscout_private.service_quote_reviewer_handoffs where request_id = '10000000-0000-4000-8000-000000006308' and state = 'pending'), 0::bigint,
  'A lapsed replacement offer never stays pending when dispatch is disabled');
select is(nestscout_private.sweep_expired_invitations(10), 0, 'The next sweep has nothing left to retry');
reset role;
insert into public.service_requests (id, owner_id, submission_key, service_id, description, location, area_code)
  values ('10000000-0000-4000-8000-000000006398', '10000000-0000-4000-8000-000000006301', gen_random_uuid(), 'water', 'Repair one tap', 'Quận 7', 'hcm-quan-7');
update public.worker_public_profiles set accepting_jobs = worker_id in ('10000000-0000-4000-8000-000000006304', '10000000-0000-4000-8000-000000006305'),
  area_codes = case worker_id when '10000000-0000-4000-8000-000000006304' then array['hcm-quan-1'] else array['hcm-quan-7'] end;
select is(nestscout_private.kael_evidence_reviewer('10000000-0000-4000-8000-000000006301', 'water', '10000000-0000-4000-8000-000000006398', null, null),
  '10000000-0000-4000-8000-000000006305'::uuid, 'Kael asks a worker of the requested area');
update public.worker_public_profiles set area_codes = array['hcm-quan-1'] where worker_id = '10000000-0000-4000-8000-000000006305';
select is(nestscout_private.kael_evidence_reviewer('10000000-0000-4000-8000-000000006301', 'water', '10000000-0000-4000-8000-000000006398', null, null),
  null, 'Kael finds nobody when every worker serves another area');

select * from finish();
rollback;
