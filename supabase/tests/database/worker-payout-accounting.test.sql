begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('94000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated'),
  ('94000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated'),
  ('94000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated'),
  ('94000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated'),
  ('94000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values
  ('94000000-0000-4000-8000-000000000002'), ('94000000-0000-4000-8000-000000000003');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values
  ('94000000-0000-4000-8000-000000000002', 'local_fixture', true),
  ('94000000-0000-4000-8000-000000000003', 'local_fixture', true);
insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs) values
  ('94000000-0000-4000-8000-000000000002', 'Worker One', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true),
  ('94000000-0000-4000-8000-000000000003', 'Worker Two', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true);
insert into nestscout_private.operator_grants (user_id, basis, reference, expires_at) values
  ('94000000-0000-4000-8000-000000000004', 'beta_program', 'payout-fixture', now() + interval '30 days'),
  ('94000000-0000-4000-8000-000000000005', 'beta_program', 'payout-fixture', now() + interval '30 days');

insert into public.service_requests (id, owner_id, submission_key, description, location, service_id)
  select ('94100000-0000-4000-8000-00000000000' || n)::uuid, '94000000-0000-4000-8000-000000000001',
    ('94200000-0000-4000-8000-00000000000' || n)::uuid, 'Payout request ' || n, 'Quận 1', 'electric'
  from generate_series(1, 6) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
  select ('94300000-0000-4000-8000-00000000000' || n)::uuid, ('94100000-0000-4000-8000-00000000000' || n)::uuid, 1, 'Scope ' || n,
    300000, 'VND', now() + interval '1 day', now(), '94000000-0000-4000-8000-000000000001'
  from generate_series(1, 6) n;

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
    values (('94100000-0000-4000-8000-00000000000' || p_n)::uuid, ('94300000-0000-4000-8000-00000000000' || p_n)::uuid,
      ('94000000-0000-4000-8000-00000000000' || p_worker)::uuid, now() + interval '2 hours') returning id into v_id;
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
  perform public.tst_as('94000000-0000-4000-8000-000000000002');
  v_hold := public.create_booking_hold(v_invitation, ('94300000-0000-4000-8000-00000000000' || p_n)::uuid, 1, gen_random_uuid());
  perform public.tst_as('94000000-0000-4000-8000-000000000001');
  v_state := public.prepare_service_deposit(v_hold);
  perform public.consent_to_service_deposit((v_state ->> 'id')::uuid, v_state ->> 'terms_hash', gen_random_uuid());
  select i.reference into v_reference from public.service_deposit_intents i where i.id = (v_state ->> 'id')::uuid;
  perform public.tst_service();
  perform public.record_payment_evidence('sandbox', 'br-' || p_n, repeat('d', 64), 'payment_received', 'deposit', 'fixture-contract',
    'fixture-merchant', v_reference, (v_state ->> 'amount_minor')::bigint, 'VND', now(), true);
  return (select j.id from public.service_jobs j where j.request_id = ('94100000-0000-4000-8000-00000000000' || p_n)::uuid);
end;
$$;
create function public.tst_step(p_job uuid, p_next text) returns void language plpgsql as $$
begin
  perform public.tst_as('94000000-0000-4000-8000-000000000002');
  perform public.advance_service_job(p_job, (select j.version from public.service_jobs j where j.id = p_job), p_next);
end;
$$;
create function public.tst_ver(p_job uuid) returns integer language sql as $$ select j.version from public.service_jobs j where j.id = p_job; $$;
grant execute on function public.tst_as(text), public.tst_service(), public.tst_invite(integer, integer), public.tst_booked(integer),
  public.tst_step(uuid, text), public.tst_ver(uuid) to authenticated, service_role;


create function public.tst_submit(p_job uuid) returns uuid language plpgsql as $$
begin
  perform public.tst_as('94000000-0000-4000-8000-000000000002');
  return public.submit_service_work(p_job, public.tst_ver(p_job), gen_random_uuid(), 'Evidence');
end;
$$;
create function public.tst_decide(p_submission uuid, p_decision text) returns void language plpgsql as $$
begin
  perform public.tst_as('94000000-0000-4000-8000-000000000001');
  perform public.decide_service_submission(p_submission,
    (select j.version from public.service_jobs j join public.service_submissions s on s.job_id = j.id where s.id = p_submission),
    p_decision, case when p_decision = 'accepted' then null else 'Reason' end);
end;
$$;

create function public.tst_done(p_n integer, p_pay boolean) returns uuid language plpgsql security definer as $$
declare
  v_job uuid := public.tst_booked(p_n);
  v_ref uuid;
  v_due bigint;
begin
  perform public.tst_step(v_job, 'en_route');
  perform public.tst_step(v_job, 'arrived');
  perform public.tst_step(v_job, 'working');
  perform public.tst_decide(public.tst_submit(v_job), 'accepted');
  if p_pay then
    select s.reference, s.balance_due_minor into v_ref, v_due from nestscout_private.job_settlements s where s.job_id = v_job;
    perform public.tst_service();
    perform public.record_payment_evidence('sandbox', 'bal-' || p_n, repeat('e', 64), 'payment_received', 'balance', 'fixture-contract',
      'fixture-merchant', v_ref, v_due, 'VND', now(), true);
  end if;
  return v_job;
end;
$$;
grant execute on function public.tst_done(integer, boolean) to authenticated, service_role;

set local role authenticated;
select set_config('test.job1', public.tst_done(1, true)::text, true);
select set_config('test.job2', public.tst_done(2, false)::text, true);
select set_config('test.job4', public.tst_done(4, true)::text, true);
select set_config('test.job5', public.tst_done(5, true)::text, true);
select set_config('test.job6', public.tst_done(6, true)::text, true);
reset role;
select set_config('test.settle1', (select id::text from nestscout_private.job_settlements where job_id = current_setting('test.job1')::uuid), true);
select set_config('test.settle2', (select id::text from nestscout_private.job_settlements where job_id = current_setting('test.job2')::uuid), true);
select set_config('test.settle4', (select id::text from nestscout_private.job_settlements where job_id = current_setting('test.job4')::uuid), true);
select set_config('test.settle5', (select id::text from nestscout_private.job_settlements where job_id = current_setting('test.job5')::uuid), true);
select set_config('test.settle6', (select id::text from nestscout_private.job_settlements where job_id = current_setting('test.job6')::uuid), true);
select is((select status from nestscout_private.job_settlements where id = current_setting('test.settle1')::uuid), 'closed', 'A fully paid settlement is closed');
select is((select status from nestscout_private.job_settlements where id = current_setting('test.settle2')::uuid), 'awaiting_balance', 'An unpaid settlement stays open');
select is((select count(*)::integer from nestscout_private.worker_payouts), 0, 'No payout exists until an operator requests one');

set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000001');
select throws_ok(format('select public.operator_request_worker_payout(%L, gen_random_uuid(), %L)', current_setting('test.settle1'), 'x'), '42501', 'operator required',
  'A Customer cannot request a Worker payout');
select public.tst_as('94000000-0000-4000-8000-000000000002');
select throws_ok(format('select public.operator_request_worker_payout(%L, gen_random_uuid(), %L)', current_setting('test.settle1'), 'x'), '42501', 'operator required',
  'A Worker cannot request their own payout');
select throws_ok('select * from public.operator_payable_settlements()', '42501', 'operator required', 'A Worker cannot read the payable settlements');
select public.tst_as('94000000-0000-4000-8000-000000000001');
select throws_ok('select * from public.operator_payable_settlements()', '42501', 'operator required', 'A Customer cannot read the payable settlements');
select public.tst_as('94000000-0000-4000-8000-000000000002');
select ok(not (select w.payout_enabled from public.worker_settlement_status() w where w.job_id = current_setting('test.job1')::uuid), 'The Worker sees payouts as disabled');
select public.tst_as('94000000-0000-4000-8000-000000000004');
select throws_ok(format('select public.operator_request_worker_payout(%L, gen_random_uuid(), %L)', current_setting('test.settle1'), 'Release'), '42501', 'finance authority not enabled',
  'A payout needs finance authority');
reset role;
update nestscout_private.operator_finance_policy set enabled = true, require_second_approver = true, approved_by = 'fixture', approved_reference = 'fixture-finance-policy';
set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000004');
select throws_ok(format('select public.operator_request_worker_payout(%L, gen_random_uuid(), %L)', current_setting('test.settle1'), 'Release'), '42501', 'payout authority not enabled',
  'A payout needs its own approved policy');
reset role;
update nestscout_private.worker_payout_policy set enabled = true, fee_bps = 1000, hold_hours = 48, approved_by = 'fixture', approved_reference = 'fixture-payout-policy';
set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000004');
select throws_ok(format('select public.operator_request_worker_payout(%L, gen_random_uuid(), %L)', current_setting('test.settle1'), 'Release'), '22023', 'payout hold active',
  'A payout waits for the configured hold');
select is((select p.hold_elapsed from public.operator_payable_settlements() p where p.settlement_id = current_setting('test.settle1')::uuid), false,
  'The payable list shows a settlement inside the hold as not yet payable');
select ok((select p.payout_enabled from public.operator_payable_settlements() p where p.settlement_id = current_setting('test.settle1')::uuid),
  'The payable list reports that both policies are enabled');
reset role;
update nestscout_private.worker_payout_policy set hold_hours = 0;

set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000004');
select is((select p.hold_elapsed from public.operator_payable_settlements() p where p.settlement_id = current_setting('test.settle1')::uuid), true,
  'The payable list shows a settlement past the hold as payable');
select is((select p.agreed_minor || '/' || p.clawback_minor || '/' || p.open_case::text from public.operator_payable_settlements() p where p.settlement_id = current_setting('test.settle1')::uuid),
  '300000/0/false', 'The payable list shows the agreed price, no clawback and no open case');
select is((select count(*)::integer from public.operator_payable_settlements() p where p.settlement_id = current_setting('test.settle2')::uuid), 0,
  'A settlement that the Customer has not paid is not listed');
select throws_ok(format('select public.operator_request_worker_payout(%L, gen_random_uuid(), %L)', current_setting('test.settle2'), 'Release'), '22023', 'settlement not closed',
  'No payout is allowed before the Customer has settled');
select throws_ok(format('select public.operator_request_worker_payout(%L, gen_random_uuid(), %L)', gen_random_uuid(), 'Release'), '22023', 'settlement unavailable',
  'An unknown settlement cannot be paid out');
select throws_ok(format('select public.operator_request_worker_payout(%L, gen_random_uuid(), %L)', current_setting('test.settle1'), ''), '22023', 'invalid payout request',
  'A payout request needs a note');
select set_config('test.pay1', public.operator_request_worker_payout(current_setting('test.settle1')::uuid, '94900000-0000-4000-8000-000000000001', 'Release after acceptance')::text, true);
select is(current_setting('test.pay1')::jsonb ->> 'amount_minor' || '/' || (current_setting('test.pay1')::jsonb ->> 'fee_minor'), '270000/30000',
  'The payout is the agreed price less the approved fee');
select is(public.operator_request_worker_payout(current_setting('test.settle1')::uuid, '94900000-0000-4000-8000-000000000001', 'Release after acceptance') ->> 'duplicate', 'true',
  'A repeated payout request is idempotent');
select is((select count(*)::integer from public.operator_payable_settlements() p where p.settlement_id = current_setting('test.settle1')::uuid), 0,
  'A settlement with a live payout is no longer listed');
select throws_ok(format('select public.operator_request_worker_payout(%L, gen_random_uuid(), %L)', current_setting('test.settle1'), 'Again'), 'PGRST', nestscout_private.conflict_body('payout already requested'),
  'A settlement cannot be paid out twice');
select throws_ok(format('select public.operator_request_worker_payout(%L, %L, %L)', current_setting('test.settle4'), '94900000-0000-4000-8000-000000000001', 'Reuse'), '22023', 'payout key conflict',
  'A payout key cannot be reused for another settlement');
select throws_ok(format('select public.approve_worker_payout(%L)', current_setting('test.pay1')::jsonb ->> 'id'), '42501', 'second approver required',
  'The requesting operator cannot approve the payout');
select public.tst_as('94000000-0000-4000-8000-000000000002');
select throws_ok(format('select public.approve_worker_payout(%L)', current_setting('test.pay1')::jsonb ->> 'id'), '42501', 'operator required',
  'A Worker cannot approve a payout');
select public.tst_as('94000000-0000-4000-8000-000000000005');
select is(public.approve_worker_payout((current_setting('test.pay1')::jsonb ->> 'id')::uuid) ->> 'status', 'approved', 'A second operator approves the payout');
select is((select count(*)::integer from public.operator_pending_worker_payouts()), 1, 'The operator queue lists the approved payout');
select throws_ok('select public.begin_worker_payout(gen_random_uuid())', '42501', 'permission denied for function begin_worker_payout',
  'An operator cannot start a provider payout');
reset role;
select is((select status from nestscout_private.worker_payouts where id = (current_setting('test.pay1')::jsonb ->> 'id')::uuid), 'approved',
  'Approval alone is not payment');

set local role service_role;
select public.tst_service();
select is(public.begin_worker_payout((current_setting('test.pay1')::jsonb ->> 'id')::uuid) ->> 'status', 'processing', 'The payment service starts an approved payout');
select throws_ok(format('select public.record_worker_payout_outcome(%L, %L, %L, %L, %L, %L)', current_setting('test.pay1')::jsonb ->> 'id', 'sandbox', 'po-1', repeat('a', 64), 'succeeded', ''),
  '22023', 'invalid payout evidence', 'A success needs a provider reference');
select is(public.record_worker_payout_outcome((current_setting('test.pay1')::jsonb ->> 'id')::uuid, 'sandbox', 'po-1', repeat('a', 64), 'unknown', null) ->> 'status', 'unknown',
  'An ambiguous provider result is kept as unknown');
reset role;
select is((select count(*)::integer from public.notifications where recipient_id = '94000000-0000-4000-8000-000000000002' and kind = 'payout_update'
  and body not like '%đã xác nhận khoản chuyển%'), 1, 'The Worker is not told money arrived on an unknown result');
set local role service_role;
select public.tst_service();
select is(public.record_worker_payout_outcome((current_setting('test.pay1')::jsonb ->> 'id')::uuid, 'sandbox', 'po-1', repeat('a', 64), 'unknown', null) ->> 'duplicate', 'true',
  'A repeated provider event is a duplicate');
select throws_ok(format('select public.record_worker_payout_outcome(%L, %L, %L, %L, %L, %L)', current_setting('test.pay1')::jsonb ->> 'id', 'sandbox', 'po-1', repeat('b', 64), 'unknown', ''),
  '40001', 'evidence event conflict', 'The same provider event with different content is refused');
select is(public.record_worker_payout_outcome((current_setting('test.pay1')::jsonb ->> 'id')::uuid, 'sandbox', 'po-2', repeat('c', 64), 'succeeded', 'PAYOUT-REF-1') ->> 'status', 'succeeded',
  'Verified provider evidence settles the payout');
select throws_ok(format('select public.record_worker_payout_outcome(%L, %L, %L, %L, %L, %L)', current_setting('test.pay1')::jsonb ->> 'id', 'sandbox', 'po-3', repeat('d', 64), 'failed', ''),
  '40001', 'payout already final', 'A final payout cannot be reversed by later evidence');
reset role;
select is((select count(*)::integer from public.notifications where recipient_id = '94000000-0000-4000-8000-000000000002' and kind = 'payout_update'
  and title like 'Khoản thanh toán công việc đã được xác nhận%'), 1, 'The Worker is told once after provider confirmation');

set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000004');
select throws_ok(format('select public.operator_request_worker_payout(%L, gen_random_uuid(), %L)', current_setting('test.settle1'), 'Again'), 'PGRST', nestscout_private.conflict_body('payout already requested'),
  'A paid settlement cannot be paid again');
select public.tst_as('94000000-0000-4000-8000-000000000002');
select is((select w.payout_status || '/' || w.payout_amount_minor || '/' || w.payout_fee_minor || '/' || w.payout_enabled::text
  from public.worker_settlement_status() w where w.job_id = current_setting('test.job1')::uuid), 'succeeded/270000/30000/true', 'The Worker sees the confirmed payout');
select public.tst_as('94000000-0000-4000-8000-000000000003');
select is((select count(*)::integer from public.worker_settlement_status()), 0, 'Another Worker sees no payout');
select public.tst_as('94000000-0000-4000-8000-000000000004');
select set_config('test.pay4', public.operator_request_worker_payout(current_setting('test.settle4')::uuid, '94900000-0000-4000-8000-000000000004', 'Release after acceptance')::text, true);
select public.tst_as('94000000-0000-4000-8000-000000000005');
select public.approve_worker_payout((current_setting('test.pay4')::jsonb ->> 'id')::uuid);
reset role;
set local role service_role;
select public.tst_service();
select public.begin_worker_payout((current_setting('test.pay4')::jsonb ->> 'id')::uuid);
select is(public.record_worker_payout_outcome((current_setting('test.pay4')::jsonb ->> 'id')::uuid, 'sandbox', 'po-4', repeat('e', 64), 'failed', null) ->> 'status', 'failed',
  'A failed provider payout is recorded as failed');
reset role;
set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000004');
select is((select count(*)::integer from public.operator_payable_settlements() p where p.settlement_id = current_setting('test.settle4')::uuid), 1,
  'A settlement whose payout failed is payable again');
select is(public.operator_request_worker_payout(current_setting('test.settle4')::uuid, '94900000-0000-4000-8000-000000000044', 'Retry after failure') ->> 'status', 'requested',
  'A failed payout can be requested again');
reset role;
select is((select count(*)::integer from nestscout_private.worker_payouts where settlement_id = current_setting('test.settle4')::uuid), 2,
  'The failed attempt is preserved beside the retry');

set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000001');
select set_config('test.after5', public.open_service_aftercare(current_setting('test.job5')::uuid, gen_random_uuid(), 'Leak returned')::text, true);
select set_config('test.after6', public.open_service_aftercare(current_setting('test.job6')::uuid, gen_random_uuid(), 'Leak returned')::text, true);
select public.tst_as('94000000-0000-4000-8000-000000000004');
select throws_ok(format('select public.operator_request_worker_payout(%L, gen_random_uuid(), %L)', current_setting('test.settle5'), 'Release'), '22023', 'open case blocks payout',
  'An open warranty case blocks the payout');
select ok((select p.open_case from public.operator_payable_settlements() p where p.settlement_id = current_setting('test.settle5')::uuid),
  'The payable list flags the open warranty case');
select is(public.operator_resolve_service_case(current_setting('test.after5')::uuid, 'declined', 'Not covered', gen_random_uuid()) ->> 'outcome', 'declined',
  'The operator declines the warranty claim');
select is(public.operator_request_worker_payout(current_setting('test.settle5')::uuid, gen_random_uuid(), 'Release after case') ->> 'amount_minor', '270000',
  'A payout can be requested once the case is closed');
select is(public.operator_resolve_service_case(current_setting('test.after6')::uuid, 'resolved', 'Goodwill', gen_random_uuid(), 20000, 0) ->> 'duplicate', 'false',
  'A warranty case closes with a refund');
select is((select p.clawback_minor from public.operator_payable_settlements() p where p.settlement_id = current_setting('test.settle6')::uuid), 20000::bigint,
  'The payable list shows the refund that will reduce the payout');
select is(public.operator_request_worker_payout(current_setting('test.settle6')::uuid, gen_random_uuid(), 'Release after case') ->> 'amount_minor', '252000',
  'A refund granted after closure reduces the Worker payout');
reset role;
select is((select gross_minor || '/' || fee_minor from nestscout_private.worker_payouts where settlement_id = current_setting('test.settle6')::uuid), '280000/28000',
  'The payout accounting records gross and fee');

select * from finish();
rollback;
