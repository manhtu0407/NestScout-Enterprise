begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000c3', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values ('00000000-0000-4000-8000-0000000000b2');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values ('00000000-0000-4000-8000-0000000000b2', 'local_fixture', true);
insert into public.consent_events (user_id, purpose, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000000a1', 'ai_sharing', true, '2026-11-09'),
  ('00000000-0000-4000-8000-0000000000b2', 'ai_sharing', true, '2026-11-09'),
  ('00000000-0000-4000-8000-0000000000c3', 'ai_sharing', true, '2026-11-09');

insert into public.service_requests (id, owner_id, submission_key, description)
select ('10000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-4000-8000-0000000000a1'::uuid,
  ('20000000-0000-4000-8000-00000000000' || n)::uuid, 'Conclusion fixture'
from generate_series(1, 6) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
select ('30000000-0000-4000-8000-00000000000' || n)::uuid, ('10000000-0000-4000-8000-00000000000' || n)::uuid,
  1, 'Fixture scope', 100, 'VND', now() + interval '1 day', now(), '00000000-0000-4000-8000-0000000000a1'
from generate_series(1, 6) n;
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state)
select ('40000000-0000-4000-8000-00000000000' || n)::uuid, ('10000000-0000-4000-8000-00000000000' || n)::uuid,
  ('30000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-4000-8000-0000000000b2', now() + interval '1 day', 'accepted'
from generate_series(1, 6) n;
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, version)
select ('50000000-0000-4000-8000-00000000000' || n)::uuid, ('10000000-0000-4000-8000-00000000000' || n)::uuid,
  ('30000000-0000-4000-8000-00000000000' || n)::uuid, ('40000000-0000-4000-8000-00000000000' || n)::uuid,
  '00000000-0000-4000-8000-0000000000b2', 'assigned', 1
from generate_series(1, 6) n;

create function public.tst_svc() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;
create function public.tst_as(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', p_sub), true);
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
  update public.kael_runs set started_at = started_at - interval '2 minutes' where owner_id = p_actor and status <> 'running' and started_at > clock_timestamp() - interval '1 minute';
  return (public.kael_start_run(p_actor, ('24100000-0000-4000-8000-0000000000' || lpad(p_slot::text, 2, '0'))::uuid,
    (p_ctx ->> 'conversation')::uuid, (select mode from public.kael_conversations where id = (p_ctx ->> 'conversation')::uuid), 'Đồng ý') ->> 'run_id')::uuid;
end;
$$;
create function public.tst_rerun(p_actor uuid, p_run uuid, p_conversation uuid, p_slot integer) returns uuid language plpgsql as $$
begin
  perform public.kael_finish_run(p_actor, p_run, 'completed', 'Chưa rõ', true, null, null, 0, 0, 0, null);
  update public.kael_runs set started_at = started_at - interval '2 minutes' where owner_id = p_actor and status <> 'running' and started_at > clock_timestamp() - interval '1 minute';
  return (public.kael_start_run(p_actor, ('24200000-0000-4000-8000-0000000000' || lpad(p_slot::text, 2, '0'))::uuid,
    p_conversation, (select mode from public.kael_conversations where id = p_conversation), 'Kiểm tra lại') ->> 'run_id')::uuid;
end;
$$;

select set_config('test.future', to_char((now() + interval '3 hours') at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), true);

select ok(not has_function_privilege('authenticated', 'public.kael_conclude_effect(uuid,uuid,uuid)', 'execute'), 'A signed-in user cannot conclude an effect');
select ok(not has_function_privilege('anon', 'public.kael_conclude_effect(uuid,uuid,uuid)', 'execute'), 'An anonymous caller cannot conclude an effect');
select ok(has_function_privilege('service_role', 'public.kael_conclude_effect(uuid,uuid,uuid)', 'execute'), 'Only the server role can conclude an effect');
select ok(not has_table_privilege('authenticated', 'nestscout_private.kael_operation_fences', 'select'), 'Operation fences are not readable by clients');

select set_config('test.ca', public.tst_ctx('00000000-0000-4000-8000-0000000000a1', 'client', 1)::text, true);
select set_config('test.aa', public.tst_propose('00000000-0000-4000-8000-0000000000a1', current_setting('test.ca')::jsonb, 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'kind', 'reschedule', 'proposed_for', current_setting('test.future'), 'reason', 'Kẹt xe'), 'a')::text, true);
select set_config('test.ra1', public.tst_next_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.ca')::jsonb, 1)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.ra1')::uuid,
  (current_setting('test.aa')::jsonb ->> 'approval_id')::uuid, repeat('a', 64), array['job_change_request']) ->> 'status', 'ok', 'A: the approval is consumed once');
select is(public.kael_conclude_effect('00000000-0000-4000-8000-0000000000a1', current_setting('test.ra1')::uuid,
  (current_setting('test.aa')::jsonb ->> 'approval_id')::uuid) ->> 'status', 'not_applied',
  'A: the effect run that owns the in-flight effect can already conclude no effect exists');
select is((select count(*)::int from nestscout_private.kael_operation_fences), 1, 'A: the conclusion fenced the operation key');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.ra1')::uuid,
  (current_setting('test.aa')::jsonb ->> 'approval_id')::uuid, 'uncertain', jsonb_build_object('reason', 'backend_unreachable')) ->> 'outcome', 'uncertain',
  'A: a lost response is recorded as uncertain, never as success');
select set_config('test.ra2', public.tst_rerun('00000000-0000-4000-8000-0000000000a1', current_setting('test.ra1')::uuid, (current_setting('test.ca')::jsonb ->> 'conversation')::uuid, 1)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.ra2')::uuid,
  (current_setting('test.aa')::jsonb ->> 'approval_id')::uuid, repeat('a', 64), array['job_change_request'], 'reconcile') ->> 'status', 'reconcile',
  'A: reconcile takes over the uncertain effect');
select is(public.kael_conclude_effect('00000000-0000-4000-8000-0000000000b2', current_setting('test.ra2')::uuid,
  (current_setting('test.aa')::jsonb ->> 'approval_id')::uuid) ->> 'status', 'invalid', 'A: another account cannot conclude the effect');
select is(public.kael_conclude_effect('00000000-0000-4000-8000-0000000000a1', current_setting('test.ra1')::uuid,
  (current_setting('test.aa')::jsonb ->> 'approval_id')::uuid) ->> 'status', 'invalid', 'A: a finished run cannot conclude the effect');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.ra2')::uuid,
  (current_setting('test.aa')::jsonb ->> 'approval_id')::uuid, 'not_applied', '{}'::jsonb) ->> 'outcome', 'not_applied',
  'A: the fenced operation is recorded as not applied');
select is((select status from public.kael_tasks where id = (current_setting('test.ca')::jsonb ->> 'task')::uuid), 'waiting_for_input',
  'A: the task waits for the user instead of staying blocked');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.ra2')::uuid,
  (current_setting('test.aa')::jsonb ->> 'approval_id')::uuid, 'succeeded', jsonb_build_object('resource_id', '50000000-0000-4000-8000-000000000001')) ->> 'status', 'final',
  'A: a terminal state cannot be rewritten');
select is(public.kael_conclude_effect('00000000-0000-4000-8000-0000000000a1', current_setting('test.ra2')::uuid,
  (current_setting('test.aa')::jsonb ->> 'approval_id')::uuid) ->> 'status', 'final', 'A: concluding twice is idempotent');
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.ra2')::uuid,
  (current_setting('test.aa')::jsonb ->> 'approval_id')::uuid, repeat('a', 64), array['job_change_request'], 'reconcile') ->> 'outcome', 'not_applied',
  'A: repeated confirmation reports the durable outcome and executes nothing');
select is((select count(*)::int from public.job_change_requests where job_id = '50000000-0000-4000-8000-000000000001'), 0, 'A: no change request was ever created');

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select throws_ok($$select public.request_job_change('50000000-0000-4000-8000-000000000001', 'reschedule', current_setting('test.future')::timestamptz, 'Kẹt xe', null,
  (current_setting('test.aa')::jsonb ->> 'approval_id')::uuid)$$, '22023', 'operation concluded', 'A: a delayed original request with the fenced key is refused');
reset role;
select public.tst_svc();

select set_config('test.ca2', public.tst_ctx('00000000-0000-4000-8000-0000000000a1', 'client', 2)::text, true);
select is(public.tst_propose('00000000-0000-4000-8000-0000000000a1', current_setting('test.ca2')::jsonb, 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', 'Đổi ý'), 'b') ->> 'status', 'ok',
  'A: a later approval of the same tool is no longer blocked by the concluded one');
select set_config('test.rb', public.tst_next_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.ca2')::jsonb, 2)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rb')::uuid,
  (select id from nestscout_private.kael_approvals where task_id = (current_setting('test.ca2')::jsonb ->> 'task')::uuid), repeat('b', 64), array['job_change_request']) ->> 'status', 'ok',
  'A: the later approval can be consumed');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rb')::uuid,
  (select id from nestscout_private.kael_approvals where task_id = (current_setting('test.ca2')::jsonb ->> 'task')::uuid), 'not_applied', '{}'::jsonb) ->> 'outcome', 'uncertain',
  'C: a not-applied claim without a fence is downgraded to uncertain');
select set_config('test.rb2', public.tst_rerun('00000000-0000-4000-8000-0000000000a1', current_setting('test.rb')::uuid, (current_setting('test.ca2')::jsonb ->> 'conversation')::uuid, 6)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rb2')::uuid,
  (select id from nestscout_private.kael_approvals where task_id = (current_setting('test.ca2')::jsonb ->> 'task')::uuid), repeat('b', 64), array['job_change_request'], 'reconcile') ->> 'status', 'reconcile', 'C: reconcile takes over the unfenced approval');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rb2')::uuid,
  (select id from nestscout_private.kael_approvals where task_id = (current_setting('test.ca2')::jsonb ->> 'task')::uuid), 'failed', '{}'::jsonb) ->> 'outcome', 'failed',
  'C: an uncertain approval can still be resolved as failed');

select throws_ok($$update nestscout_private.kael_operation_fences set basis = 'no_committed_effect'$$, '42501', null, 'Fences cannot be updated');
select throws_ok($$delete from nestscout_private.kael_operation_fences$$, '42501', null, 'Fences cannot be deleted');
select throws_ok($$truncate nestscout_private.kael_operation_fences$$, '42501', null, 'Fences cannot be truncated');

select set_config('test.cb', public.tst_ctx('00000000-0000-4000-8000-0000000000a1', 'client', 3)::text, true);
select set_config('test.ab', public.tst_propose('00000000-0000-4000-8000-0000000000a1', current_setting('test.cb')::jsonb, 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000002', 'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', 'Đổi ý'), 'c')::text, true);
select set_config('test.rc1', public.tst_next_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.cb')::jsonb, 3)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rc1')::uuid,
  (current_setting('test.ab')::jsonb ->> 'approval_id')::uuid, repeat('c', 64), array['job_change_request']) ->> 'status', 'ok', 'B: the approval is consumed');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rc1')::uuid,
  (current_setting('test.ab')::jsonb ->> 'approval_id')::uuid, 'uncertain', jsonb_build_object('reason', 'backend_unreachable')) ->> 'outcome', 'uncertain', 'B: the response was lost');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select set_config('test.chb', public.request_job_change('50000000-0000-4000-8000-000000000002', 'cancel', null, 'Đổi ý', 1,
  (current_setting('test.ab')::jsonb ->> 'approval_id')::uuid)::text, true);
reset role;
select public.tst_svc();
select set_config('test.rc2', public.tst_rerun('00000000-0000-4000-8000-0000000000a1', current_setting('test.rc1')::uuid, (current_setting('test.cb')::jsonb ->> 'conversation')::uuid, 3)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rc2')::uuid,
  (current_setting('test.ab')::jsonb ->> 'approval_id')::uuid, repeat('c', 64), array['job_change_request'], 'reconcile') ->> 'status', 'reconcile', 'B: reconcile takes over');
select is(public.kael_conclude_effect('00000000-0000-4000-8000-0000000000a1', current_setting('test.rc2')::uuid,
  (current_setting('test.ab')::jsonb ->> 'approval_id')::uuid) ->> 'resource_id', current_setting('test.chb'), 'B: a committed operation is found, not fenced');
select is((select count(*)::int from nestscout_private.kael_operation_fences where approval_id = (current_setting('test.ab')::jsonb ->> 'approval_id')::uuid), 0, 'B: a committed operation gets no fence');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rc2')::uuid,
  (current_setting('test.ab')::jsonb ->> 'approval_id')::uuid, 'not_applied', '{}'::jsonb) ->> 'outcome', 'uncertain', 'B: a committed operation cannot be recorded as not applied');
select set_config('test.rc3', public.tst_rerun('00000000-0000-4000-8000-0000000000a1', current_setting('test.rc2')::uuid, (current_setting('test.cb')::jsonb ->> 'conversation')::uuid, 8)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rc3')::uuid,
  (current_setting('test.ab')::jsonb ->> 'approval_id')::uuid, repeat('c', 64), array['job_change_request'], 'reconcile') ->> 'status', 'reconcile', 'B: a further reconcile takes over');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rc3')::uuid,
  (current_setting('test.ab')::jsonb ->> 'approval_id')::uuid, 'succeeded', jsonb_build_object('resource_id', current_setting('test.chb'))) ->> 'outcome', 'succeeded', 'B: the committed operation reconciles as success');

select set_config('test.cd', public.tst_ctx('00000000-0000-4000-8000-0000000000a1', 'client', 4)::text, true);
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select set_config('test.chd', public.request_job_change('50000000-0000-4000-8000-000000000003', 'cancel', null, 'Không đến được')::text, true);
reset role;
select public.tst_svc();
select set_config('test.ad', public.tst_propose('00000000-0000-4000-8000-0000000000a1', current_setting('test.cd')::jsonb, 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.chd'), 'job_id', '50000000-0000-4000-8000-000000000003', 'job_version', 1, 'decision', 'agreed'), 'd')::text, true);
select set_config('test.rd1', public.tst_next_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.cd')::jsonb, 4)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rd1')::uuid,
  (current_setting('test.ad')::jsonb ->> 'approval_id')::uuid, repeat('d', 64), array['job_change_decision']) ->> 'status', 'ok', 'D: the decision approval is consumed');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rd1')::uuid,
  (current_setting('test.ad')::jsonb ->> 'approval_id')::uuid, 'uncertain', jsonb_build_object('reason', 'backend_unreachable')) ->> 'outcome', 'uncertain', 'D: the response was lost');
select set_config('test.rd2', public.tst_rerun('00000000-0000-4000-8000-0000000000a1', current_setting('test.rd1')::uuid, (current_setting('test.cd')::jsonb ->> 'conversation')::uuid, 4)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rd2')::uuid,
  (current_setting('test.ad')::jsonb ->> 'approval_id')::uuid, repeat('d', 64), array['job_change_decision'], 'reconcile') ->> 'status', 'reconcile', 'D: reconcile takes over');
select is(public.kael_conclude_effect('00000000-0000-4000-8000-0000000000a1', current_setting('test.rd2')::uuid,
  (current_setting('test.ad')::jsonb ->> 'approval_id')::uuid) ->> 'reason', 'target_still_pending', 'D: a pending target is retried, never abandoned');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rd2')::uuid,
  (current_setting('test.ad')::jsonb ->> 'approval_id')::uuid, 'not_applied', '{}'::jsonb) ->> 'outcome', 'uncertain', 'D: a pending target cannot be recorded as not applied');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select is(public.decide_job_change(current_setting('test.chd')::uuid, 'withdrawn'), 'withdrawn', 'D: the requester withdraws while the approval is uncertain');
reset role;
select public.tst_svc();
select is(public.kael_conclude_effect('00000000-0000-4000-8000-0000000000a1', current_setting('test.rd2')::uuid,
  (current_setting('test.ad')::jsonb ->> 'approval_id')::uuid) ->> 'status', 'not_applied', 'D: a target resolved otherwise proves the approval did not apply');
select set_config('test.rd3', public.tst_rerun('00000000-0000-4000-8000-0000000000a1', current_setting('test.rd2')::uuid, (current_setting('test.cd')::jsonb ->> 'conversation')::uuid, 7)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rd3')::uuid,
  (current_setting('test.ad')::jsonb ->> 'approval_id')::uuid, repeat('d', 64), array['job_change_decision'], 'reconcile') ->> 'status', 'reconcile', 'D: a further reconcile takes over');
select is(public.kael_conclude_effect('00000000-0000-4000-8000-0000000000a1', current_setting('test.rd3')::uuid,
  (current_setting('test.ad')::jsonb ->> 'approval_id')::uuid) ->> 'status', 'not_applied', 'D: the later run reaches the same conclusion');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rd3')::uuid,
  (current_setting('test.ad')::jsonb ->> 'approval_id')::uuid, 'not_applied', '{}'::jsonb) ->> 'outcome', 'not_applied', 'D: the decision is recorded as not applied');

select set_config('test.ce', public.tst_ctx('00000000-0000-4000-8000-0000000000a1', 'client', 5)::text, true);
select set_config('test.ae', public.tst_propose('00000000-0000-4000-8000-0000000000a1', current_setting('test.ce')::jsonb, 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000004', 'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', 'Đổi ý'), 'e')::text, true);
select is(public.kael_conclude_effect('00000000-0000-4000-8000-0000000000a1', (current_setting('test.ce')::jsonb ->> 'run')::uuid,
  (current_setting('test.ae')::jsonb ->> 'approval_id')::uuid) ->> 'status', 'invalid', 'E: an approval that was never consumed cannot be concluded');
select is((select count(*)::int from nestscout_private.kael_operation_fences where approval_id = (current_setting('test.ae')::jsonb ->> 'approval_id')::uuid), 0, 'E: an unconsumed approval gets no fence');

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select set_config('test.ch5', public.request_job_change('50000000-0000-4000-8000-000000000005', 'reschedule', current_setting('test.future')::timestamptz, 'Kẹt xe', 1,
  '66000000-0000-4000-8000-000000000001')::text, true);
reset role;
select public.tst_svc();
update public.job_change_requests set proposed_for = now() - interval '1 hour' where id = current_setting('test.ch5')::uuid;
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select is(public.request_job_change('50000000-0000-4000-8000-000000000005', 'reschedule', (select proposed_for from public.job_change_requests where id = current_setting('test.ch5')::uuid), 'Kẹt xe', 1,
  '66000000-0000-4000-8000-000000000001')::text, current_setting('test.ch5'), 'Q11: an already committed matching operation replays even after its time has passed');
select is(public.request_job_change('50000000-0000-4000-8000-000000000005', 'reschedule', (select proposed_for from public.job_change_requests where id = current_setting('test.ch5')::uuid), 'Kẹt xe', 99,
  '66000000-0000-4000-8000-000000000001')::text, current_setting('test.ch5'), 'Q11: replay does not depend on the current job version');
select throws_ok($$select public.request_job_change('50000000-0000-4000-8000-000000000005', 'cancel', null, 'Kẹt xe', 1, '66000000-0000-4000-8000-000000000001')$$,
  '22023', 'operation key conflict', 'Q11: the same key with a different kind is refused');
select throws_ok($$select public.request_job_change('50000000-0000-4000-8000-000000000005', 'reschedule', current_setting('test.future')::timestamptz, 'Lý do khác', 1, '66000000-0000-4000-8000-000000000001')$$,
  '22023', 'operation key conflict', 'Q11: the same key with a different reason or time is refused');
select throws_ok($$select public.request_job_change('50000000-0000-4000-8000-000000000006', 'cancel', null, 'Kẹt xe', 1, '66000000-0000-4000-8000-000000000001')$$,
  '22023', 'operation key conflict', 'Q11: the same key on a different job is refused');
reset role;
select public.tst_svc();
update public.service_jobs set stage = 'completed', version = 5 where id = '50000000-0000-4000-8000-000000000005';
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select is(public.request_job_change('50000000-0000-4000-8000-000000000005', 'reschedule', (select proposed_for from public.job_change_requests where id = current_setting('test.ch5')::uuid), 'Kẹt xe', 1,
  '66000000-0000-4000-8000-000000000001')::text, current_setting('test.ch5'), 'Q11: replay still answers after the job changed state');
select public.tst_as('00000000-0000-4000-8000-0000000000c3');
select throws_ok($$select public.request_job_change('50000000-0000-4000-8000-000000000005', 'cancel', null, 'Kẹt xe', 1, '66000000-0000-4000-8000-000000000001')$$,
  '42501', 'job not available', 'Q11: a stranger cannot replay or learn about the operation');
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select throws_ok($$select public.request_job_change('50000000-0000-4000-8000-000000000006', 'reschedule', now() - interval '1 hour', 'Kẹt xe', 1, '66000000-0000-4000-8000-000000000002')$$,
  '22023', 'invalid change request', 'Q11: a new operation with a past time is still refused');
select throws_ok($$select public.request_job_change('50000000-0000-4000-8000-000000000006', 'reschedule', now() - interval '1 hour', 'Kẹt xe')$$,
  '22023', 'invalid change request', 'Q11: a new operation without a key and with a past time is still refused');
select throws_ok($$select public.request_job_change('50000000-0000-4000-8000-000000000006', 'reschedule', null, 'Kẹt xe', 1, '66000000-0000-4000-8000-000000000002')$$,
  '22023', 'invalid change request', 'Q11: a reschedule without a time is still refused');
reset role;

select set_config('test.cf', public.tst_ctx('00000000-0000-4000-8000-0000000000a1', 'client', 7)::text, true);
select set_config('test.af', public.tst_propose('00000000-0000-4000-8000-0000000000a1', current_setting('test.cf')::jsonb, 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000006', 'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', 'Đổi ý'), 'f')::text, true);
select set_config('test.rf1', public.tst_next_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.cf')::jsonb, 7)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rf1')::uuid,
  (current_setting('test.af')::jsonb ->> 'approval_id')::uuid, repeat('f', 64), array['job_change_request']) ->> 'status', 'ok', 'F: the approval is consumed');
insert into public.service_job_releases (job_id, request_id, quote_id, invitation_id, worker_id, stage, job_version, released_by, released_by_role, reason, change_requests, operation_key)
values ('50000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000006', '30000000-0000-4000-8000-000000000006', '40000000-0000-4000-8000-000000000006',
  '00000000-0000-4000-8000-0000000000b2', 'assigned', 1, '00000000-0000-4000-8000-0000000000b2', 'worker', 'agreed_cancellation',
  jsonb_build_array(jsonb_build_object('id', '77000000-0000-4000-8000-000000000001', 'job_id', '50000000-0000-4000-8000-000000000006', 'kind', 'cancel', 'status', 'agreed',
    'requested_by', '00000000-0000-4000-8000-0000000000a1', 'operation_key', current_setting('test.af')::jsonb ->> 'approval_id')),
  '78000000-0000-4000-8000-000000000001');
select is(public.kael_conclude_effect('00000000-0000-4000-8000-0000000000a1', current_setting('test.rf1')::uuid,
  (current_setting('test.af')::jsonb ->> 'approval_id')::uuid) ->> 'status', 'applied', 'F: a change request archived with its job is found as committed');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.rf1')::uuid,
  (current_setting('test.af')::jsonb ->> 'approval_id')::uuid, 'succeeded', jsonb_build_object('resource_id', '77000000-0000-4000-8000-000000000001')) ->> 'outcome', 'succeeded',
  'F: the archived effect is recorded as success and not downgraded to uncertain');
select is((select count(*)::int from nestscout_private.kael_operation_fences where approval_id = (current_setting('test.af')::jsonb ->> 'approval_id')::uuid), 0, 'F: a committed effect is never fenced');

select public.kael_finish_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.ra2')::uuid, 'completed', 'Xong', true, null, null, 0, 0, 0, null);
update public.kael_runs set status = 'completed', finished_at = coalesce(finished_at, now()) where owner_id = '00000000-0000-4000-8000-0000000000a1' and status = 'running' and conversation_id = (select t.conversation_id from nestscout_private.kael_operation_fences f join nestscout_private.kael_approvals a on a.id = f.approval_id join public.kael_tasks t on t.id = a.task_id limit 1);
select set_config('test.fenced', (select t.conversation_id::text from nestscout_private.kael_operation_fences f
  join nestscout_private.kael_approvals a on a.id = f.approval_id join public.kael_tasks t on t.id = a.task_id limit 1), true);
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select is(public.kael_delete_conversation(current_setting('test.fenced')::uuid) ->> 'deleted', 'true',
  'G: deleting the session of a fenced operation is allowed');
reset role;
select public.tst_svc();
select is((select count(*)::int from nestscout_private.kael_operation_fences), 1, 'G: the fence outlives the deleted approval');
select is((select count(*)::int from nestscout_private.kael_approvals a where a.id = (select approval_id from nestscout_private.kael_operation_fences limit 1)), 0, 'G: the approval is gone while the fence remains');

update public.kael_runs set started_at = started_at - interval '5 minutes' where owner_id = '00000000-0000-4000-8000-0000000000a1';
select set_config('test.cx', public.tst_ctx('00000000-0000-4000-8000-0000000000a1', 'client', 8)::text, true);
select is(public.kael_request_approval('00000000-0000-4000-8000-0000000000a1', (current_setting('test.cx')::jsonb ->> 'run')::uuid, (current_setting('test.cx')::jsonb ->> 'task')::uuid, 99, 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000005', 'job_version', 1, 'kind', 'reschedule', 'proposed_for', current_setting('test.future'), 'reason', 'Kẹt xe', 'task_id', current_setting('test.cx')::jsonb ->> 'task'),
  repeat('c', 64), 'Tóm tắt', '{}'::jsonb, 600) ->> 'status', 'stale', 'H: an approval proposed against an outdated task version is rejected as stale');
select is((select status from nestscout_private.kael_approvals where id = (current_setting('test.ae')::jsonb ->> 'approval_id')::uuid), 'pending', 'H: the approval awaiting the Customer is still pending');
update nestscout_private.kael_approvals set expires_at = clock_timestamp() - interval '1 minute' where id = (current_setting('test.ae')::jsonb ->> 'approval_id')::uuid;
select set_config('test.re', public.tst_next_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.ce')::jsonb, 9)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.re')::uuid,
  (current_setting('test.ae')::jsonb ->> 'approval_id')::uuid, repeat('e', 64), array['job_change_request']) ->> 'status', 'expired', 'H: an expired approval cannot authorize the effect');
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.re')::uuid,
  (current_setting('test.ae')::jsonb ->> 'approval_id')::uuid, repeat('e', 64), array['job_change_request']) ->> 'status', 'expired', 'H: retrying an expired approval stays expired');
select is((select status from nestscout_private.kael_approvals where id = (current_setting('test.ae')::jsonb ->> 'approval_id')::uuid), 'expired', 'H: the expiry is recorded on the approval');
select is((select count(*)::int from nestscout_private.kael_approvals where task_id = (current_setting('test.ce')::jsonb ->> 'task')::uuid and status = 'consumed'), 0, 'H: an expired approval is never consumed');
select * from finish();
rollback;
