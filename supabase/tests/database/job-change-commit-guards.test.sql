begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000c3', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000d4', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values ('00000000-0000-4000-8000-0000000000b2');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values ('00000000-0000-4000-8000-0000000000b2', 'local_fixture', true);
insert into nestscout_private.operator_grants (user_id, basis, reference, expires_at)
  values ('00000000-0000-4000-8000-0000000000d4', 'beta_program', 'commit-guard-fixture', now() + interval '30 days');

insert into public.consent_events (user_id, purpose, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000000a1', 'ai_sharing', true, '2026-11-09'),
  ('00000000-0000-4000-8000-0000000000b2', 'ai_sharing', true, '2026-11-09');

insert into public.service_requests (id, owner_id, submission_key, description)
select ('10000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-4000-8000-0000000000a1',
  ('20000000-0000-4000-8000-00000000000' || n)::uuid, 'Commit guard fixture'
from generate_series(1, 8) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
select ('30000000-0000-4000-8000-00000000000' || n)::uuid, ('10000000-0000-4000-8000-00000000000' || n)::uuid,
  1, 'Original fixture scope', 100, 'VND', now() + interval '1 day', now(), '00000000-0000-4000-8000-0000000000a1'
from generate_series(1, 8) n;
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state)
select ('40000000-0000-4000-8000-00000000000' || n)::uuid, ('10000000-0000-4000-8000-00000000000' || n)::uuid,
  ('30000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-4000-8000-0000000000b2', now() + interval '1 day', 'accepted'
from generate_series(1, 8) n;
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, version)
select ('50000000-0000-4000-8000-00000000000' || n)::uuid, ('10000000-0000-4000-8000-00000000000' || n)::uuid,
  ('30000000-0000-4000-8000-00000000000' || n)::uuid, ('40000000-0000-4000-8000-00000000000' || n)::uuid,
  '00000000-0000-4000-8000-0000000000b2',
  case when n = 6 then 'submitted' when n = 7 then 'completed' when n = 3 then 'en_route' else 'arrived' end, case when n in (6, 7) then 2 else 1 end
from generate_series(1, 8) n;
insert into public.service_submissions (id, job_id, submitted_by, submission_key, submitted_from_version, evidence)
values ('60000000-0000-4000-8000-000000000006', '50000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-0000000000b2',
  '70000000-0000-4000-8000-000000000006', 1, 'Fixture evidence');

create function public.tst_as(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', p_sub), true);
$$;
create function public.tst_svc() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;
create function public.tst_ctx(p_actor uuid, p_mode text, p_n integer) returns jsonb language plpgsql as $$
declare
  v_run jsonb;
  v_task jsonb;
begin
  perform public.tst_svc();
  v_run := public.kael_start_run(p_actor, ('24000000-0000-4000-8000-0000000000' || lpad(p_n::text, 2, '0'))::uuid, null, p_mode, 'Yêu cầu ' || p_n);
  v_task := public.kael_save_task(p_actor, null, (v_run ->> 'conversation_id')::uuid, (v_run ->> 'run_id')::uuid, null, 'Việc ' || p_n, 'workflow_action', 'running', '', '{}'::jsonb, 'created');
  return jsonb_build_object('run', v_run ->> 'run_id', 'conversation', v_run ->> 'conversation_id', 'task', v_task #>> '{task,id}', 'n', p_n);
end;
$$;
create function public.tst_propose(p_actor uuid, p_ctx jsonb, p_tool text, p_args jsonb, p_fp text) returns jsonb language sql as $$
  select public.kael_request_approval(p_actor, (p_ctx ->> 'run')::uuid, (p_ctx ->> 'task')::uuid, 1, p_tool,
    p_args || jsonb_build_object('task_id', p_ctx ->> 'task'), repeat(p_fp, 64), 'Tóm tắt', '{}'::jsonb, 600);
$$;
create function public.tst_next_run(p_actor uuid, p_ctx jsonb, p_slot integer) returns uuid language plpgsql as $$
begin
  perform public.kael_finish_run(p_actor, (p_ctx ->> 'run')::uuid, 'completed', 'Bạn xác nhận nhé', true, null, null, 0, 0, 1, null);
  return (public.kael_start_run(p_actor, ('24100000-0000-4000-8000-0000000000' || lpad(p_slot::text, 2, '0'))::uuid,
    (p_ctx ->> 'conversation')::uuid, (select mode from public.kael_conversations where id = (p_ctx ->> 'conversation')::uuid), 'Đồng ý') ->> 'run_id')::uuid;
end;
$$;
create function public.tst_ver(p_job uuid) returns integer language sql as $$ select j.version from public.service_jobs j where j.id = p_job; $$;

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select throws_ok($$select public.request_job_change('50000000-0000-4000-8000-000000000001', 'cancel', null, 'Đổi ý', 2)$$,
  'PGRST', nestscout_private.conflict_body('stale job'), 'A proposal bound to a version the job no longer has is refused at commit');
select throws_ok($$select public.request_job_change('50000000-0000-4000-8000-000000000001', 'cancel', null, 'Đổi ý', 0)$$,
  '22023', 'invalid change request', 'A non-positive expected version is refused');
select set_config('test.ch1', public.request_job_change('50000000-0000-4000-8000-000000000001', 'cancel', null, 'Đổi ý', 1)::text, true);
select ok(current_setting('test.ch1')::uuid is not null, 'A proposal bound to the current version is recorded');
reset role;
select is((select count(*)::integer from public.job_change_requests where job_id = '50000000-0000-4000-8000-000000000001'), 1,
  'The refused proposals recorded nothing');

update public.service_jobs set version = version + 1 where id = '50000000-0000-4000-8000-000000000001';
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select throws_ok(format('select public.decide_job_change(%L, %L, 1)', current_setting('test.ch1'), 'declined'),
  'PGRST', nestscout_private.conflict_body('stale job'), 'A decision bound to a version the job no longer has is refused at commit');
reset role;
select is((select status from public.job_change_requests where id = current_setting('test.ch1')::uuid), 'pending',
  'The refused decision left the proposal pending');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select is(public.decide_job_change(current_setting('test.ch1')::uuid, 'declined', 2), 'declined', 'A decision bound to the current version is recorded');
select public.tst_as('00000000-0000-4000-8000-0000000000c3');
select throws_ok(format('select public.decide_job_change(%L, %L)', current_setting('test.ch1'), 'agreed'),
  '42501', 'change not available', 'A stranger cannot decide a proposal');
reset role;

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select set_config('test.ch2', public.request_job_change('50000000-0000-4000-8000-000000000002', 'cancel', null, 'Hủy khi chưa có sự cố', 1)::text, true);
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select ok(public.pause_service_job('50000000-0000-4000-8000-000000000002', 1, 'safety_concern') > 0, 'The Worker raises a safety stop after the proposal was made');
select throws_ok(format('select public.decide_job_change(%L, %L)', current_setting('test.ch2'), 'agreed'),
  '22023', 'safety stop active', 'B12: an agreed cancellation cannot remove a job while a safety stop is active');
select throws_ok(format('select public.decide_job_change(%L, %L, %s)', current_setting('test.ch2'), 'agreed', public.tst_ver('50000000-0000-4000-8000-000000000002')),
  '22023', 'safety stop active', 'B12: the refusal does not depend on the version binding');
reset role;
select is((select count(*)::integer from public.service_jobs where id = '50000000-0000-4000-8000-000000000002'), 1, 'B12: the job under a safety stop is untouched');
select is((select status from public.job_change_requests where id = current_setting('test.ch2')::uuid), 'pending', 'B12: the refused agreement left the proposal pending');
select is((select count(*)::integer from public.service_job_releases where job_id = '50000000-0000-4000-8000-000000000002'), 0, 'B12: no release record was written');
select is((select count(*)::integer from nestscout_private.service_refunds r join public.service_deposit_intents i on i.id = r.intent_id
  where i.request_id = '10000000-0000-4000-8000-000000000002'), 0, 'B12: no refund was queued by the refused agreement');

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select throws_ok($$select public.request_job_change('50000000-0000-4000-8000-000000000002', 'cancel', null, 'Thử lại')$$,
  '22023', 'safety stop active', 'B12: no new proposal can be made while a safety stop is active');
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select throws_ok(format('select public.decide_job_change(%L, %L)', current_setting('test.ch2'), 'withdrawn'),
  '42501', 'wrong party', 'Only the requester withdraws a proposal');
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select is(public.decide_job_change(current_setting('test.ch2')::uuid, 'withdrawn'), 'withdrawn', 'The requester can still withdraw a proposal during a safety stop');
reset role;

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select set_config('test.ch3', public.request_job_change('50000000-0000-4000-8000-000000000003', 'reschedule', now() + interval '2 days', 'Dời lịch')::text, true);
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select ok(public.pause_service_job('50000000-0000-4000-8000-000000000003', 1, 'safety_concern') > 0, 'The Worker raises a safety stop on the second job');
select throws_ok(format('select public.decide_job_change(%L, %L)', current_setting('test.ch3'), 'agreed'),
  '22023', 'safety stop active', 'B12: an agreed reschedule cannot proceed while a safety stop is active');
reset role;
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000b2', 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch3'), 'job_id', '50000000-0000-4000-8000-000000000003', 'job_version', public.tst_ver('50000000-0000-4000-8000-000000000003'), 'decision', 'agreed')),
  'Kael cannot be asked to agree a change while a safety stop is active');
select ok(nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000b2', 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch3'), 'job_id', '50000000-0000-4000-8000-000000000003', 'job_version', public.tst_ver('50000000-0000-4000-8000-000000000003'), 'decision', 'declined')),
  'Kael may still be asked to decline a change during a safety stop');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000003', 'job_version', public.tst_ver('50000000-0000-4000-8000-000000000003'), 'kind', 'cancel', 'reason', 'x')),
  'Kael cannot be asked to propose a change while a safety stop is active');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select is(public.decide_job_change(current_setting('test.ch3')::uuid, 'declined'), 'declined', 'A proposal can still be declined during a safety stop');
reset role;

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select set_config('test.ch4', public.request_job_change('50000000-0000-4000-8000-000000000004', 'cancel', null, 'Hủy sau khi dọn an toàn', 1)::text, true);
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select ok(public.pause_service_job('50000000-0000-4000-8000-000000000004', 1, 'safety_concern') > 0, 'The Worker raises a safety stop on the third job');
select public.tst_as('00000000-0000-4000-8000-0000000000d4');
select is(public.operator_clear_safety_stop('50000000-0000-4000-8000-000000000004', 'Hazard removed on inspection', '99900000-0000-4000-8000-000000000004') ->> 'cleared', 'true',
  'An authorized operator clears the safety stop');
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select is(public.decide_job_change(current_setting('test.ch4')::uuid, 'agreed'), 'agreed', 'After operator clearance the agreed cancellation proceeds');
reset role;
select is((select count(*)::integer from public.service_jobs where id = '50000000-0000-4000-8000-000000000004'), 0, 'The cleared job was released by agreement');

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select throws_ok($$select public.decide_service_submission('60000000-0000-4000-8000-000000000006', 2, 'disputed', 'Worker dispute')$$,
  '42501', 'submission unavailable', 'A Worker has no command to open a dispute on their own submission');
select throws_ok($$select public.open_service_aftercare('50000000-0000-4000-8000-000000000007', gen_random_uuid(), 'Worker aftercare')$$,
  '42501', 'job unavailable', 'A Worker has no command to open aftercare');
select throws_ok($$insert into public.service_cases (job_id, kind, opened_by, operation_key, reason)
  values ('50000000-0000-4000-8000-000000000007', 'aftercare', '00000000-0000-4000-8000-0000000000b2', gen_random_uuid(), 'direct')$$,
  '42501', 'permission denied for table service_cases', 'A Worker cannot write a case row directly');
select public.tst_as('00000000-0000-4000-8000-0000000000c3');
select throws_ok($$select public.decide_service_submission('60000000-0000-4000-8000-000000000006', 2, 'disputed', 'Stranger dispute')$$,
  '42501', 'submission unavailable', 'A stranger cannot open a dispute');
select throws_ok($$select public.open_service_aftercare('50000000-0000-4000-8000-000000000007', gen_random_uuid(), 'Stranger aftercare')$$,
  '42501', 'job unavailable', 'A stranger cannot open aftercare');
reset role;
select is((select count(*)::integer from public.service_cases where job_id in ('50000000-0000-4000-8000-000000000006', '50000000-0000-4000-8000-000000000007')), 0,
  'The denied attempts created no case');

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select set_config('test.ch5', public.request_job_change('50000000-0000-4000-8000-000000000005', 'cancel', null, 'Hủy trước khi có sự cố', 1)::text, true);
reset role;
select public.tst_svc();
select set_config('test.k1', public.tst_ctx('00000000-0000-4000-8000-0000000000b2', 'worker', 11)::text, true);
select set_config('test.p1', public.tst_propose('00000000-0000-4000-8000-0000000000b2', current_setting('test.k1')::jsonb, 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch5'), 'job_id', '50000000-0000-4000-8000-000000000005', 'job_version', 1, 'decision', 'agreed'), 'e')::text, true);
select is(current_setting('test.p1')::jsonb ->> 'status', 'ok', 'The Worker proposes agreement for explicit approval while the job is safe');
select set_config('test.k1r', public.tst_next_run('00000000-0000-4000-8000-0000000000b2', current_setting('test.k1')::jsonb, 11)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000b2', current_setting('test.k1r')::uuid,
  (current_setting('test.p1')::jsonb ->> 'approval_id')::uuid, repeat('e', 64), array['job_change_decision']) ->> 'status', 'ok',
  'The approval is consumed while the job is still at the approved version');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select ok(public.pause_service_job('50000000-0000-4000-8000-000000000005', 1, 'safety_concern') > 0, 'The job moves on between consumption and execution');
select throws_ok(format('select public.decide_job_change(%L, %L, 1)', current_setting('test.ch5'), 'agreed'),
  'PGRST', nestscout_private.conflict_body('stale job'), 'The approved effect is refused at commit because the job is no longer at the approved version');
reset role;
select is((select count(*)::integer from public.service_jobs where id = '50000000-0000-4000-8000-000000000005'), 1, 'The refused effect changed nothing');
select is((select status from public.job_change_requests where id = current_setting('test.ch5')::uuid), 'pending', 'The proposal is still pending after the refused effect');
select public.tst_svc();
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000b2', current_setting('test.k1r')::uuid,
  (current_setting('test.p1')::jsonb ->> 'approval_id')::uuid, 'failed', '{}'::jsonb) ->> 'outcome', 'failed', 'A refused effect is recorded as failed and never as success');

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select set_config('test.ch6', public.request_job_change('50000000-0000-4000-8000-000000000008', 'cancel', null, 'Hủy khi chưa có sự cố', 1)::text, true);
reset role;
select public.tst_svc();
select set_config('test.k2', public.tst_ctx('00000000-0000-4000-8000-0000000000b2', 'worker', 12)::text, true);
select set_config('test.p2', public.tst_propose('00000000-0000-4000-8000-0000000000b2', current_setting('test.k2')::jsonb, 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch6'), 'job_id', '50000000-0000-4000-8000-000000000008', 'job_version', 1, 'decision', 'agreed'), 'f')::text, true);
select is(current_setting('test.p2')::jsonb ->> 'status', 'ok', 'A second agreement is proposed for explicit approval');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select ok(public.pause_service_job('50000000-0000-4000-8000-000000000008', 1, 'safety_concern') > 0, 'A safety stop starts after the approval was requested');
reset role;
select public.tst_svc();
select set_config('test.k2r', public.tst_next_run('00000000-0000-4000-8000-0000000000b2', current_setting('test.k2')::jsonb, 12)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000b2', current_setting('test.k2r')::uuid,
  (current_setting('test.p2')::jsonb ->> 'approval_id')::uuid, repeat('f', 64), array['job_change_decision']) ->> 'status', 'stale',
  'B12: an approval requested before a safety stop is stale at consumption and never executes');

select * from finish();
rollback;
