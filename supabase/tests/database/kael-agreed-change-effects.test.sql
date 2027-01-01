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
insert into public.consent_events (user_id, purpose, granted, policy_version) values
  ('00000000-0000-4000-8000-0000000000a1', 'ai_sharing', true, '2026-11-09'),
  ('00000000-0000-4000-8000-0000000000b2', 'ai_sharing', true, '2026-11-09'),
  ('00000000-0000-4000-8000-0000000000c3', 'ai_sharing', true, '2026-11-09'),
  ('00000000-0000-4000-8000-0000000000d4', 'ai_sharing', true, '2026-11-09');

insert into public.service_requests (id, owner_id, submission_key, description)
select ('10000000-0000-4000-8000-00000000000' || n)::uuid, case when n >= 7 then '00000000-0000-4000-8000-0000000000d4'::uuid else '00000000-0000-4000-8000-0000000000a1'::uuid end,
  ('20000000-0000-4000-8000-00000000000' || n)::uuid, 'Agreed change fixture'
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
  '00000000-0000-4000-8000-0000000000b2', case when n in (1, 2, 6, 7, 8) then 'assigned' else 'working' end, 1
from generate_series(1, 8) n;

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
create function public.tst_svc() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;
create function public.tst_as(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', p_sub), true);
$$;

select ok(not has_function_privilege('authenticated', 'public.kael_request_approval(uuid,uuid,uuid,integer,text,jsonb,text,text,jsonb,integer)', 'execute'),
  'A signed-in user cannot propose a Kael approval for themselves');
select ok((select pg_get_constraintdef(oid) from pg_constraint where conname = 'kael_approvals_tool_check') ~ 'service_aftercare_open'
  and (select pg_get_constraintdef(oid) from pg_constraint where conname = 'kael_approvals_tool_check') !~ 'refund',
  'The approved tool list names exactly the five new operations and no financial or operator operation');
select set_config('test.future', to_char((now() + interval '3 hours') at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), true);
select set_config('test.past', to_char((now() - interval '3 hours') at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), true);

select ok(nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'kind', 'reschedule', 'proposed_for', current_setting('test.future'), 'reason', 'Kẹt xe')),
  'The Customer can target a reschedule of the exact job version');
select ok(nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000b2', 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', 'Không đến được')),
  'The assigned Worker can target a cancellation proposal');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000c3', 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', 'x')),
  'A stranger cannot target the job');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 9, 'kind', 'cancel', 'proposed_for', '', 'reason', 'x')),
  'A stale job version is refused');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'kind', 'reschedule', 'proposed_for', current_setting('test.past'), 'reason', 'x')),
  'A reschedule into the past is refused');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'kind', 'cancel', 'proposed_for', current_setting('test.future'), 'reason', 'x')),
  'A cancellation that carries a time is refused');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'kind', 'refund', 'proposed_for', '', 'reason', 'x')),
  'A kind outside reschedule and cancel is refused');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', repeat('x', 501))),
  'An over-long reason is refused');

select set_config('test.c1', public.tst_ctx('00000000-0000-4000-8000-0000000000a1', 'client', 1)::text, true);
select is(public.tst_propose('00000000-0000-4000-8000-0000000000a1', current_setting('test.c1')::jsonb, 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 7, 'kind', 'cancel', 'proposed_for', '', 'reason', 'x'), 'a') ->> 'status',
  'invalid', 'A proposal with a stale job version is refused at request time');
select is(public.tst_propose('00000000-0000-4000-8000-0000000000c3', public.tst_ctx('00000000-0000-4000-8000-0000000000c3', 'client', 2),
  'job_change_request', jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', 'x'), 'b') ->> 'status',
  'invalid', 'A stranger cannot obtain an approval for the job');
select set_config('test.a1', public.tst_propose('00000000-0000-4000-8000-0000000000a1', current_setting('test.c1')::jsonb, 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'kind', 'reschedule', 'proposed_for', current_setting('test.future'), 'reason', 'Kẹt xe'), 'c')::text, true);
select is(current_setting('test.a1')::jsonb ->> 'status', 'ok', 'A valid reschedule is proposed for explicit approval');
select is((select count(*) from public.job_change_requests where job_id = '50000000-0000-4000-8000-000000000001')::integer, 0, 'Proposing the approval creates no change request');
select set_config('test.r1', public.tst_next_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.c1')::jsonb, 1)::text, true);
select isnt(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r1')::uuid,
  (current_setting('test.a1')::jsonb ->> 'approval_id')::uuid, repeat('z', 64), array['job_change_request']) ->> 'status', 'ok', 'A different fingerprint cannot consume the approval');
select isnt(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r1')::uuid,
  (current_setting('test.a1')::jsonb ->> 'approval_id')::uuid, repeat('c', 64), array['worker_job_advance']) ->> 'status', 'ok', 'A different allowed-tool list cannot consume the approval');
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000b2', current_setting('test.r1')::uuid,
  (current_setting('test.a1')::jsonb ->> 'approval_id')::uuid, repeat('c', 64), array['job_change_request']) ->> 'status', 'invalid', 'Another account cannot consume the approval');
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r1')::uuid,
  (current_setting('test.a1')::jsonb ->> 'approval_id')::uuid, repeat('c', 64), array['job_change_request']) ->> 'status', 'ok', 'The exact approval is consumed once');
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r1')::uuid,
  (current_setting('test.a1')::jsonb ->> 'approval_id')::uuid, repeat('c', 64), array['job_change_request']) ->> 'status', 'reconcile', 'A replayed approval is reconciled, never executed twice');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r1')::uuid,
  (current_setting('test.a1')::jsonb ->> 'approval_id')::uuid, 'succeeded', jsonb_build_object('resource_id', '50000000-0000-4000-8000-000000000001')) ->> 'outcome', 'uncertain',
  'A success claim before any proposal exists is downgraded to uncertain');

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select set_config('test.ch1', public.request_job_change('50000000-0000-4000-8000-000000000001', 'reschedule', current_setting('test.future')::timestamptz, 'Kẹt xe', null, (current_setting('test.a1')::jsonb ->> 'approval_id')::uuid)::text, true);
select throws_ok($$select public.request_job_change('50000000-0000-4000-8000-000000000001', 'cancel', null, 'Đổi ý')$$, '22023', 'change pending', 'A second pending proposal for the job is refused');
reset role;
select public.tst_svc();
select public.kael_finish_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.r1')::uuid, 'completed', 'Chưa rõ', true, null, null, 0, 0, 0, null);
select set_config('test.r1b', (public.kael_start_run('00000000-0000-4000-8000-0000000000a1', '24100000-0000-4000-8000-000000000041',
  (current_setting('test.c1')::jsonb ->> 'conversation')::uuid, 'client', 'Kiểm tra lại') ->> 'run_id'), true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r1b')::uuid,
  (current_setting('test.a1')::jsonb ->> 'approval_id')::uuid, repeat('c', 64), array['job_change_request'], 'reconcile') ->> 'status', 'reconcile', 'The uncertain proposal is reconciled');
select set_config('test.done1', public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r1b')::uuid,
  (current_setting('test.a1')::jsonb ->> 'approval_id')::uuid, 'succeeded', jsonb_build_object('resource_id', current_setting('test.ch1')))::text, true);
select is(current_setting('test.done1')::jsonb ->> 'outcome', 'succeeded', 'Reconciliation observes the proposal created by this account after the approval');
select is((select status from public.job_change_requests where id = current_setting('test.ch1')::uuid), 'pending', 'The proposal is still waiting for the other party');
select is((select stage from public.service_jobs where id = '50000000-0000-4000-8000-000000000001'), 'assigned', 'No schedule or stage changed before consent');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', 'x')),
  'A job with a pending proposal is no longer a valid proposal target');

select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch1'), 'job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'decision', 'agreed')),
  'The requester cannot agree to their own proposal');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch1'), 'job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'decision', 'declined')),
  'The requester cannot decline their own proposal');
select ok(nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch1'), 'job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'decision', 'withdrawn')),
  'Only the requester can withdraw');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000b2', 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch1'), 'job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'decision', 'withdrawn')),
  'The counterparty cannot withdraw');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000c3', 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch1'), 'job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'decision', 'agreed')),
  'A stranger cannot decide');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000b2', 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch1'), 'job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 4, 'decision', 'agreed')),
  'A stale job version cannot be agreed');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000b2', 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch1'), 'job_id', '50000000-0000-4000-8000-000000000002', 'job_version', 1, 'decision', 'agreed')),
  'A proposal cannot be decided under another job');

select set_config('test.w1', public.tst_ctx('00000000-0000-4000-8000-0000000000b2', 'worker', 3)::text, true);
select set_config('test.a2', public.tst_propose('00000000-0000-4000-8000-0000000000b2', current_setting('test.w1')::jsonb, 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch1'), 'job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'decision', 'agreed'), 'd')::text, true);
select is(current_setting('test.a2')::jsonb ->> 'status', 'ok', 'The counterparty proposes agreement for explicit approval');
select set_config('test.r2', public.tst_next_run('00000000-0000-4000-8000-0000000000b2', current_setting('test.w1')::jsonb, 2)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000b2', current_setting('test.r2')::uuid,
  (current_setting('test.a2')::jsonb ->> 'approval_id')::uuid, repeat('d', 64), array['job_change_decision']) ->> 'status', 'ok', 'The counterparty approval is consumed once');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select is(public.decide_job_change(current_setting('test.ch1')::uuid, 'agreed'), 'agreed', 'The approved effect agrees through the owner command');
reset role;
select public.tst_svc();
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000b2', current_setting('test.r2')::uuid,
  (current_setting('test.a2')::jsonb ->> 'approval_id')::uuid, 'succeeded', jsonb_build_object('resource_id', current_setting('test.ch1'))) ->> 'outcome', 'succeeded',
  'Agreement is verified from the decided proposal');
select is((select decided_by from public.job_change_requests where id = current_setting('test.ch1')::uuid), '00000000-0000-4000-8000-0000000000b2'::uuid, 'The decision is attributed to the Worker, not to Kael');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000b2', 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch1'), 'job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'decision', 'agreed')),
  'A decided proposal is no longer a valid target');

select set_config('test.c3', public.tst_ctx('00000000-0000-4000-8000-0000000000a1', 'client', 4)::text, true);
select set_config('test.a3', public.tst_propose('00000000-0000-4000-8000-0000000000a1', current_setting('test.c3')::jsonb, 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000002', 'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', 'Đổi ý'), 'e')::text, true);
select is(current_setting('test.a3')::jsonb ->> 'status', 'ok', 'A cancellation proposal is accepted for explicit approval');
select set_config('test.r3', public.tst_next_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.c3')::jsonb, 3)::text, true);
update public.service_jobs set stage = 'completed', version = version + 1 where id = '50000000-0000-4000-8000-000000000002';
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r3')::uuid,
  (current_setting('test.a3')::jsonb ->> 'approval_id')::uuid, repeat('e', 64), array['job_change_request']) ->> 'status', 'stale',
  'A job that changed after the approval makes the approval stale instead of executing');
select is((select status from nestscout_private.kael_approvals where id = (current_setting('test.a3')::jsonb ->> 'approval_id')::uuid), 'superseded', 'The stale approval is closed');

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select lives_ok($$select public.propose_service_scope('50000000-0000-4000-8000-000000000005', 1, '60000000-0000-4000-8000-000000000005', 'Phạm vi mới', 150, 'Phát sinh thêm vật tư')$$, 'The Worker proposes new scope terms');
reset role;
select public.tst_svc();
select set_config('test.scope_id', (select id::text from public.service_scope_changes where job_id = '50000000-0000-4000-8000-000000000005'), true);
select set_config('test.scope_version', (select version::text from public.service_jobs where id = '50000000-0000-4000-8000-000000000005'), true);
select set_config('test.digest', encode(sha256(convert_to('Original fixture scope' || E'\n' || 'Phạm vi mới' || E'\n' || 'Phát sinh thêm vật tư', 'UTF8')), 'hex'), true);
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'scope_change_decision',
  jsonb_build_object('proposal_id', current_setting('test.scope_id'), 'job_id', '50000000-0000-4000-8000-000000000005', 'job_version', current_setting('test.scope_version')::integer, 'sequence', 1,
    'old_amount_minor', 100, 'new_amount_minor', 150, 'currency', 'VND', 'terms_digest', current_setting('test.digest'), 'decision', 'approved')),
  'The Database refuses fixture-priced affirmative scope decisions');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'scope_change_decision',
  jsonb_build_object('proposal_id', current_setting('test.scope_id'), 'job_id', '50000000-0000-4000-8000-000000000005', 'job_version', current_setting('test.scope_version')::integer, 'sequence', 1,
    'old_amount_minor', 100, 'new_amount_minor', 200, 'currency', 'VND', 'terms_digest', current_setting('test.digest'), 'decision', 'approved')),
  'A different price than the proposal is refused');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'scope_change_decision',
  jsonb_build_object('proposal_id', current_setting('test.scope_id'), 'job_id', '50000000-0000-4000-8000-000000000005', 'job_version', current_setting('test.scope_version')::integer, 'sequence', 1,
    'old_amount_minor', 100, 'new_amount_minor', 150, 'currency', 'VND', 'terms_digest', repeat('0', 64), 'decision', 'approved')),
  'Different scope wording than the proposal is refused');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'scope_change_decision',
  jsonb_build_object('proposal_id', current_setting('test.scope_id'), 'job_id', '50000000-0000-4000-8000-000000000005', 'job_version', current_setting('test.scope_version')::integer, 'sequence', 2,
    'old_amount_minor', 100, 'new_amount_minor', 150, 'currency', 'VND', 'terms_digest', current_setting('test.digest'), 'decision', 'approved')),
  'A different proposal sequence is refused');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000b2', 'scope_change_decision',
  jsonb_build_object('proposal_id', current_setting('test.scope_id'), 'job_id', '50000000-0000-4000-8000-000000000005', 'job_version', current_setting('test.scope_version')::integer, 'sequence', 1,
    'old_amount_minor', 100, 'new_amount_minor', 150, 'currency', 'VND', 'terms_digest', current_setting('test.digest'), 'decision', 'approved')),
  'The Worker cannot decide their own scope proposal');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000c3', 'scope_change_decision',
  jsonb_build_object('proposal_id', current_setting('test.scope_id'), 'job_id', '50000000-0000-4000-8000-000000000005', 'job_version', current_setting('test.scope_version')::integer, 'sequence', 1,
    'old_amount_minor', 100, 'new_amount_minor', 150, 'currency', 'VND', 'terms_digest', current_setting('test.digest'), 'decision', 'approved')),
  'Another Customer cannot decide the proposal');

select set_config('test.c5', public.tst_ctx('00000000-0000-4000-8000-0000000000a1', 'client', 5)::text, true);
select set_config('test.a5', public.tst_propose('00000000-0000-4000-8000-0000000000a1', current_setting('test.c5')::jsonb, 'scope_change_decision',
  jsonb_build_object('proposal_id', current_setting('test.scope_id'), 'job_id', '50000000-0000-4000-8000-000000000005', 'job_version', current_setting('test.scope_version')::integer, 'sequence', 1,
    'old_amount_minor', 100, 'new_amount_minor', 150, 'currency', 'VND', 'terms_digest', current_setting('test.digest'), 'decision', 'approved'), 'f')::text, true);
select is(current_setting('test.a5')::jsonb ->> 'status', 'invalid', 'Kael cannot propose fixture-priced scope approval');
select is((select count(*)::integer from nestscout_private.kael_approvals where owner_id = '00000000-0000-4000-8000-0000000000a1'
  and tool = 'scope_change_decision'), 0, 'A blocked scope decision does not create an approval');
select is((select decision from public.service_scope_changes where id = current_setting('test.scope_id')::uuid), 'pending',
  'A blocked scope decision leaves the proposal pending');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select lives_ok(format($$select public.decide_service_scope(%L, %s, 1, 'rejected')$$, current_setting('test.scope_id'), current_setting('test.scope_version')),
  'The Customer can reject the exact fixture-priced scope proposal');
reset role;
select is((select decided_by from public.service_scope_changes where id = current_setting('test.scope_id')::uuid), '00000000-0000-4000-8000-0000000000a1'::uuid, 'The decision is attributed to the Customer');
select is((select scope from public.service_quotes where request_id = '10000000-0000-4000-8000-000000000005'), 'Original fixture scope', 'The original agreement is not rewritten');

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select lives_ok($$select public.submit_service_work('50000000-0000-4000-8000-000000000003', 1, '60000000-0000-4000-8000-000000000003', 'Work evidence')$$, 'The Worker submits evidence for the dispute job');
select lives_ok($$select public.submit_service_work('50000000-0000-4000-8000-000000000004', 1, '60000000-0000-4000-8000-000000000004', 'Work evidence')$$, 'The Worker submits evidence for the completed job');
reset role;
select public.tst_svc();
select set_config('test.sub3', (select id::text from public.service_submissions where job_id = '50000000-0000-4000-8000-000000000003'), true);
select set_config('test.v3', (select version::text from public.service_jobs where id = '50000000-0000-4000-8000-000000000003'), true);
select ok(nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'service_dispute_open',
  jsonb_build_object('submission_id', current_setting('test.sub3'), 'job_version', current_setting('test.v3')::integer, 'reason', 'Máy vẫn chảy nước')),
  'The Customer can target a pending submission of their own job');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'service_dispute_open',
  jsonb_build_object('submission_id', current_setting('test.sub3'), 'job_version', current_setting('test.v3')::integer, 'reason', '')),
  'A dispute needs a stated reason');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'service_dispute_open',
  jsonb_build_object('submission_id', current_setting('test.sub3'), 'job_version', current_setting('test.v3')::integer, 'reason', repeat('x', 1001))),
  'An over-long dispute reason is refused');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'service_dispute_open',
  jsonb_build_object('submission_id', current_setting('test.sub3'), 'job_version', 99, 'reason', 'x')),
  'A stale job version is refused');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000b2', 'service_dispute_open',
  jsonb_build_object('submission_id', current_setting('test.sub3'), 'job_version', current_setting('test.v3')::integer, 'reason', 'x')),
  'The Worker cannot open a dispute against their own submission');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000c3', 'service_dispute_open',
  jsonb_build_object('submission_id', current_setting('test.sub3'), 'job_version', current_setting('test.v3')::integer, 'reason', 'x')),
  'A stranger cannot open a dispute');

select set_config('test.c6', public.tst_ctx('00000000-0000-4000-8000-0000000000a1', 'client', 6)::text, true);
select set_config('test.a6', public.tst_propose('00000000-0000-4000-8000-0000000000a1', current_setting('test.c6')::jsonb, 'service_dispute_open',
  jsonb_build_object('submission_id', current_setting('test.sub3'), 'job_version', current_setting('test.v3')::integer, 'reason', 'Máy vẫn chảy nước'), '1')::text, true);
select is(current_setting('test.a6')::jsonb ->> 'status', 'ok', 'The dispute is proposed for explicit approval');
select is((select count(*) from public.service_cases where kind = 'dispute' and submission_id = current_setting('test.sub3')::uuid)::integer, 0, 'Proposing the approval opens no case');
select set_config('test.r6', public.tst_next_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.c6')::jsonb, 6)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r6')::uuid,
  (current_setting('test.a6')::jsonb ->> 'approval_id')::uuid, repeat('1', 64), array['service_dispute_open']) ->> 'status', 'ok', 'The dispute approval is consumed once');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r6')::uuid,
  (current_setting('test.a6')::jsonb ->> 'approval_id')::uuid, 'succeeded', jsonb_build_object('resource_id', current_setting('test.sub3'))) ->> 'outcome', 'uncertain',
  'A dispute claim before any case exists is downgraded to uncertain');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select lives_ok(format($$select public.decide_service_submission(%L, %s, 'disputed', 'Máy vẫn chảy nước')$$, current_setting('test.sub3'), current_setting('test.v3')), 'The approved effect opens the dispute through the owner command');
reset role;
select public.tst_svc();
select set_config('test.case3', (select id::text from public.service_cases where submission_id = current_setting('test.sub3')::uuid and kind = 'dispute'), true);
select public.kael_finish_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.r6')::uuid, 'completed', 'Chưa rõ', true, null, null, 0, 0, 0, null);
select set_config('test.r6b', (public.kael_start_run('00000000-0000-4000-8000-0000000000a1', '24100000-0000-4000-8000-000000000061',
  (current_setting('test.c6')::jsonb ->> 'conversation')::uuid, 'client', 'Kiểm tra lại') ->> 'run_id'), true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r6b')::uuid,
  (current_setting('test.a6')::jsonb ->> 'approval_id')::uuid, repeat('1', 64), array['service_dispute_open'], 'reconcile') ->> 'status', 'reconcile', 'The uncertain dispute is reconciled');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r6b')::uuid,
  (current_setting('test.a6')::jsonb ->> 'approval_id')::uuid, 'succeeded', jsonb_build_object('resource_id', current_setting('test.case3'))) ->> 'outcome', 'succeeded',
  'Reconciliation observes the dispute case opened by this account');
select is((select count(*) from public.service_cases where kind = 'dispute' and submission_id = current_setting('test.sub3')::uuid)::integer, 1, 'Exactly one dispute case exists');
select is((select count(*) from nestscout_private.service_case_resolutions where case_id = current_setting('test.case3')::uuid)::integer, 0, 'Kael resolved nothing: no refund or worker action was decided');
select is((select decision from public.service_submissions where id = current_setting('test.sub3')::uuid), 'disputed', 'The submission records the dispute');

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select lives_ok($$select public.decide_service_submission((select id from public.service_submissions where job_id = '50000000-0000-4000-8000-000000000004'), 2, 'accepted', null)$$, 'The Customer accepts the work of the aftercare job');
reset role;
select public.tst_svc();
select set_config('test.v4', (select version::text from public.service_jobs where id = '50000000-0000-4000-8000-000000000004'), true);
select ok(nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'service_aftercare_open',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000004', 'job_version', current_setting('test.v4')::integer, 'reason', 'Lỗi tái phát')),
  'The Customer can target a completed job');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'service_aftercare_open',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000001', 'job_version', 1, 'reason', 'Lỗi tái phát')),
  'A job that is not completed cannot be targeted');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000b2', 'service_aftercare_open',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000004', 'job_version', current_setting('test.v4')::integer, 'reason', 'x')),
  'The Worker cannot open aftercare');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000c3', 'service_aftercare_open',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000004', 'job_version', current_setting('test.v4')::integer, 'reason', 'x')),
  'A stranger cannot open aftercare');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'service_aftercare_open',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000004', 'job_version', current_setting('test.v4')::integer, 'reason', '   ')),
  'Aftercare needs a stated reason');

select set_config('test.c7', public.tst_ctx('00000000-0000-4000-8000-0000000000a1', 'client', 7)::text, true);
select set_config('test.a7', public.tst_propose('00000000-0000-4000-8000-0000000000a1', current_setting('test.c7')::jsonb, 'service_aftercare_open',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000004', 'job_version', current_setting('test.v4')::integer, 'reason', 'Lỗi tái phát'), '2')::text, true);
select is(current_setting('test.a7')::jsonb ->> 'status', 'ok', 'The aftercare request is proposed for explicit approval');
select set_config('test.jobrow', (select to_jsonb(j)::text from public.service_jobs j where j.id = '50000000-0000-4000-8000-000000000004'), true);
select set_config('test.events', (select count(*)::text from public.service_job_events where job_id = '50000000-0000-4000-8000-000000000004'), true);
select set_config('test.r7', public.tst_next_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.c7')::jsonb, 7)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r7')::uuid,
  (current_setting('test.a7')::jsonb ->> 'approval_id')::uuid, repeat('2', 64), array['service_aftercare_open']) ->> 'status', 'ok', 'The aftercare approval is consumed once');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select set_config('test.case4', public.open_service_aftercare('50000000-0000-4000-8000-000000000004', (current_setting('test.a7')::jsonb ->> 'approval_id')::uuid, 'Lỗi tái phát')::text, true);
select is(public.open_service_aftercare('50000000-0000-4000-8000-000000000004', (current_setting('test.a7')::jsonb ->> 'approval_id')::uuid, 'Lỗi tái phát')::text, current_setting('test.case4'), 'Replaying the same approval key returns the same case');
select throws_ok($$select public.open_service_aftercare('50000000-0000-4000-8000-000000000004', gen_random_uuid(), 'Lại lỗi')$$, '22023', 'aftercare case open', 'A second unresolved aftercare case for the same job is refused');
reset role;
select public.tst_svc();
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.r7')::uuid,
  (current_setting('test.a7')::jsonb ->> 'approval_id')::uuid, 'succeeded', jsonb_build_object('resource_id', current_setting('test.case4'))) ->> 'outcome', 'succeeded',
  'Aftercare is verified from the case keyed by the approval');
select is((select count(*) from public.service_cases where kind = 'aftercare' and job_id = '50000000-0000-4000-8000-000000000004')::integer, 1, 'Exactly one aftercare case exists');
select is((select to_jsonb(j)::text from public.service_jobs j where j.id = '50000000-0000-4000-8000-000000000004'), current_setting('test.jobrow'), 'The completed job is unchanged');
select is((select count(*)::text from public.service_job_events where job_id = '50000000-0000-4000-8000-000000000004'), current_setting('test.events'), 'The completed job history is unchanged');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'service_aftercare_open',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000004', 'job_version', current_setting('test.v4')::integer, 'reason', 'Lại lỗi')),
  'A job with an unresolved aftercare case is no longer a valid target');

set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000a1');
select set_config('test.ch6', public.request_job_change('50000000-0000-4000-8000-000000000006', 'cancel', null, 'Đổi ý')::text, true);
reset role;
select public.tst_svc();
select set_config('test.w6', public.tst_ctx('00000000-0000-4000-8000-0000000000b2', 'worker', 8)::text, true);
select set_config('test.a8', public.tst_propose('00000000-0000-4000-8000-0000000000b2', current_setting('test.w6')::jsonb, 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.ch6'), 'job_id', '50000000-0000-4000-8000-000000000006', 'job_version', 1, 'kind', 'cancel', 'decision', 'agreed'), '3')::text, true);
select is(current_setting('test.a8')::jsonb ->> 'status', 'ok', 'The counterparty proposes agreeing to a cancellation');
select set_config('test.r8', public.tst_next_run('00000000-0000-4000-8000-0000000000b2', current_setting('test.w6')::jsonb, 8)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000b2', current_setting('test.r8')::uuid,
  (current_setting('test.a8')::jsonb ->> 'approval_id')::uuid, repeat('3', 64), array['job_change_decision']) ->> 'status', 'ok', 'The cancellation approval is consumed once');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select is(public.decide_job_change(current_setting('test.ch6')::uuid, 'agreed'), 'agreed', 'The approved effect agrees through the owner command');
reset role;
select public.tst_svc();
select is((select count(*) from public.job_change_requests where id = current_setting('test.ch6')::uuid)::integer, 0, 'An agreed cancellation archives the live proposal together with the job');
select is((select count(*) from public.service_jobs where id = '50000000-0000-4000-8000-000000000006')::integer, 0, 'The released job leaves the live table');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000b2', current_setting('test.r8')::uuid,
  (current_setting('test.a8')::jsonb ->> 'approval_id')::uuid, 'succeeded', jsonb_build_object('resource_id', current_setting('test.ch6'))) ->> 'outcome', 'succeeded',
  'An agreed cancellation is verified from the archived release record');
select is((select count(*) from public.service_job_releases where job_id = '50000000-0000-4000-8000-000000000006' and reason = 'agreed_cancellation')::integer, 1, 'Exactly one release record exists');
select is((select cancelled_by from public.service_requests where id = '10000000-0000-4000-8000-000000000006'), '00000000-0000-4000-8000-0000000000a1'::uuid, 'The request cancellation is attributed to its owner, not to Kael');

select set_config('test.c9', public.tst_ctx('00000000-0000-4000-8000-0000000000d4', 'client', 9)::text, true);
select set_config('test.a9', public.tst_propose('00000000-0000-4000-8000-0000000000d4', current_setting('test.c9')::jsonb, 'job_change_request',
  jsonb_build_object('job_id', '50000000-0000-4000-8000-000000000007', 'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', 'Đổi ý'), '4')::text, true);
select is(current_setting('test.a9')::jsonb ->> 'status', 'ok', 'F1: a cancellation proposal is approved with an operation identity');
select set_config('test.r9', public.tst_next_run('00000000-0000-4000-8000-0000000000d4', current_setting('test.c9')::jsonb, 9)::text, true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000d4', current_setting('test.r9')::uuid,
  (current_setting('test.a9')::jsonb ->> 'approval_id')::uuid, repeat('4', 64), array['job_change_request']) ->> 'status', 'ok', 'F1: the approval is consumed once');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000d4');
select set_config('test.ch7', public.request_job_change('50000000-0000-4000-8000-000000000007', 'cancel', null, 'Đổi ý', 1, (current_setting('test.a9')::jsonb ->> 'approval_id')::uuid)::text, true);
select is(public.request_job_change('50000000-0000-4000-8000-000000000007', 'cancel', null, 'Đổi ý', 1, (current_setting('test.a9')::jsonb ->> 'approval_id')::uuid)::text,
  current_setting('test.ch7'), 'F1: replaying the proposal with the same operation key returns the same proposal');
select is(public.request_job_change('50000000-0000-4000-8000-000000000007', 'cancel', null, '  Đổi ý  ', 7, (current_setting('test.a9')::jsonb ->> 'approval_id')::uuid)::text,
  current_setting('test.ch7'), 'F1: a replay after the job version moved still returns the committed proposal');
select is((select count(*) from public.job_change_requests where job_id = '50000000-0000-4000-8000-000000000007')::integer, 1, 'F1: replays create exactly one proposal');
select throws_ok(format($$select public.request_job_change('50000000-0000-4000-8000-000000000007', 'cancel', null, 'Lý do khác', 1, %L)$$, current_setting('test.a9')::jsonb ->> 'approval_id'),
  '22023', 'operation key conflict', 'F1: the same key with different terms is refused');
select throws_ok(format($$select public.request_job_change('50000000-0000-4000-8000-000000000008', 'cancel', null, 'Đổi ý', 1, %L)$$, current_setting('test.a9')::jsonb ->> 'approval_id'),
  '22023', 'operation key conflict', 'F1: the same key cannot be reused for another job');
select is(public.job_change_outcome(p_operation_key := (current_setting('test.a9')::jsonb ->> 'approval_id')::uuid) ->> 'status', 'pending', 'F1: the requester reads the pending outcome by operation key');
select is(public.job_change_outcome(p_operation_key := (current_setting('test.a9')::jsonb ->> 'approval_id')::uuid) ->> 'id', current_setting('test.ch7'), 'F1: the outcome names the committed proposal');
select throws_ok($$select public.job_change_outcome()$$, '22023', 'exactly one selector required', 'F1: an outcome query needs a selector');
select throws_ok(format($$select public.job_change_outcome(%L, %L)$$, current_setting('test.ch7'), current_setting('test.a9')::jsonb ->> 'approval_id'),
  '22023', 'exactly one selector required', 'F1: an outcome query cannot use two selectors');
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select is(public.job_change_outcome(p_operation_key := (current_setting('test.a9')::jsonb ->> 'approval_id')::uuid) ->> 'status', 'none', 'F1: the counterparty cannot probe the requester operation key');
select is(public.job_change_outcome(p_change_id := current_setting('test.ch7')::uuid) ->> 'requested_by_me', 'false', 'F1: the counterparty sees the proposal as not requested by them');
select public.tst_as('00000000-0000-4000-8000-0000000000c3');
select is(public.job_change_outcome(p_change_id := current_setting('test.ch7')::uuid) ->> 'status', 'none', 'F1: a stranger learns nothing about the proposal');
reset role;
select public.tst_svc();
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000d4', current_setting('test.r9')::uuid,
  (current_setting('test.a9')::jsonb ->> 'approval_id')::uuid, 'succeeded', jsonb_build_object('resource_id', current_setting('test.ch1'))) ->> 'outcome', 'uncertain',
  'F1: another proposal of the same account is not accepted as the outcome of this approval');
select public.kael_finish_run('00000000-0000-4000-8000-0000000000d4', current_setting('test.r9')::uuid, 'completed', 'Chưa rõ', true, null, null, 0, 0, 0, null);
select set_config('test.r9b', (public.kael_start_run('00000000-0000-4000-8000-0000000000d4', '24100000-0000-4000-8000-000000000091',
  (current_setting('test.c9')::jsonb ->> 'conversation')::uuid, 'client', 'Kiểm tra lại') ->> 'run_id'), true);
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000d4', current_setting('test.r9b')::uuid,
  (current_setting('test.a9')::jsonb ->> 'approval_id')::uuid, repeat('4', 64), array['job_change_request'], 'reconcile') ->> 'status', 'reconcile', 'F1: the uncertain proposal is reconciled');
select is(public.kael_complete_approval('00000000-0000-4000-8000-0000000000d4', current_setting('test.r9b')::uuid,
  (current_setting('test.a9')::jsonb ->> 'approval_id')::uuid, 'succeeded', jsonb_build_object('resource_id', current_setting('test.ch7'))) ->> 'outcome', 'succeeded',
  'F1: reconciliation observes the proposal keyed by this approval');
select is((select count(*) from public.job_change_requests where job_id = '50000000-0000-4000-8000-000000000007')::integer, 1, 'F1: reconciliation created no second proposal');

select ok(not has_function_privilege('anon', 'public.job_change_outcome(uuid,uuid)', 'execute'), 'F2: anonymous callers cannot read change outcomes');
select ok(has_function_privilege('authenticated', 'public.job_change_outcome(uuid,uuid)', 'execute'), 'F2: signed-in callers can read their own change outcomes');
set local role authenticated;
select public.tst_as('00000000-0000-4000-8000-0000000000d4');
select set_config('test.ch8', public.request_job_change('50000000-0000-4000-8000-000000000008', 'cancel', null, 'Không cần nữa', 1, '71000000-0000-4000-8000-000000000008')::text, true);
select public.tst_as('00000000-0000-4000-8000-0000000000b2');
select is((select count(*) from public.service_requests where id = '10000000-0000-4000-8000-000000000008')::integer, 0, 'F2: the Worker cannot read the Customer request, so request state cannot prove the outcome');
select is(public.job_change_outcome(p_change_id := current_setting('test.ch8')::uuid) ->> 'status', 'pending', 'F2: the Worker reads the pending proposal');
select is(public.decide_job_change(current_setting('test.ch8')::uuid, 'agreed'), 'agreed', 'F2: the Worker agrees to the cancellation');
select is((select count(*) from public.job_change_requests where id = current_setting('test.ch8')::uuid)::integer, 0, 'F2: the live proposal left with the released job');
select is(public.job_change_outcome(p_change_id := current_setting('test.ch8')::uuid) ->> 'status', 'agreed', 'F2: the Worker reconciles the agreed cancellation from the release record');
select is(public.job_change_outcome(p_change_id := current_setting('test.ch8')::uuid) ->> 'decided_by_me', 'true', 'F2: the outcome attributes the decision to the Worker');
select is(public.job_change_outcome(p_change_id := current_setting('test.ch8')::uuid) ->> 'released', 'true', 'F2: the outcome marks the job as released');
select is(public.job_change_outcome(p_operation_key := '71000000-0000-4000-8000-000000000008') ->> 'status', 'none', 'F2: the Worker cannot resolve the Customer operation key');
select public.tst_as('00000000-0000-4000-8000-0000000000d4');
select is(public.job_change_outcome(p_change_id := current_setting('test.ch8')::uuid) ->> 'decided_by_me', 'false', 'F2: the requesting Customer is not shown as the decider');
select is(public.job_change_outcome(p_operation_key := '71000000-0000-4000-8000-000000000008') ->> 'status', 'agreed', 'F2: the requester reconciles by operation key after the job was released');
select is(public.job_change_outcome(p_operation_key := '71000000-0000-4000-8000-000000000008') ->> 'requested_by_me', 'true', 'F2: the operation key outcome belongs to the requester');
select public.tst_as('00000000-0000-4000-8000-0000000000c3');
select is(public.job_change_outcome(p_change_id := current_setting('test.ch8')::uuid) ->> 'status', 'none', 'F2: a stranger cannot read a released change');
select is(public.job_change_outcome(p_operation_key := '71000000-0000-4000-8000-000000000008') ->> 'status', 'none', 'F2: a stranger cannot resolve the operation key');
reset role;
select public.tst_svc();

select is((select count(*) from nestscout_private.kael_approvals where tool in ('job_change_request', 'job_change_decision', 'scope_change_decision', 'service_dispute_open', 'service_aftercare_open')
  and owner_id = '00000000-0000-4000-8000-0000000000a1' and status = 'consumed' and outcome = 'succeeded')::integer, 3, 'Every allowed customer operation left a succeeded approval record');

select is((select provolatile::text from pg_proc where oid = 'nestscout_private.kael_json_timestamptz(jsonb)'::regprocedure), 's', 'Timestamp parsing depends on session settings and is not declared immutable');

insert into public.service_requests (id, owner_id, submission_key, description)
select ('10000000-0000-4000-8000-0000000000' || n)::uuid, '00000000-0000-4000-8000-0000000000c3', ('20000000-0000-4000-8000-0000000000' || n)::uuid, 'Finished order fixture'
from generate_series(91, 92) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
select ('30000000-0000-4000-8000-0000000000' || n)::uuid, ('10000000-0000-4000-8000-0000000000' || n)::uuid,
  1, 'Original fixture scope', 100, 'VND', now() + interval '1 day', now(), '00000000-0000-4000-8000-0000000000c3'
from generate_series(91, 92) n;
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state)
select ('40000000-0000-4000-8000-0000000000' || n)::uuid, ('10000000-0000-4000-8000-0000000000' || n)::uuid,
  ('30000000-0000-4000-8000-0000000000' || n)::uuid, '00000000-0000-4000-8000-0000000000b2', now() + interval '1 day', 'accepted'
from generate_series(91, 92) n;
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, version)
select ('50000000-0000-4000-8000-0000000000' || n)::uuid, ('10000000-0000-4000-8000-0000000000' || n)::uuid,
  ('30000000-0000-4000-8000-0000000000' || n)::uuid, ('40000000-0000-4000-8000-0000000000' || n)::uuid,
  '00000000-0000-4000-8000-0000000000b2', 'assigned', 1
from generate_series(91, 92) n;
create function public.tst_open(p_actor uuid, p_mode text, p_n integer, p_job integer) returns uuid language plpgsql as $$
declare
  v_ctx jsonb := public.tst_ctx(p_actor, p_mode, p_n);
begin
  if p_job is not null then
    perform public.tst_propose(p_actor, v_ctx, 'job_change_request', jsonb_build_object('job_id', '50000000-0000-4000-8000-0000000000' || p_job,
      'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', 'Không cần nữa'), 'd');
  end if;
  perform public.kael_finish_run(p_actor, (v_ctx ->> 'run')::uuid, 'completed', 'Bạn xác nhận nhé', true, null, null, 0, 0, 1, null);
  return (v_ctx ->> 'task')::uuid;
end;
$$;
select set_config('test.unclear', public.tst_open('00000000-0000-4000-8000-0000000000c3', 'client', 96, 91)::text, true);
update nestscout_private.kael_approvals set status = 'superseded' where task_id = current_setting('test.unclear')::uuid;
select set_config('test.over', public.tst_open('00000000-0000-4000-8000-0000000000c3', 'client', 91, 91)::text, true);
select set_config('test.overworker', public.tst_open('00000000-0000-4000-8000-0000000000b2', 'worker', 92, 91)::text, true);
select set_config('test.earlier', public.tst_open('00000000-0000-4000-8000-0000000000c3', 'client', 97, 92)::text, true);
select set_config('test.newer', public.tst_ctx('00000000-0000-4000-8000-0000000000c3', 'client', 93)::text, true);
select is(public.tst_propose('00000000-0000-4000-8000-0000000000c3', current_setting('test.newer')::jsonb, 'job_change_request', jsonb_build_object('job_id',
  '50000000-0000-4000-8000-000000000092', 'job_version', 1, 'kind', 'cancel', 'proposed_for', '', 'reason', 'Đổi ý'), 'd') #> '{closed,0}' ->> 'id',
  current_setting('test.earlier'), 'A newer card names the older card for the same job that it closed');
select is((select t.status || '/' || a.status from public.kael_tasks t join nestscout_private.kael_approvals a on a.task_id = t.id
  where t.id = current_setting('test.earlier')::uuid), 'cancelled/superseded', 'The older card for the same job can no longer be confirmed');
select public.kael_finish_run('00000000-0000-4000-8000-0000000000c3', (current_setting('test.newer')::jsonb ->> 'run')::uuid, 'completed', 'Bạn xác nhận nhé', true, null, null, 0, 0, 1, null);
select set_config('test.other', current_setting('test.newer')::jsonb ->> 'task', true);
select set_config('test.named', public.tst_open('00000000-0000-4000-8000-0000000000c3', 'client', 94, null)::text, true);
select set_config('test.live', public.tst_open('00000000-0000-4000-8000-0000000000c3', 'client', 95, null)::text, true);
select is((select count(*) from public.kael_tasks where id in (current_setting('test.over')::uuid, current_setting('test.overworker')::uuid,
  current_setting('test.other')::uuid, current_setting('test.unclear')::uuid) and status = 'waiting_for_approval')::integer, 4, 'Four cards wait for an answer before the order ends');
update public.kael_tasks set title = 'Phản hồi đơn ' || (select order_reference from public.service_jobs where id = '50000000-0000-4000-8000-000000000091'),
  status = case id when current_setting('test.named')::uuid then 'paused' else 'running' end
where id in (current_setting('test.named')::uuid, current_setting('test.live')::uuid);
update public.kael_tasks set status = 'paused' where id = current_setting('test.unclear')::uuid;
update nestscout_private.kael_approvals a set status = 'consumed', outcome = 'uncertain', decided_at = clock_timestamp(), effect_run_id = a.run_id, effect_task_version = 2
where task_id = current_setting('test.unclear')::uuid;
select set_config('test.overat', (select updated_at::text from public.kael_tasks where id = current_setting('test.over')::uuid), true);
update public.service_jobs set stage = 'completed', version = version + 1 where id = '50000000-0000-4000-8000-000000000091';
select is((select status from public.kael_tasks where id = current_setting('test.over')::uuid), 'cancelled', 'A customer card about a finished order is closed');
select is((select status from public.kael_tasks where id = current_setting('test.overworker')::uuid), 'cancelled', 'A worker card about a finished order is closed');
select is((select status from public.kael_tasks where id = current_setting('test.named')::uuid), 'cancelled', 'A paused task that names the finished order is closed');
select is((select count(*) from nestscout_private.kael_approvals where task_id in (current_setting('test.over')::uuid, current_setting('test.overworker')::uuid) and status = 'superseded')::integer, 2,
  'The cards of a finished order can no longer be confirmed');
select is((select from_status || '>' || to_status || '@' || version from public.kael_task_events where task_id = current_setting('test.over')::uuid and event = 'order_ended'),
  'waiting_for_approval>cancelled@3', 'Closing the task leaves an event');
select is((select updated_at::text from public.kael_tasks where id = current_setting('test.over')::uuid), current_setting('test.overat'), 'Closing an old task does not move it to the top of the list');
select is((select status from public.kael_tasks where id = current_setting('test.live')::uuid), 'running', 'A task Kael is carrying out is left alone');
select is((select status from public.kael_tasks where id = current_setting('test.unclear')::uuid), 'paused', 'A task whose result is unknown is left for the check');
select is((select status from public.kael_tasks where id = current_setting('test.other')::uuid), 'waiting_for_approval', 'A card about another order is left alone');
delete from public.service_jobs where id = '50000000-0000-4000-8000-000000000092';
select is((select status from public.kael_tasks where id = current_setting('test.other')::uuid), 'cancelled', 'A card about a visit that was called off is closed');

select * from finish();
rollback;
