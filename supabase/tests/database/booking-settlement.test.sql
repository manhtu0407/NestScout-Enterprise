begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('97000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated'),
  ('97000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated'),
  ('97000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated'),
  ('97000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated'),
  ('97000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values
  ('97000000-0000-4000-8000-000000000002'), ('97000000-0000-4000-8000-000000000003');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values
  ('97000000-0000-4000-8000-000000000002', 'local_fixture', true),
  ('97000000-0000-4000-8000-000000000003', 'local_fixture', true);
insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs) values
  ('97000000-0000-4000-8000-000000000002', 'Worker One', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true),
  ('97000000-0000-4000-8000-000000000003', 'Worker Two', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true);
insert into nestscout_private.operator_grants (user_id, basis, reference, expires_at) values
  ('97000000-0000-4000-8000-000000000005', 'beta_program', 'finance-fixture', now() + interval '30 days');
update nestscout_private.operator_finance_policy set enabled = true, require_second_approver = false, approved_by = 'fixture', approved_reference = 'fixture-finance-policy';

insert into public.service_requests (id, owner_id, submission_key, description, location, service_id)
  select ('97100000-0000-4000-8000-00000000000' || n)::uuid, '97000000-0000-4000-8000-000000000001',
    ('97200000-0000-4000-8000-00000000000' || n)::uuid, 'Request ' || n, 'Quận 1', 'electric'
  from generate_series(1, 5) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
  select ('97300000-0000-4000-8000-00000000000' || n)::uuid, ('97100000-0000-4000-8000-00000000000' || n)::uuid, 1, 'Scope ' || n,
    200000, 'VND', now() + interval '1 day', now(), '97000000-0000-4000-8000-000000000001'
  from generate_series(1, 5) n;
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at)
  select ('97400000-0000-4000-8000-00000000000' || n)::uuid, ('97100000-0000-4000-8000-00000000000' || n)::uuid,
    ('97300000-0000-4000-8000-00000000000' || n)::uuid, '97000000-0000-4000-8000-000000000002', now() + interval '2 hours'
  from generate_series(1, 5) n;

update nestscout_private.booking_v3_settings set enabled = true;
update nestscout_private.auto_dispatch_settings set max_active_jobs_per_worker = 10;
update nestscout_private.booking_merchant_policy set enabled = true, deposit_rate_bps = 1000,
  processor_contract_id = 'fixture-contract', verified_merchant_id = 'fixture-merchant', sandbox = true,
  refund_terms_version = 'fixture-refund-v1', refund_terms = 'Fixture refund terms';

create function public.tst_as(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', p_sub), true);
$$;
create function public.tst_service() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;
create function public.tst_booked(p_n integer) returns uuid language plpgsql security definer as $$
declare
  v_hold uuid;
  v_state jsonb;
  v_reference uuid;
begin
  perform public.tst_as('97000000-0000-4000-8000-000000000002');
  v_hold := public.create_booking_hold(('97400000-0000-4000-8000-00000000000' || p_n)::uuid,
    ('97300000-0000-4000-8000-00000000000' || p_n)::uuid, 1, gen_random_uuid());
  perform public.tst_as('97000000-0000-4000-8000-000000000001');
  v_state := public.prepare_service_deposit(v_hold);
  perform public.consent_to_service_deposit((v_state ->> 'id')::uuid, v_state ->> 'terms_hash', gen_random_uuid());
  select i.reference into v_reference from public.service_deposit_intents i where i.id = (v_state ->> 'id')::uuid;
  perform public.tst_service();
  perform public.record_payment_evidence('sandbox', 'dep-' || p_n, repeat('d', 64), 'payment_received', 'deposit', 'fixture-contract',
    'fixture-merchant', v_reference, (v_state ->> 'amount_minor')::bigint, 'VND', now(), true);
  return (select j.id from public.service_jobs j where j.request_id = ('97100000-0000-4000-8000-00000000000' || p_n)::uuid);
end;
$$;
create function public.tst_step(p_job uuid, p_next text) returns void language plpgsql as $$
begin
  perform public.tst_as('97000000-0000-4000-8000-000000000002');
  perform public.advance_service_job(p_job, (select j.version from public.service_jobs j where j.id = p_job), p_next);
end;
$$;
create function public.tst_submit(p_job uuid) returns uuid language plpgsql as $$
begin
  perform public.tst_step(p_job, 'en_route');
  perform public.tst_step(p_job, 'arrived');
  perform public.tst_step(p_job, 'working');
  perform public.tst_as('97000000-0000-4000-8000-000000000002');
  return public.submit_service_work(p_job, (select j.version from public.service_jobs j where j.id = p_job), gen_random_uuid(), 'Evidence');
end;
$$;
create function public.tst_decide(p_submission uuid, p_decision text) returns void language plpgsql as $$
begin
  perform public.tst_as('97000000-0000-4000-8000-000000000001');
  perform public.decide_service_submission(p_submission,
    (select j.version from public.service_jobs j join public.service_submissions s on s.job_id = j.id where s.id = p_submission),
    p_decision, case when p_decision = 'accepted' then null else 'Reason' end);
end;
$$;
create function public.tst_balance(p_event text, p_hash text, p_kind text, p_ref uuid, p_amount bigint, p_merchant text default 'fixture-merchant')
returns jsonb language plpgsql as $$
begin
  perform public.tst_service();
  return public.record_payment_evidence('sandbox', p_event, repeat(p_hash, 64), p_kind, 'balance', 'fixture-contract', p_merchant,
    p_ref, p_amount, 'VND', now(), true);
end;
$$;
grant execute on function public.tst_as(text), public.tst_service(), public.tst_booked(integer), public.tst_step(uuid, text),
  public.tst_submit(uuid), public.tst_decide(uuid, text), public.tst_balance(text, text, text, uuid, bigint, text)
  to authenticated, service_role;

set local role authenticated;
select set_config('test.job1', public.tst_booked(1)::text, true);
select set_config('test.job2', public.tst_booked(2)::text, true);
select set_config('test.job3', public.tst_booked(3)::text, true);
select set_config('test.job4', public.tst_booked(4)::text, true);
reset role;
select is((select count(*)::integer from public.service_jobs where id in (current_setting('test.job1')::uuid, current_setting('test.job2')::uuid,
  current_setting('test.job3')::uuid, current_setting('test.job4')::uuid)), 4, 'Four bookings were confirmed from verified deposits');
select is((select count(*)::integer from nestscout_private.job_settlements), 0, 'No settlement exists before the Customer accepts the work');

set local role authenticated;
select public.tst_decide(public.tst_submit(current_setting('test.job1')::uuid), 'accepted');
reset role;
select is((select status from nestscout_private.job_settlements where job_id = current_setting('test.job1')::uuid), 'awaiting_balance',
  'Customer acceptance opens a balance settlement');
select is((select agreed_minor || '/' || deposit_credit_minor || '/' || balance_due_minor from nestscout_private.job_settlements
  where job_id = current_setting('test.job1')::uuid), '200000/20000/180000', 'The deposit is credited and the balance is the exact remainder');
select is((select count(*)::integer from public.notifications where kind = 'balance_due' and recipient_id = '97000000-0000-4000-8000-000000000001'), 1,
  'The Customer is told a balance is pending without any claim of receipt');
select set_config('test.ref1', (select reference::text from nestscout_private.job_settlements where job_id = current_setting('test.job1')::uuid), true);
select set_config('test.intent1', (select intent_id::text from nestscout_private.job_settlements where job_id = current_setting('test.job1')::uuid), true);

set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000001');
select is((select status || '/' || payable::text from public.customer_settlement_status() where job_id = current_setting('test.job1')::uuid),
  'awaiting_balance/false', 'Customer sees the pending balance and that no in-app payment is available');
select public.tst_as('97000000-0000-4000-8000-000000000004');
select is((select count(*)::integer from public.customer_settlement_status()), 0, 'A foreign Customer sees no settlement');
select public.tst_as('97000000-0000-4000-8000-000000000002');
select is((select customer_settled::text || '/' || payout_enabled::text from public.worker_settlement_status() where job_id = current_setting('test.job1')::uuid),
  'false/false', 'Worker sees that the Customer has not settled and that no payout exists');
select public.tst_as('97000000-0000-4000-8000-000000000003');
select is((select count(*)::integer from public.worker_settlement_status()), 0, 'Another Worker sees no settlement');
select public.tst_as('97000000-0000-4000-8000-000000000001');
select throws_ok(format('select public.reconcile_job_settlement(%L)', current_setting('test.job1')), '42501', 'permission denied for function reconcile_job_settlement',
  'A Customer cannot reconcile or close a settlement');
reset role;

set local role service_role;
select is(public.tst_balance('b1', 'a', 'payment_received', current_setting('test.ref1')::uuid, 100000) ->> 'disposition', 'applied',
  'A verified partial balance payment is applied');
select is(public.tst_balance('b1', 'a', 'payment_received', current_setting('test.ref1')::uuid, 100000) ->> 'duplicate', 'true',
  'A repeated balance callback is a duplicate');
select throws_ok(format('select public.tst_balance(%L, %L, %L, %L, 100000)', 'b1', 'b', 'payment_received', current_setting('test.ref1')),
  '40001', 'evidence event conflict', 'The same provider event with different content is refused');
select is(public.tst_balance('b2', 'c', 'payment_failed', current_setting('test.ref1')::uuid, 80000) ->> 'settlement_status', 'balance_failed',
  'A failed balance attempt is recorded as B15 and settles nothing');
select is(public.tst_balance('b3', 'd', 'payment_received', current_setting('test.ref1')::uuid, 80000, 'other-merchant') ->> 'disposition', 'mismatch',
  'Balance funds to another merchant never count');
select is(public.tst_balance('b4', 'e', 'payment_received', gen_random_uuid(), 80000) ->> 'disposition', 'unmatched',
  'Balance funds that match no settlement are held for reconciliation');
reset role;
select is((select status from nestscout_private.job_settlements where job_id = current_setting('test.job1')::uuid), 'balance_failed',
  'The settlement stays open after failed, mismatched and unmatched events');
select is(nestscout_private.settlement_collected_minor((select id from nestscout_private.job_settlements where job_id = current_setting('test.job1')::uuid)),
  100000::bigint, 'Only the verified partial payment counts as collected');

set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000005');
select ok(exists (select 1 from public.operator_finance_exceptions() where kind = 'balance_failed'), 'The operator sees the failed balance');
reset role;

set local role service_role;
select is(public.tst_balance('b5', 'f', 'payment_received', current_setting('test.ref1')::uuid, 80000) ->> 'settlement_status', 'closed',
  'The remaining verified payment closes the settlement');
select public.tst_service();
select is(public.reconcile_job_settlement(current_setting('test.job1')::uuid) ->> 'closed', 'true', 'Reconciliation reports the closed settlement without change');
select is(public.tst_balance('b6', '1', 'payment_received', current_setting('test.ref1')::uuid, 1000) ->> 'disposition', 'excess',
  'Payment after closure is excess');
reset role;
select is((select amount_minor from nestscout_private.service_refunds where intent_id = current_setting('test.intent1')::uuid and reason = 'balance_overpayment'),
  1000::bigint, 'The overpayment is queued for refund for its exact amount');
select is((select status from nestscout_private.job_settlements where job_id = current_setting('test.job1')::uuid), 'closed', 'The settlement remains closed');

set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000005');
select throws_ok(format('select public.operator_request_service_refund(%L, 200001, gen_random_uuid(), %L)', current_setting('test.intent1'), 'x'),
  '22023', 'refund exceeds collected funds', 'Refunds cannot exceed everything collected across deposit and balance');
select is(public.operator_request_service_refund(current_setting('test.intent1')::uuid, 200000, gen_random_uuid(), 'goodwill') ->> 'status', 'requested',
  'Refunds up to the total verified funds can be requested');
select public.tst_as('97000000-0000-4000-8000-000000000001');
select is((select status || '/' || balance_collected_minor::text from public.customer_settlement_status() where job_id = current_setting('test.job1')::uuid),
  'closed/181000', 'Customer sees a closed settlement and everything collected, including the overpayment');
select is((select refund_succeeded_minor from public.customer_settlement_status() where job_id = current_setting('test.job1')::uuid), 0::bigint,
  'Requested refunds are never presented as refunded');
select public.tst_as('97000000-0000-4000-8000-000000000002');
select is((select customer_settled::text from public.worker_settlement_status() where job_id = current_setting('test.job1')::uuid), 'true',
  'Worker sees the Customer side is settled');
select is((select payout_enabled::text from public.worker_settlement_status() where job_id = current_setting('test.job1')::uuid), 'false',
  'Worker payout stays disabled with no provider');
reset role;

set local role service_role;
select public.tst_service();
select throws_ok($$select public.record_payment_evidence('sandbox', 'xp', repeat('a', 64), 'payment_received', 'bogus', 'fixture-contract',
  'fixture-merchant', gen_random_uuid(), 1, 'VND', now(), true)$$, '22023', 'invalid payment evidence', 'Unknown payment purposes are refused');
reset role;

select set_config('test.intent2', (select i.id::text from public.service_deposit_intents i where i.request_id = '97100000-0000-4000-8000-000000000002'), true);
set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000005');
select is(public.operator_request_service_refund(current_setting('test.intent2')::uuid, 5000, gen_random_uuid(), 'goodwill') ->> 'status', 'requested',
  'The operator requests a partial deposit refund before the work is finished');
select public.tst_decide(public.tst_submit(current_setting('test.job2')::uuid), 'accepted');
reset role;
select is((select deposit_credit_minor || '/' || balance_due_minor from nestscout_private.job_settlements where job_id = current_setting('test.job2')::uuid),
  '15000/185000', 'A deposit refund committed before closure raises the balance owed');

set local role authenticated;
select set_config('test.sub3', public.tst_submit(current_setting('test.job3')::uuid)::text, true);
select public.tst_decide(current_setting('test.sub3')::uuid, 'disputed');
reset role;
select is((select stage from public.service_jobs where id = current_setting('test.job3')::uuid), 'submitted', 'A disputed job stays submitted');
select is((select count(*)::integer from nestscout_private.job_settlements where job_id = current_setting('test.job3')::uuid), 0,
  'A disputed job opens no settlement');
select set_config('test.case3', (select id::text from public.service_cases where job_id = current_setting('test.job3')::uuid and kind = 'dispute'), true);

set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000001');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid())', current_setting('test.case3'), 'accepted', 'x'),
  '42501', 'operator required', 'A Customer cannot resolve their own dispute');
select public.tst_as('97000000-0000-4000-8000-000000000002');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid())', current_setting('test.case3'), 'accepted', 'x'),
  '42501', 'operator required', 'A Worker cannot resolve a dispute');
select public.tst_as('97000000-0000-4000-8000-000000000005');
select ok(exists (select 1 from public.operator_open_service_cases() where case_id = current_setting('test.case3')::uuid), 'The operator queue lists the open dispute');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid())', current_setting('test.case3'), 'resolved', 'x'),
  '22023', 'invalid resolution', 'A dispute accepts only a work decision');
select is(public.operator_resolve_service_case(current_setting('test.case3')::uuid, 'accepted', 'Evidence reviewed',
  '97900000-0000-4000-8000-000000000003') ->> 'job_stage', 'completed', 'The operator resolves the dispute and completes the job');
select is(public.operator_resolve_service_case(current_setting('test.case3')::uuid, 'accepted', 'Evidence reviewed',
  '97900000-0000-4000-8000-000000000003') ->> 'duplicate', 'true', 'A repeated resolution is idempotent');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid())', current_setting('test.case3'), 'revision_requested', 'Other'),
  'PGRST', nestscout_private.conflict_body('case already resolved'), 'A resolved case cannot be resolved differently');
select is((select count(*)::integer from public.operator_open_service_cases() where case_id = current_setting('test.case3')::uuid), 0,
  'A resolved case leaves the operator queue');
reset role;
select is((select status from nestscout_private.job_settlements where job_id = current_setting('test.job3')::uuid), 'awaiting_balance',
  'Completing the job through the resolution opens its settlement');
select is((select count(*)::integer from public.notifications where kind = 'case_resolved' and request_id = '97100000-0000-4000-8000-000000000003'), 2,
  'Both parties are told the dispute was resolved');

set local role authenticated;
select set_config('test.sub4', public.tst_submit(current_setting('test.job4')::uuid)::text, true);
select public.tst_decide(current_setting('test.sub4')::uuid, 'disputed');
reset role;
select set_config('test.case4', (select id::text from public.service_cases where job_id = current_setting('test.job4')::uuid and kind = 'dispute'), true);
set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000005');
select is(public.operator_resolve_service_case(current_setting('test.case4')::uuid, 'revision_requested', 'Rework needed',
  '97900000-0000-4000-8000-000000000004') ->> 'job_stage', 'working', 'The operator can send disputed work back for revision');
reset role;
select is((select count(*)::integer from nestscout_private.job_settlements where job_id = current_setting('test.job4')::uuid), 0,
  'Revision opens no settlement');

set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000001');
select set_config('test.after1', public.open_service_aftercare(current_setting('test.job1')::uuid, gen_random_uuid(), 'Leak returned')::text, true);
select public.tst_as('97000000-0000-4000-8000-000000000005');
select throws_ok(format('select public.operator_resolve_service_case(%L, %L, %L, gen_random_uuid())', current_setting('test.after1'), 'accepted', 'x'),
  '22023', 'invalid resolution', 'An aftercare case accepts only an aftercare outcome');
select is(public.operator_resolve_service_case(current_setting('test.after1')::uuid, 'declined', 'Outside warranty',
  '97900000-0000-4000-8000-000000000001') ->> 'job_stage', 'completed', 'Aftercare resolution never changes the completed job');
reset role;
select is((select status from nestscout_private.job_settlements where job_id = current_setting('test.job1')::uuid), 'closed',
  'Aftercare never rewrites the closed settlement');

set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000001');
select is((select status || '/' || outcome || '/' || (reason is not null)::text from public.my_service_cases() where case_id = current_setting('test.after1')::uuid),
  'resolved/declined/true', 'The Customer sees the aftercare outcome and their own reason');
select public.tst_as('97000000-0000-4000-8000-000000000002');
select is((select count(*)::integer from public.my_service_cases() where case_id = current_setting('test.after1')::uuid), 0,
  'The Worker does not see aftercare cases');
select is((select (reason is null)::text from public.my_service_cases() where case_id = current_setting('test.case3')::uuid), 'true',
  'The Worker sees a dispute outcome without the Customer''s reason');
select public.tst_as('97000000-0000-4000-8000-000000000003');
select is((select count(*)::integer from public.my_service_cases()), 0, 'An unrelated Worker sees no cases');
reset role;

update nestscout_private.booking_v3_settings set enabled = false;
set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000002');
select public.accept_service_invitation('97400000-0000-4000-8000-000000000005', '97300000-0000-4000-8000-000000000005', 1);
select public.tst_decide(public.tst_submit((select j.id from public.service_jobs j where j.request_id = '97100000-0000-4000-8000-000000000005')), 'accepted');
reset role;
select is((select count(*)::integer from nestscout_private.job_settlements where request_id = '97100000-0000-4000-8000-000000000005'), 0,
  'A job without a verified deposit opens no settlement and claims no payment tracking');

select * from finish();
rollback;
