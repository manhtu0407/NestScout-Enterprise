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
select set_config('test.job2', public.tst_done(2, true)::text, true);
select set_config('test.job3', public.tst_done(3, true)::text, true);
select set_config('test.job4', public.tst_done(4, true)::text, true);
select set_config('test.job5', public.tst_done(5, true)::text, true);
select set_config('test.job6', public.tst_done(6, true)::text, true);
reset role;
select set_config('test.s1', (select id::text from nestscout_private.job_settlements where job_id = current_setting('test.job1')::uuid), true);
select set_config('test.s2', (select id::text from nestscout_private.job_settlements where job_id = current_setting('test.job2')::uuid), true);
select set_config('test.s3', (select id::text from nestscout_private.job_settlements where job_id = current_setting('test.job3')::uuid), true);
select set_config('test.s4', (select id::text from nestscout_private.job_settlements where job_id = current_setting('test.job4')::uuid), true);
select set_config('test.s5', (select id::text from nestscout_private.job_settlements where job_id = current_setting('test.job5')::uuid), true);
select set_config('test.s6', (select id::text from nestscout_private.job_settlements where job_id = current_setting('test.job6')::uuid), true);
select set_config('test.i1', (select intent_id::text from nestscout_private.job_settlements where id = current_setting('test.s1')::uuid), true);
select set_config('test.i4', (select intent_id::text from nestscout_private.job_settlements where id = current_setting('test.s4')::uuid), true);
update nestscout_private.operator_finance_policy set enabled = true, require_second_approver = true, approved_by = 'fixture', approved_reference = 'fixture-finance-policy';
update nestscout_private.worker_payout_policy set enabled = true, fee_bps = 1000, hold_hours = 0, approved_by = 'fixture', approved_reference = 'fixture-payout-policy';

select is((select count(*)::integer from pg_trigger where tgname in ('service_cases_lock_settlement', 'service_refunds_lock_settlement') and not tgisinternal), 2,
  'Opening a case or recording a refund serialises with the settlement it affects');
select ok(not has_function_privilege('authenticated', 'nestscout_private.worker_payout_standing(uuid,bigint)', 'execute'),
  'The payout standing check is not callable by signed-in users');

set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000004');
select set_config('test.p1', public.operator_request_worker_payout(current_setting('test.s1')::uuid, '94900000-0000-4000-8000-000000000011', 'Release')::text, true);
select is(current_setting('test.p1')::jsonb ->> 'amount_minor', '270000', 'The first payout is requested on the agreed price');
select set_config('test.r1', public.operator_request_service_refund(current_setting('test.i1')::uuid,
  10000, '94900000-0000-4000-8000-0000000000a1', 'Goodwill after the payout was requested')::text, true);
select public.tst_as('94000000-0000-4000-8000-000000000005');
select is(public.approve_worker_payout((current_setting('test.p1')::jsonb ->> 'id')::uuid) ->> 'status', 'failed',
  'A payout whose terms changed after the request is voided instead of approved');
select is(public.approve_worker_payout((current_setting('test.p1')::jsonb ->> 'id')::uuid) ->> 'void_reason', 'terms_changed',
  'The voided payout states why it was not approved');
reset role;
select is((select status || '/' || coalesce(approved_by::text, 'none') from nestscout_private.worker_payouts where id = (current_setting('test.p1')::jsonb ->> 'id')::uuid), 'failed/none',
  'A voided payout was never approved');
set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000004');
select set_config('test.p1b', public.operator_request_worker_payout(current_setting('test.s1')::uuid, '94900000-0000-4000-8000-000000000012', 'Release again')::text, true);
select is(current_setting('test.p1b')::jsonb ->> 'amount_minor', '261000',
  'A new request reflects the refund that reduced the payout');
select public.tst_as('94000000-0000-4000-8000-000000000005');
select is(public.approve_worker_payout((current_setting('test.p1b')::jsonb ->> 'id')::uuid) ->> 'status', 'approved', 'The refreshed payout can be approved');

select public.tst_as('94000000-0000-4000-8000-000000000004');
select set_config('test.p2', public.operator_request_worker_payout(current_setting('test.s2')::uuid, '94900000-0000-4000-8000-000000000021', 'Release')::text, true);
select public.tst_as('94000000-0000-4000-8000-000000000001');
select set_config('test.c2', public.open_service_aftercare(current_setting('test.job2')::uuid, gen_random_uuid(), 'Leak returned')::text, true);
select public.tst_as('94000000-0000-4000-8000-000000000005');
select throws_ok(format('select public.approve_worker_payout(%L)', current_setting('test.p2')::jsonb ->> 'id'), '22023', 'open case blocks payout',
  'A case opened after the request blocks the approval');
select public.tst_as('94000000-0000-4000-8000-000000000004');
select is(public.operator_resolve_service_case(current_setting('test.c2')::uuid, 'declined', 'Not covered', gen_random_uuid()) ->> 'outcome', 'declined', 'The case is closed');
select public.tst_as('94000000-0000-4000-8000-000000000005');
select is(public.approve_worker_payout((current_setting('test.p2')::jsonb ->> 'id')::uuid) ->> 'status', 'approved', 'The payout is approved once the case is closed');

select public.tst_as('94000000-0000-4000-8000-000000000004');
select set_config('test.p3', public.operator_request_worker_payout(current_setting('test.s3')::uuid, '94900000-0000-4000-8000-000000000031', 'Release')::text, true);
select public.tst_as('94000000-0000-4000-8000-000000000005');
select public.approve_worker_payout((current_setting('test.p3')::jsonb ->> 'id')::uuid);
select public.tst_as('94000000-0000-4000-8000-000000000001');
select set_config('test.c3', public.open_service_aftercare(current_setting('test.job3')::uuid, gen_random_uuid(), 'Leak returned')::text, true);
reset role;
set local role service_role;
select public.tst_service();
select throws_ok(format('select public.begin_worker_payout(%L)', current_setting('test.p3')::jsonb ->> 'id'), '22023', 'open case blocks payout',
  'A case opened after approval stops the provider payout');
reset role;
select is((select status from nestscout_private.worker_payouts where id = (current_setting('test.p3')::jsonb ->> 'id')::uuid), 'approved',
  'The blocked payout stays approved and can resume');
set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000004');
select public.operator_resolve_service_case(current_setting('test.c3')::uuid, 'declined', 'Not covered', gen_random_uuid());
reset role;
set local role service_role;
select public.tst_service();
select is(public.begin_worker_payout((current_setting('test.p3')::jsonb ->> 'id')::uuid) ->> 'status', 'processing', 'The payout starts once the case is closed');
reset role;
update nestscout_private.worker_payout_policy set enabled = false;
set local role service_role;
select public.tst_service();
select is(public.begin_worker_payout((current_setting('test.p3')::jsonb ->> 'id')::uuid) ->> 'status', 'processing',
  'A payout already in flight is not blocked by a later policy change so that it can be reconciled');
reset role;
update nestscout_private.worker_payout_policy set enabled = true;

set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000004');
select set_config('test.p4', public.operator_request_worker_payout(current_setting('test.s4')::uuid, '94900000-0000-4000-8000-000000000041', 'Release')::text, true);
select public.tst_as('94000000-0000-4000-8000-000000000005');
select public.approve_worker_payout((current_setting('test.p4')::jsonb ->> 'id')::uuid);
select public.tst_as('94000000-0000-4000-8000-000000000004');
select public.operator_request_service_refund(current_setting('test.i4')::uuid,
  10000, '94900000-0000-4000-8000-0000000000a4', 'Goodwill after approval');
reset role;
set local role service_role;
select public.tst_service();
select is(public.begin_worker_payout((current_setting('test.p4')::jsonb ->> 'id')::uuid) ->> 'status', 'failed',
  'A refund recorded after approval voids the payout instead of sending the old amount');
reset role;
select is((select void_reason from nestscout_private.worker_payouts where id = (current_setting('test.p4')::jsonb ->> 'id')::uuid), 'terms_changed',
  'The voided payout records the reason');

set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000004');
select set_config('test.p5', public.operator_request_worker_payout(current_setting('test.s5')::uuid, '94900000-0000-4000-8000-000000000051', 'Release')::text, true);
select public.tst_as('94000000-0000-4000-8000-000000000005');
select public.approve_worker_payout((current_setting('test.p5')::jsonb ->> 'id')::uuid);
reset role;
update nestscout_private.worker_payout_policy set enabled = false;
set local role service_role;
select public.tst_service();
select throws_ok(format('select public.begin_worker_payout(%L)', current_setting('test.p5')::jsonb ->> 'id'), '42501', 'payout authority not enabled',
  'An approved payout does not start after payout authority is withdrawn');
reset role;
update nestscout_private.worker_payout_policy set enabled = true;
update nestscout_private.operator_finance_policy set enabled = false;
set local role service_role;
select public.tst_service();
select throws_ok(format('select public.begin_worker_payout(%L)', current_setting('test.p5')::jsonb ->> 'id'), '42501', 'finance authority not enabled',
  'An approved payout does not start after finance authority is withdrawn');
reset role;
update nestscout_private.operator_finance_policy set enabled = true;
set local role service_role;
select public.tst_service();
select is(public.begin_worker_payout((current_setting('test.p5')::jsonb ->> 'id')::uuid) ->> 'status', 'processing', 'The payout starts when authority is in force');
reset role;

set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000005');
select set_config('test.rf1', current_setting('test.r1')::jsonb ->> 'id', true);
select is(public.approve_service_refund(current_setting('test.rf1')::uuid) ->> 'status', 'approved', 'A second operator approves the refund');
reset role;
update nestscout_private.operator_finance_policy set enabled = false;
set local role service_role;
select public.tst_service();
select throws_ok(format('select public.begin_service_refund(%L)', current_setting('test.rf1')), '42501', 'finance authority not enabled',
  'An approved refund does not start after finance authority is withdrawn');
reset role;
update nestscout_private.operator_finance_policy set enabled = true;
set local role service_role;
select public.tst_service();
select is(public.begin_service_refund(current_setting('test.rf1')::uuid) ->> 'status', 'processing', 'The refund starts when authority is in force');
reset role;

set local role authenticated;
select public.tst_as('94000000-0000-4000-8000-000000000004');
select set_config('test.p6', public.operator_request_worker_payout(current_setting('test.s6')::uuid, '94900000-0000-4000-8000-000000000061', 'Release')::text, true);
reset role;
select throws_ok(format('update nestscout_private.worker_payouts set status = %L where id = %L', 'failed', current_setting('test.p6')::jsonb ->> 'id'),
  '22023', 'payout transition not allowed', 'A payout cannot be failed without stating that its terms changed');
select throws_ok(format('update nestscout_private.worker_payouts set void_reason = %L where id = %L', 'terms_changed', current_setting('test.p6')::jsonb ->> 'id'),
  '22023', 'payout transition not allowed', 'A void reason cannot be attached to a live payout');

select * from finish();
rollback;
