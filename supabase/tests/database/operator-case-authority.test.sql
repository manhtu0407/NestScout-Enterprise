begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('95000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated'),
  ('95000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated'),
  ('95000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated'),
  ('95000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated'),
  ('95000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated'),
  ('95000000-0000-4000-8000-000000000006', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values
  ('95000000-0000-4000-8000-000000000002'), ('95000000-0000-4000-8000-000000000003');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values
  ('95000000-0000-4000-8000-000000000002', 'local_fixture', true),
  ('95000000-0000-4000-8000-000000000003', 'local_fixture', true);
insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs) values
  ('95000000-0000-4000-8000-000000000002', 'Worker One', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true),
  ('95000000-0000-4000-8000-000000000003', 'Worker Two', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true);
insert into nestscout_private.operator_grants (user_id, basis, reference, expires_at, tier) values
  ('95000000-0000-4000-8000-000000000004', 'beta_program', 'authority-fixture', now() + interval '30 days', 'standard'),
  ('95000000-0000-4000-8000-000000000005', 'beta_program', 'authority-fixture', now() + interval '30 days', 'standard'),
  ('95000000-0000-4000-8000-000000000006', 'beta_program', 'authority-fixture', now() + interval '30 days', 'senior');

insert into public.service_requests (id, owner_id, submission_key, description, location, service_id)
  select ('95100000-0000-4000-8000-00000000000' || n)::uuid, '95000000-0000-4000-8000-000000000001',
    ('95200000-0000-4000-8000-00000000000' || n)::uuid, 'Authority request ' || n, 'Quận 1', 'electric'
  from generate_series(1, 2) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
  select ('95300000-0000-4000-8000-00000000000' || n)::uuid, ('95100000-0000-4000-8000-00000000000' || n)::uuid, 1, 'Scope ' || n,
    300000, 'VND', now() + interval '1 day', now(), '95000000-0000-4000-8000-000000000001'
  from generate_series(1, 2) n;

update nestscout_private.booking_v3_settings set enabled = true;
update nestscout_private.auto_dispatch_settings set enabled = true, max_active_jobs_per_worker = 10;
update nestscout_private.booking_merchant_policy set enabled = true, deposit_rate_bps = 1000,
  processor_contract_id = 'fixture-contract', verified_merchant_id = 'fixture-merchant', sandbox = true,
  refund_terms_version = 'fixture-refund-v1', refund_terms = 'Fixture refund terms';

create function public.tst_as(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', p_sub), true);
$$;
create function public.tst_service() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;
create function public.tst_invite(p_n integer, p_worker integer) returns uuid language plpgsql security definer as $$
declare
  v_id uuid;
begin
  insert into public.service_invitations (request_id, quote_id, worker_id, expires_at)
    values (('95100000-0000-4000-8000-00000000000' || p_n)::uuid, ('95300000-0000-4000-8000-00000000000' || p_n)::uuid,
      ('95000000-0000-4000-8000-00000000000' || p_worker)::uuid, now() + interval '2 hours') returning id into v_id;
  return v_id;
end;
$$;
create function public.tst_booked(p_n integer) returns uuid language plpgsql security definer as $$
declare
  v_invitation uuid := public.tst_invite(p_n, 2);
  v_hold uuid;
  v_state jsonb;
  v_reference uuid;
begin
  perform public.tst_as('95000000-0000-4000-8000-000000000002');
  v_hold := public.create_booking_hold(v_invitation, ('95300000-0000-4000-8000-00000000000' || p_n)::uuid, 1, gen_random_uuid());
  perform public.tst_as('95000000-0000-4000-8000-000000000001');
  v_state := public.prepare_service_deposit(v_hold);
  perform public.consent_to_service_deposit((v_state ->> 'id')::uuid, v_state ->> 'terms_hash', gen_random_uuid());
  select i.reference into v_reference from public.service_deposit_intents i where i.id = (v_state ->> 'id')::uuid;
  perform public.tst_service();
  perform public.record_payment_evidence('sandbox', 'br-' || p_n, repeat('d', 64), 'payment_received', 'deposit', 'fixture-contract',
    'fixture-merchant', v_reference, (v_state ->> 'amount_minor')::bigint, 'VND', now(), true);
  return (select j.id from public.service_jobs j where j.request_id = ('95100000-0000-4000-8000-00000000000' || p_n)::uuid);
end;
$$;
create function public.tst_step(p_job uuid, p_next text) returns void language plpgsql as $$
begin
  perform public.tst_as('95000000-0000-4000-8000-000000000002');
  perform public.advance_service_job(p_job, (select j.version from public.service_jobs j where j.id = p_job), p_next);
end;
$$;
create function public.tst_ver(p_job uuid) returns integer language sql as $$ select j.version from public.service_jobs j where j.id = p_job; $$;
grant execute on function public.tst_as(text), public.tst_service(), public.tst_invite(integer, integer), public.tst_booked(integer),
  public.tst_step(uuid, text), public.tst_ver(uuid) to authenticated, service_role;


create function public.tst_submit(p_job uuid) returns uuid language plpgsql as $$
begin
  perform public.tst_as('95000000-0000-4000-8000-000000000002');
  return public.submit_service_work(p_job, public.tst_ver(p_job), gen_random_uuid(), 'Evidence');
end;
$$;
create function public.tst_decide(p_submission uuid, p_decision text) returns void language plpgsql as $$
begin
  perform public.tst_as('95000000-0000-4000-8000-000000000001');
  perform public.decide_service_submission(p_submission,
    (select j.version from public.service_jobs j join public.service_submissions s on s.job_id = j.id where s.id = p_submission),
    p_decision, case when p_decision = 'accepted' then null else 'Reason' end);
end;
$$;


set local role authenticated;
select set_config('test.job1', public.tst_booked(1)::text, true);
select set_config('test.job2', public.tst_booked(2)::text, true);
select public.tst_step(current_setting('test.job1')::uuid, 'en_route');
select public.tst_step(current_setting('test.job1')::uuid, 'arrived');
select public.tst_step(current_setting('test.job1')::uuid, 'working');
select set_config('test.sub1', public.tst_submit(current_setting('test.job1')::uuid)::text, true);
select public.tst_decide(current_setting('test.sub1')::uuid, 'disputed');
select public.tst_step(current_setting('test.job2')::uuid, 'en_route');
select public.tst_step(current_setting('test.job2')::uuid, 'arrived');
select public.tst_step(current_setting('test.job2')::uuid, 'working');
select public.tst_decide(public.tst_submit(current_setting('test.job2')::uuid), 'accepted');
reset role;
select set_config('test.case1', (select id::text from public.service_cases where job_id = current_setting('test.job1')::uuid and kind = 'dispute'), true);
select set_config('test.intent1', (select i.id::text from public.service_deposit_intents i where i.request_id = '95100000-0000-4000-8000-000000000001'), true);
select is((select count(*)::integer from nestscout_private.service_case_events where case_id = current_setting('test.case1')::uuid and event = 'opened'), 1,
  'Opening a case writes an immutable audit event');

set local role authenticated;
select public.tst_as('95000000-0000-4000-8000-000000000001');
select throws_ok(format('select public.operator_claim_service_case(%L, gen_random_uuid())', current_setting('test.case1')), '42501', 'operator required',
  'A Customer cannot claim a case');
select public.tst_as('95000000-0000-4000-8000-000000000002');
select throws_ok(format('select public.operator_claim_service_case(%L, gen_random_uuid())', current_setting('test.case1')), '42501', 'operator required',
  'A Worker cannot claim a case');
select throws_ok(format('select public.operator_case_audit(%L)', current_setting('test.case1')), '42501', 'operator required',
  'Only an operator reads the case audit');

select public.tst_as('95000000-0000-4000-8000-000000000004');
select is(public.operator_claim_service_case(current_setting('test.case1')::uuid, '95900000-0000-4000-8000-000000000001') ->> 'duplicate', 'false',
  'An operator claims an open case');
select is(public.operator_claim_service_case(current_setting('test.case1')::uuid, '95900000-0000-4000-8000-000000000001') ->> 'duplicate', 'true',
  'A repeated claim is idempotent');
select is((select c.claimed_by_me from public.operator_open_service_cases() c where c.case_id = current_setting('test.case1')::uuid), true,
  'The queue shows the operator their own claim');
select public.tst_as('95000000-0000-4000-8000-000000000005');
select throws_ok(format('select public.operator_claim_service_case(%L, gen_random_uuid())', current_setting('test.case1')), 'PGRST', nestscout_private.conflict_body('case claimed'),
  'A second operator cannot claim a held case');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid())', current_setting('test.case1'), 'accepted', 'x'),
  'PGRST', nestscout_private.conflict_body('case claimed'), 'A second operator cannot resolve a held case');
select is((select c.claimed_by_other from public.operator_open_service_cases() c where c.case_id = current_setting('test.case1')::uuid), true,
  'The queue shows other operators that the case is held');
select is(public.operator_release_service_case(current_setting('test.case1')::uuid), false, 'An operator cannot release another operator''s claim');
select public.tst_as('95000000-0000-4000-8000-000000000004');
select is(public.operator_release_service_case(current_setting('test.case1')::uuid), true, 'The holder releases the claim');
select public.tst_as('95000000-0000-4000-8000-000000000005');
select is(public.operator_claim_service_case(current_setting('test.case1')::uuid, gen_random_uuid()) ->> 'duplicate', 'false',
  'A released case can be claimed by another operator');
select throws_ok(format('select public.operator_escalate_service_case(%L, %L, gen_random_uuid())', current_setting('test.case1'), ''),
  '22023', 'invalid escalation', 'Escalation requires a note');
select is(public.operator_escalate_service_case(current_setting('test.case1')::uuid, 'Needs senior review of pricing', '95900000-0000-4000-8000-000000000002') ->> 'escalated', 'true',
  'The holder escalates the case');
select is(public.operator_escalate_service_case(current_setting('test.case1')::uuid, 'Needs senior review of pricing', '95900000-0000-4000-8000-000000000003') ->> 'duplicate', 'true',
  'A repeated escalation is idempotent');
select public.tst_as('95000000-0000-4000-8000-000000000004');
select throws_ok(format('select public.operator_claim_service_case(%L, gen_random_uuid())', current_setting('test.case1')), '42501', 'senior operator required',
  'A standard operator cannot claim an escalated case');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid())', current_setting('test.case1'), 'accepted', 'x'),
  '42501', 'senior operator required', 'A standard operator cannot resolve an escalated case');

select public.tst_as('95000000-0000-4000-8000-000000000006');
select is(public.operator_claim_service_case(current_setting('test.case1')::uuid, '95900000-0000-4000-8000-000000000004') ->> 'duplicate', 'false',
  'A senior operator claims an escalated case');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid(), 0, 50000)', current_setting('test.case1'), 'accepted', 'Price reduced'),
  '42501', 'finance authority not enabled', 'A price adjustment is refused while finance authority is disabled');
select throws_ok(format('select public.operator_request_service_refund(%L, 1000, gen_random_uuid(), %L)',
  current_setting('test.intent1'), 'goodwill'),
  '42501', 'finance authority not enabled', 'An operator refund request is refused while finance authority is disabled');
reset role;
select is((select enabled from nestscout_private.operator_finance_policy), false, 'Finance authority is disabled by default');
update nestscout_private.operator_finance_policy set enabled = true, require_second_approver = true, max_case_refund_minor = 25000,
  approved_by = 'fixture', approved_reference = 'fixture-finance-policy';

set local role authenticated;
select public.tst_as('95000000-0000-4000-8000-000000000006');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid(), 1000, 0)', current_setting('test.case1'), 'accepted', 'x'),
  '22023', 'invalid resolution', 'A dispute cannot carry a refund');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid(), 0, 300000)', current_setting('test.case1'), 'accepted', 'x'),
  '22023', 'adjustment exceeds agreed price', 'An adjustment cannot remove the whole agreed price');
select is(public.operator_resolve_service_case(current_setting('test.case1')::uuid, 'accepted', 'Partial defect confirmed',
  '95900000-0000-4000-8000-000000000005', 0, 50000) ->> 'job_stage', 'completed', 'A senior operator resolves the dispute with a price adjustment');
select is(public.operator_resolve_service_case(current_setting('test.case1')::uuid, 'accepted', 'Partial defect confirmed',
  '95900000-0000-4000-8000-000000000005', 0, 50000) ->> 'duplicate', 'true', 'A repeated resolution is idempotent');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, %L, 0, 60000)', current_setting('test.case1'), 'accepted', 'Partial defect confirmed',
  '95900000-0000-4000-8000-000000000005'), 'PGRST', nestscout_private.conflict_body('case already resolved'), 'A different adjustment under the same key is refused');
select public.tst_as('95000000-0000-4000-8000-000000000004');
select throws_ok(format('select public.operator_claim_service_case(%L, gen_random_uuid())', current_setting('test.case1')), 'PGRST', nestscout_private.conflict_body('case already resolved'),
  'A resolved case cannot be claimed');
select is((select count(*)::integer from public.operator_case_audit(current_setting('test.case1')::uuid)), 8, 'The case audit holds every authority step');
reset role;
select is((select string_agg(event, ',' order by id) from nestscout_private.service_case_events where case_id = current_setting('test.case1')::uuid),
  'opened,claimed,released,claimed,escalated,claimed,adjustment_recorded,resolved', 'The audit records open, claim, release, escalation and resolution in order');
select is((select s.agreed_minor || '/' || s.deposit_credit_minor || '/' || s.balance_due_minor from nestscout_private.job_settlements s where s.job_id = current_setting('test.job1')::uuid),
  '250000/30000/220000', 'The adjustment lowers the agreed price and the settlement balance');
select throws_ok(format('update nestscout_private.service_case_events set detail = %L where case_id = %L', '{}', current_setting('test.case1')),
  '42501', 'case audit is append-only', 'Case audit events cannot be altered');
select throws_ok(format('delete from nestscout_private.service_case_events where case_id = %L', current_setting('test.case1')),
  '42501', 'case audit is append-only', 'Case audit events cannot be deleted');
select is((select count(*)::integer from nestscout_private.service_refunds r join public.service_deposit_intents i on i.id = r.intent_id
  where i.request_id = '95100000-0000-4000-8000-000000000001'), 0, 'A price adjustment moves no money by itself');

create function pg_temp.original_history(p_job uuid) returns text language sql as $f$
  select md5(
    coalesce((select to_jsonb(j)::text from public.service_jobs j where j.id = p_job), '')
    || coalesce((select to_jsonb(s)::text from nestscout_private.job_settlements s where s.job_id = p_job), '')
    || coalesce((select jsonb_agg(to_jsonb(u) order by u.id)::text from public.service_submissions u where u.job_id = p_job), '')
    || coalesce((select jsonb_agg(to_jsonb(e) order by e.id)::text from public.service_job_events e where e.job_id = p_job), ''));
$f$;
select set_config('test.history2', pg_temp.original_history(current_setting('test.job2')::uuid), true);
set local role authenticated;
select public.tst_as('95000000-0000-4000-8000-000000000001');
select set_config('test.case2', public.open_service_aftercare(current_setting('test.job2')::uuid, gen_random_uuid(), 'Leak returned')::text, true);
reset role;
select is(pg_temp.original_history(current_setting('test.job2')::uuid), current_setting('test.history2'),
  'B16: opening aftercare rewrites neither the work, the submission, the events nor the settlement');
insert into nestscout_private.operator_grants (user_id, basis, reference, expires_at) values
  ('95000000-0000-4000-8000-000000000001', 'beta_program', 'conflict-fixture', now() + interval '30 days');
set local role authenticated;
select public.tst_as('95000000-0000-4000-8000-000000000001');
select throws_ok(format('select public.operator_claim_service_case(%L, gen_random_uuid())', current_setting('test.case2')), '42501', 'operator unavailable',
  'A party to the job cannot act as its operator');
reset role;
update nestscout_private.operator_grants set revoked_at = clock_timestamp() where user_id = '95000000-0000-4000-8000-000000000001';

set local role authenticated;
select public.tst_as('95000000-0000-4000-8000-000000000004');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid(), 5000, 0)', current_setting('test.case2'), 'declined', 'x'),
  '22023', 'invalid resolution', 'A declined warranty claim cannot carry a refund');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid(), 0, 5000)', current_setting('test.case2'), 'resolved', 'x'),
  '22023', 'invalid resolution', 'Only an accepted dispute can carry a price adjustment');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid(), 30000, 0)', current_setting('test.case2'), 'resolved', 'x'),
  '22023', 'refund above authority', 'A refund above the configured authority is refused');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid(), 0, 0, true)', current_setting('test.case2'), 'declined', 'x'),
  '22023', null, 'Worker fault cannot be recorded on a declined case');
select set_config('test.res2', public.operator_resolve_service_case(current_setting('test.case2')::uuid, 'resolved', 'Goodwill after repair visit',
  '95900000-0000-4000-8000-000000000006', 20000, 0, true)::text, true);
select is(current_setting('test.res2')::jsonb ->> 'duplicate', 'false', 'An operator resolves the warranty claim with a refund request');
select is(public.operator_resolve_service_case(current_setting('test.case2')::uuid, 'resolved', 'Goodwill after repair visit',
  '95900000-0000-4000-8000-000000000006', 20000, 0, true) ->> 'refund_id', current_setting('test.res2')::jsonb ->> 'refund_id',
  'A repeated resolution returns the same refund');
reset role;
select is((select count(*)::integer from nestscout_private.service_refunds r join public.service_deposit_intents i on i.id = r.intent_id
  where i.request_id = '95100000-0000-4000-8000-000000000002'), 1, 'A replayed resolution never creates a second refund');
select is((select r.status || '/' || r.reason || '/' || r.amount_minor || '/' || (r.requested_by = '95000000-0000-4000-8000-000000000004')::text
  from nestscout_private.service_refunds r where r.id = (current_setting('test.res2')::jsonb ->> 'refund_id')::uuid),
  'requested/case_resolution/20000/true', 'The refund is only requested and records who asked');
select is((select count(*)::integer from public.notifications where recipient_id = '95000000-0000-4000-8000-000000000001' and kind = 'case_resolved'
  and request_id = '95100000-0000-4000-8000-000000000002' and body like '%chưa phải xác nhận đã hoàn tiền%'), 1,
  'The Customer is told the refund is requested, not paid');
select ok((select r.worker_fault from nestscout_private.service_case_resolutions r where r.case_id = current_setting('test.case2')::uuid),
  'The operator decision records the workmanship fault that removes the job from the reward');
select is((select string_agg(recipient_id::text, ',') from public.notifications where kind = 'case_resolved'
  and request_id = '95100000-0000-4000-8000-000000000002' and body like '%quay lại sửa miễn phí cho khách%'), '95000000-0000-4000-8000-000000000002',
  'Only the Worker of that job is told once to return and repair for free');
select is((select count(*)::integer from public.notifications where kind = 'refund_update' and request_id = '95100000-0000-4000-8000-000000000002'), 0,
  'A case refund sends no second notification');

set local role authenticated;
select public.tst_as('95000000-0000-4000-8000-000000000004');
select throws_ok(format('select public.approve_service_refund(%L)', current_setting('test.res2')::jsonb ->> 'refund_id'), '42501', 'second approver required',
  'The operator who requested a refund cannot approve it');
select public.tst_as('95000000-0000-4000-8000-000000000005');
select is(public.approve_service_refund((current_setting('test.res2')::jsonb ->> 'refund_id')::uuid) ->> 'status', 'approved', 'A second operator approves the refund');
reset role;
update nestscout_private.operator_finance_policy set enabled = false;
set local role authenticated;
select public.tst_as('95000000-0000-4000-8000-000000000005');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid(), 1000, 0)', current_setting('test.case2'), 'resolved', 'x'),
  'PGRST', nestscout_private.conflict_body('case already resolved'), 'A resolved case stays final when authority changes');
reset role;
select is((select status from nestscout_private.service_refunds where id = (current_setting('test.res2')::jsonb ->> 'refund_id')::uuid), 'approved',
  'Approval is not payment: the refund waits for provider evidence');

reset role;
select throws_ok($$update nestscout_private.service_case_resolutions set note = 'edited'$$, '42501', 'evidence is append-only', 'B14: a case resolution cannot be rewritten');
select throws_ok($$delete from nestscout_private.service_case_resolutions$$, '42501', 'evidence is append-only', 'B14: a case resolution cannot be deleted');

reset role;
select set_config('test.intent2', (select i.id::text from public.service_deposit_intents i where i.request_id = '95100000-0000-4000-8000-000000000002'), true);
update nestscout_private.operator_finance_policy set enabled = true;
insert into nestscout_private.operator_grants (user_id, basis, reference, expires_at, tier) values
  ('95000000-0000-4000-8000-000000000001', 'beta_program', 'authority-fixture', now() + interval '30 days', 'standard'),
  ('95000000-0000-4000-8000-000000000002', 'beta_program', 'authority-fixture', now() + interval '30 days', 'standard')
  on conflict (user_id) do update set revoked_at = null, expires_at = excluded.expires_at, tier = excluded.tier;

set local role authenticated;
select public.tst_as('95000000-0000-4000-8000-000000000001');
select throws_ok(format('select public.operator_request_service_refund(%L, 1000, gen_random_uuid(), %L)', current_setting('test.intent2'), 'self'),
  '42501', 'operator unavailable', 'An operator cannot request a refund on their own deposit');
select public.tst_as('95000000-0000-4000-8000-000000000002');
select throws_ok(format('select public.operator_request_service_refund(%L, 1000, gen_random_uuid(), %L)', current_setting('test.intent2'), 'self'),
  '42501', 'operator unavailable', 'An operator cannot request a refund on a job they work');
select public.tst_as('95000000-0000-4000-8000-000000000004');
select set_config('test.selfrefund', public.operator_request_service_refund(current_setting('test.intent2')::uuid, 1000,
  '95900000-0000-4000-8000-000000000009', 'goodwill') ->> 'id', true);
select public.tst_as('95000000-0000-4000-8000-000000000001');
select throws_ok(format('select public.approve_service_refund(%L)', current_setting('test.selfrefund')), '42501', 'operator unavailable',
  'An operator cannot approve a refund of their own deposit');
select public.tst_as('95000000-0000-4000-8000-000000000002');
select throws_ok(format('select public.approve_service_refund(%L)', current_setting('test.selfrefund')), '42501', 'operator unavailable',
  'An operator cannot approve a refund on a job they work');
select public.tst_as('95000000-0000-4000-8000-000000000005');
select is(public.approve_service_refund(current_setting('test.selfrefund')::uuid) ->> 'status', 'approved', 'An uninvolved second operator still approves');

reset role;
select is((select count(*)::integer from nestscout_private.worker_payouts), 0, 'No payout exists before the clawback fixture');
insert into nestscout_private.worker_payouts (settlement_id, worker_id, gross_minor, fee_minor, amount_minor, request_key, requested_by)
  select s.id, s.worker_id, 300000, 30000, 270000, '95900000-0000-4000-8000-000000000010', '95000000-0000-4000-8000-000000000004'
  from nestscout_private.job_settlements s where s.job_id = current_setting('test.job2')::uuid;
update nestscout_private.worker_payouts set status = 'approved', approved_by = '95000000-0000-4000-8000-000000000005', approved_at = clock_timestamp();
update nestscout_private.worker_payouts set status = 'processing';
select nestscout_private.request_booking_refund(current_setting('test.intent2')::uuid, null, 3000, 'operator_decision', 'operator:inflight');
update nestscout_private.worker_payouts set status = 'succeeded', provider_payout_ref = 'fixture-payout-ref';

set local role authenticated;
select public.tst_as('95000000-0000-4000-8000-000000000004');
select is((select count(*)::integer from public.operator_finance_exceptions() where kind = 'worker_clawback_required' and amount_minor in (1000, 20000)), 0,
  'A refund requested before the payout was requested is not a clawback exception');
select is((select count(*)::integer from public.operator_finance_exceptions() where kind = 'worker_clawback_required' and amount_minor = 3000), 1,
  'A refund created while the payout was processing surfaces as a clawback exception');
select public.operator_request_service_refund(current_setting('test.intent2')::uuid, 2000, '95900000-0000-4000-8000-000000000011', 'after payout');
select is((select count(*)::integer from public.operator_finance_exceptions() where kind = 'worker_clawback_required' and amount_minor = 2000), 1,
  'A refund requested after a successful payout surfaces as a clawback exception');
reset role;

select * from finish();
rollback;
