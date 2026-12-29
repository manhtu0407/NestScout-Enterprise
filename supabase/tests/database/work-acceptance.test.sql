begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000c3', 'authenticated', 'authenticated');
create function public.set_actor(p_suffix text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', '00000000-0000-4000-8000-0000000000' || p_suffix, 'role', 'authenticated')::text, true);
  set local role authenticated;
end;
$$;
insert into public.worker_access_grants (user_id) values ('00000000-0000-4000-8000-0000000000b2');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values ('00000000-0000-4000-8000-0000000000b2', 'local_fixture', true);

insert into public.service_requests (id, owner_id, submission_key, description)
select ('10000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-4000-8000-0000000000a1',
  ('20000000-0000-4000-8000-00000000000' || n)::uuid, case n when 1 then 'Sơn lại phòng ngủ' else 'Completion fixture' end
from generate_series(1, 3) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
select ('30000000-0000-4000-8000-00000000000' || n)::uuid, ('10000000-0000-4000-8000-00000000000' || n)::uuid,
  1, 'Synthetic scope', 100, 'VND', now() + interval '1 day', now(), '00000000-0000-4000-8000-0000000000a1'
from generate_series(1, 3) n;
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state)
select ('40000000-0000-4000-8000-00000000000' || n)::uuid, ('10000000-0000-4000-8000-00000000000' || n)::uuid,
  ('30000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-4000-8000-0000000000b2', now() + interval '1 day', 'accepted'
from generate_series(1, 3) n;
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, version)
select ('50000000-0000-4000-8000-00000000000' || n)::uuid, ('10000000-0000-4000-8000-00000000000' || n)::uuid,
  ('30000000-0000-4000-8000-00000000000' || n)::uuid, ('40000000-0000-4000-8000-00000000000' || n)::uuid,
  '00000000-0000-4000-8000-0000000000b2', 'working', 1
from generate_series(1, 3) n;

select ok(not has_table_privilege('authenticated', 'public.service_submissions', 'update')
  and not has_table_privilege('authenticated', 'public.service_cases', 'insert'), 'Clients cannot bypass completion and case commands');
select ok(to_regprocedure('public.mark_paid(uuid)') is null, 'No customer payment confirmation operation exists');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);
select lives_ok($$select public.submit_service_work('50000000-0000-4000-8000-000000000001', 1, '60000000-0000-4000-8000-000000000001', 'Work evidence')$$,
  'Worker submits evidence');
select set_config('test.submission_id', (select id::text from public.service_submissions where job_id='50000000-0000-4000-8000-000000000001'), true);
select lives_ok($$select public.submit_service_work('50000000-0000-4000-8000-000000000001', 1, '60000000-0000-4000-8000-000000000001', 'Work evidence')$$,
  'Identical submission replay is safe');
select throws_ok($$select public.submit_service_work('50000000-0000-4000-8000-000000000001', 1, '60000000-0000-4000-8000-000000000001', 'Changed evidence')$$,
  '22023', 'submission key conflict', 'Submission key binds the evidence');
select is((select decision from public.service_submissions where job_id='50000000-0000-4000-8000-000000000001'), 'pending',
  'Worker submission is not Customer acceptance');
select throws_ok($$select public.decide_service_submission((select id from public.service_submissions where job_id='50000000-0000-4000-8000-000000000001'), 2, 'accepted', null)$$,
  '42501', 'submission unavailable', 'Worker cannot accept their own work');
select lives_ok($$select public.submit_service_work('50000000-0000-4000-8000-000000000002', 1, '60000000-0000-4000-8000-000000000002', 'Second evidence')$$,
  'A second job can be submitted');
select lives_ok($$select public.submit_service_work('50000000-0000-4000-8000-000000000003', 1, '60000000-0000-4000-8000-000000000003', 'Third evidence')$$,
  'A third job can be submitted');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c3","role":"authenticated"}', true);
select is_empty($$select 1 from public.service_submissions$$, 'Another Customer cannot read submissions');
select throws_ok($$select public.decide_service_submission(current_setting('test.submission_id')::uuid, 2, 'accepted', null)$$,
  '42501', 'submission unavailable', 'Another Customer cannot decide');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select public.decide_service_submission((select id from public.service_submissions where job_id='50000000-0000-4000-8000-000000000001'), 1, 'accepted', null)$$,
  'PGRST', nestscout_private.conflict_body('stale job'), 'A stale version cannot accept');
select lives_ok($$select public.decide_service_submission((select id from public.service_submissions where job_id='50000000-0000-4000-8000-000000000001'), 2, 'accepted', null)$$,
  'Customer accepts submitted work');
select lives_ok($$select public.decide_service_submission((select id from public.service_submissions where job_id='50000000-0000-4000-8000-000000000001'), 2, 'accepted', null)$$,
  'Acceptance replay is safe');
select is((select stage from public.service_jobs where id='50000000-0000-4000-8000-000000000001'), 'completed', 'Accepted work is completed');
select lives_ok($$select public.open_service_aftercare('50000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 'Follow-up needed')$$,
  'Owner opens a linked aftercare case');
select lives_ok($$select public.open_service_aftercare('50000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 'Follow-up needed')$$,
  'Aftercare retry is safe');
select is((select count(*)::integer from public.service_cases where kind='aftercare'), 1, 'Aftercare retry creates one case');
select is((select version from public.service_jobs where id='50000000-0000-4000-8000-000000000001'), 3, 'Aftercare does not change closed job history');
select is((select count(*)::integer from public.service_job_events where job_id='50000000-0000-4000-8000-000000000001'), 2,
  'Aftercare does not append or rewrite closed work events');
select lives_ok($$select public.decide_service_submission((select id from public.service_submissions where job_id='50000000-0000-4000-8000-000000000002'), 2, 'disputed', 'Needs review')$$,
  'Customer opens a dispute');
select throws_ok($$select public.decide_service_submission((select id from public.service_submissions where job_id='50000000-0000-4000-8000-000000000002'), 3, 'accepted', null)$$,
  '22023', 'invalid transition', 'A disputed submission cannot be accepted');
select is((select count(*)::integer from public.service_cases where kind='dispute'), 1, 'Dispute is a separate linked case');
select lives_ok($$select public.decide_service_submission((select id from public.service_submissions where job_id='50000000-0000-4000-8000-000000000003'), 2, 'revision_requested', 'Please correct')$$,
  'Customer can request a correction');
select is((select stage from public.service_jobs where id='50000000-0000-4000-8000-000000000003'), 'working', 'Correction returns work to the assigned Worker');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);
select is_empty($$select 1 from public.service_cases$$, 'Customer case details are not exposed to the Worker without a support policy');
reset role;

select public.set_actor('b2');
select lives_ok($$select public.submit_service_work('50000000-0000-4000-8000-000000000003', 3, '60000000-0000-4000-8000-000000000004', 'Corrected evidence')$$,
  'The Worker resubmits after the free correction');
select public.set_actor('a1');
select throws_ok($$select public.decide_service_submission((select id from public.service_submissions where job_id='50000000-0000-4000-8000-000000000003' and decision = 'pending'), 4, 'revision_requested', 'Again')$$,
  '22023', 'free revision used', 'Only one correction is free');
select results_eq($$select revision_used, auto_accepted, review_due_at > now() + interval '47 hours', warranty_until is null
  from public.service_job_terms(array['50000000-0000-4000-8000-000000000003'::uuid])$$, $$values (true, false, true, true)$$,
  'The Customer sees the review deadline and that the free correction is used');
select public.set_actor('c3');
select is_empty($$select * from public.service_job_terms(array['50000000-0000-4000-8000-000000000003'::uuid])$$, 'Another Customer cannot read the job terms');
select throws_ok($$select nestscout_private.sweep_submitted_work()$$, '42501', null, 'Clients cannot run the acceptance sweep');
reset role;

update public.service_submissions set review_due_at = clock_timestamp() + interval '47 hours' where decision = 'pending';
select is(nestscout_private.sweep_submitted_work(), 0, 'Work is not accepted before 48 hours');
select is_empty($$select 1 from nestscout_private.submission_reminders$$, 'No reminder is due in the first hour');
update public.service_submissions set review_due_at = clock_timestamp() + interval '45 hours' where decision = 'pending';
select nestscout_private.sweep_submitted_work();
select nestscout_private.sweep_submitted_work();
update public.service_submissions set review_due_at = clock_timestamp() + interval '1 hour' where decision = 'pending';
select nestscout_private.sweep_submitted_work();
select results_eq($$select hours from nestscout_private.submission_reminders order by hours$$, $$values (2), (42)$$,
  'Each reminder is sent once and a late sweep sends only the newest');
select is((select count(*)::integer from public.notifications where title = 'Nhắc bạn nghiệm thu' and recipient_id = '00000000-0000-4000-8000-0000000000a1'), 2,
  'The Customer receives both reminders');
update public.service_submissions set review_due_at = clock_timestamp() - interval '1 minute';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select public.decide_service_submission((select id from public.service_submissions where job_id='50000000-0000-4000-8000-000000000003' and decision = 'pending'), 4, 'disputed', 'Too late')$$,
  '22023', 'review window closed', 'A late dispute cannot block automatic acceptance');
reset role;
select is(nestscout_private.sweep_submitted_work(), 1, 'Unanswered work is accepted after 48 hours');
select is(nestscout_private.sweep_submitted_work(), 0, 'A second sweep accepts nothing again');
select results_eq($$select j.stage, s.decision, s.auto_accepted from public.service_jobs j join public.service_submissions s on s.job_id = j.id
  where j.id in ('50000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000003') and s.decision <> 'revision_requested' order by j.id$$,
  $$values ('submitted', 'disputed', false), ('completed', 'accepted', true)$$,
  'Disputed work is never accepted automatically');
select results_eq($$select event, actor_id::text from public.service_job_events where job_id = '50000000-0000-4000-8000-000000000003' order by version desc limit 1$$,
  $$values ('auto_accepted', '00000000-0000-4000-8000-0000000000a1')$$, 'Automatic acceptance has its own event');
select is((select count(*)::integer from public.notifications where title = 'Đơn đã tự động nghiệm thu' and recipient_id = '00000000-0000-4000-8000-0000000000b2'), 1,
  'The Worker is told about the automatic acceptance');
select throws_ok($$update public.service_submissions set auto_accepted = true where decision = 'disputed'$$, '23514', null, 'Only accepted work can be marked automatic');
select is((select count(*)::integer from cron.job where jobname = 'nestscout-submitted-work-sweeper'), 1, 'The acceptance sweep is scheduled once');

select is(nestscout_private.service_warranty(s), w, 'Warranty period of ' || s) from (values ('electric', interval '30 days'), ('paint', interval '90 days'),
  ('house-cleaning', interval '48 hours'), ('sofa', interval '48 hours')) x (s, w);
select is(nestscout_private.request_warranty(s, d), w, 'Warranty promised for ' || d) from (values
  ('minor-repair', 'Sơn lại tường phòng ngủ 15m2 bị bong tróc', interval '90 days'), ('other', 'son lai cong sat', interval '90 days'),
  ('water', 'Chống thấm trần nhà vệ sinh', interval '90 days'), (null, 'Cần sơn phòng khách', interval '90 days'),
  ('minor-repair', 'Cửa sơn trắng bị kẹt khóa', interval '30 days'), ('minor-repair', 'Treo tivi sau khi sơn lại tường', interval '30 days'),
  ('minor-repair', 'Trám lỗ khoan, không cần sơn lại tường', interval '30 days'), ('electric', 'Lắp đèn, tường mới sơn lại', interval '30 days'),
  ('house-cleaning', 'Dọn nhà mới sơn lại phòng', interval '48 hours')) x (s, d, w);
select ok((select warranty_until between now() + interval '89 days' and clock_timestamp() + interval '90 days' from public.service_jobs
  where id = '50000000-0000-4000-8000-000000000001'), 'Finished painting work keeps the longer warranty even when it was filed as a small repair');
select ok((select warranty_until between now() + interval '29 days' and clock_timestamp() + interval '30 days' from public.service_jobs
  where id = '50000000-0000-4000-8000-000000000003'), 'Completion starts the warranty');
update public.service_jobs set warranty_until = clock_timestamp() - interval '1 minute' where id in ('50000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000003');
select public.set_actor('a1');
select throws_ok($$select public.open_service_aftercare('50000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000003', 'Too late')$$,
  '22023', 'warranty expired', 'Aftercare closes with the warranty');
select lives_ok($$select public.open_service_aftercare('50000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 'Follow-up needed')$$,
  'A retry of an accepted aftercare request stays safe after the warranty');
reset role;

select * from finish();
rollback;
