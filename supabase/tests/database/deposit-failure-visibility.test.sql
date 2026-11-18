begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('97000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated'),
  ('97000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated'),
  ('97000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated'),
  ('97000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values ('97000000-0000-4000-8000-000000000002');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values ('97000000-0000-4000-8000-000000000002', 'local_fixture', true);
insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs) values
  ('97000000-0000-4000-8000-000000000002', 'Worker One', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true);
insert into nestscout_private.operator_grants (user_id, basis, reference, expires_at) values
  ('97000000-0000-4000-8000-000000000005', 'beta_program', 'finance-fixture', now() + interval '30 days');

insert into public.service_requests (id, owner_id, submission_key, description, location, service_id)
  select ('97100000-0000-4000-8000-00000000000' || n)::uuid, '97000000-0000-4000-8000-000000000001',
    ('97200000-0000-4000-8000-00000000000' || n)::uuid, 'Request ' || n, 'Quận 1', 'electric'
  from generate_series(1, 3) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
  select ('97300000-0000-4000-8000-00000000000' || n)::uuid, ('97100000-0000-4000-8000-00000000000' || n)::uuid, 1, 'Scope ' || n,
    200000, 'VND', now() + interval '1 day', now(), '97000000-0000-4000-8000-000000000001'
  from generate_series(1, 3) n;
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at)
  select ('97400000-0000-4000-8000-00000000000' || n)::uuid, ('97100000-0000-4000-8000-00000000000' || n)::uuid,
    ('97300000-0000-4000-8000-00000000000' || n)::uuid, '97000000-0000-4000-8000-000000000002', now() + interval '2 hours'
  from generate_series(1, 3) n;

update nestscout_private.booking_v3_settings set enabled = true;
update nestscout_private.auto_dispatch_settings set max_active_jobs_per_worker = 10;
update nestscout_private.operator_finance_policy set enabled = true, require_second_approver = false, approved_by = 'fixture', approved_reference = 'fixture-finance-policy';
update nestscout_private.booking_merchant_policy set enabled = true, deposit_rate_bps = 1000,
  processor_contract_id = 'fixture-contract', verified_merchant_id = 'fixture-merchant', sandbox = true,
  refund_terms_version = 'fixture-refund-v1', refund_terms = 'Fixture refund terms';

create function public.tst_as(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', p_sub), true);
$$;
create function public.tst_service() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;
create function public.tst_open(p_n integer) returns uuid language plpgsql as $$
declare
  v_hold uuid;
  v_state jsonb;
begin
  perform public.tst_as('97000000-0000-4000-8000-000000000002');
  v_hold := public.create_booking_hold(('97400000-0000-4000-8000-00000000000' || p_n)::uuid, ('97300000-0000-4000-8000-00000000000' || p_n)::uuid, 1, gen_random_uuid());
  perform public.tst_as('97000000-0000-4000-8000-000000000001');
  v_state := public.prepare_service_deposit(v_hold);
  perform public.consent_to_service_deposit((v_state ->> 'id')::uuid, v_state ->> 'terms_hash', gen_random_uuid());
  return v_hold;
end;
$$;
create function public.tst_pay(p_event text, p_kind text, p_ref uuid, p_amount bigint, p_merchant text default 'fixture-merchant')
returns jsonb language plpgsql as $$
begin
  perform public.tst_service();
  return public.record_payment_evidence('sandbox', p_event, repeat('a', 64), p_kind, 'deposit', 'fixture-contract', p_merchant,
    p_ref, p_amount, 'VND', now(), true);
end;
$$;
grant execute on function public.tst_as(text), public.tst_service(), public.tst_open(integer), public.tst_pay(text, text, uuid, bigint, text) to authenticated, service_role;

set local role authenticated;
select set_config('test.hold1', public.tst_open(1)::text, true);
select set_config('test.hold2', public.tst_open(2)::text, true);
reset role;
select set_config('test.ref1', (select reference::text from public.service_deposit_intents where hold_id = current_setting('test.hold1')::uuid), true);
select set_config('test.intent1', (select id::text from public.service_deposit_intents where hold_id = current_setting('test.hold1')::uuid), true);
select set_config('test.ref2', (select reference::text from public.service_deposit_intents where hold_id = current_setting('test.hold2')::uuid), true);

set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000001');
select is((select payment_failure_count from public.customer_booking_status() where request_id = '97100000-0000-4000-8000-000000000001'), 0,
  'Before any provider event the deposit shows no failure');
select is((select phase from public.customer_booking_status() where request_id = '97100000-0000-4000-8000-000000000001'), 'awaiting_payment',
  'A pending deposit is awaiting payment, not failed');

set local role service_role;
select is(public.tst_pay('f1', 'payment_failed', current_setting('test.ref1')::uuid, 20000) ->> 'disposition', 'failure_recorded', 'A failed attempt is recorded as failure evidence');
select is(public.tst_pay('f1', 'payment_failed', current_setting('test.ref1')::uuid, 20000) ->> 'duplicate', 'true', 'A repeated failure callback is a duplicate');
select is(public.tst_pay('f2', 'payment_failed', current_setting('test.ref1')::uuid, 20000) ->> 'disposition', 'failure_recorded', 'A second failed attempt is its own evidence');
select is(public.tst_pay('u1', 'payment_received', gen_random_uuid(), 20000) ->> 'disposition', 'unmatched', 'Funds matching no intent stay unmatched');
select is(public.tst_pay('m1', 'payment_received', current_setting('test.ref2')::uuid, 20000, 'other-merchant') ->> 'disposition', 'mismatch', 'Funds to another merchant stay mismatched');
reset role;

set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000001');
select is((select payment_failure_count from public.customer_booking_status() where request_id = '97100000-0000-4000-8000-000000000001'), 2,
  'The customer sees how many failed attempts were recorded for their own deposit');
select ok((select last_payment_failure_at from public.customer_booking_status() where request_id = '97100000-0000-4000-8000-000000000001') is not null,
  'The customer sees when the last failure was recorded');
select is((select phase from public.customer_booking_status() where request_id = '97100000-0000-4000-8000-000000000001'), 'awaiting_payment',
  'A failed attempt does not change the phase into paid or confirmed');
select is((select collected_minor from public.customer_booking_status() where request_id = '97100000-0000-4000-8000-000000000001'), 0::bigint,
  'A failed attempt collects nothing');
select is((select payment_failure_count from public.customer_booking_status() where request_id = '97100000-0000-4000-8000-000000000002'), 0,
  'A mismatched payment is not shown to the customer as a failure of their deposit');
select is((select count(*)::integer from public.customer_booking_status()), 2, 'The customer sees only their own bookings');

select public.tst_as('97000000-0000-4000-8000-000000000002');
select is((select count(*)::integer from public.customer_booking_status()), 0, 'The Worker has no customer payment status');
select throws_ok($$select * from public.operator_finance_exceptions()$$, '42501', 'operator required', 'The Worker cannot read the finance exception queue');
select is((select count(*)::integer from public.worker_booking_status()), 2, 'The Worker still sees only the booking phase');
select throws_ok($$select * from nestscout_private.payment_evidence$$, '42501', null, 'The Worker cannot read payment evidence');

select public.tst_as('97000000-0000-4000-8000-000000000003');
select is((select count(*)::integer from public.customer_booking_status()), 0, 'A stranger sees no booking status');
select throws_ok($$select * from public.operator_finance_exceptions()$$, '42501', 'operator required', 'A stranger cannot read the finance exception queue');

select public.tst_as('97000000-0000-4000-8000-000000000001');
select throws_ok($$select * from public.operator_finance_exceptions()$$, '42501', 'operator required', 'The Customer cannot read the finance exception queue');
select throws_ok($$select * from nestscout_private.payment_evidence$$, '42501', null, 'The Customer cannot read raw payment evidence');

select public.tst_as('97000000-0000-4000-8000-000000000005');
select is((select count(*)::integer from public.operator_finance_exceptions() where kind = 'deposit_payment_failed'), 2,
  'The operator sees each recorded deposit failure');
select is((select count(*)::integer from public.operator_finance_exceptions() where kind = 'unmatched_payment' and status = 'unmatched'), 1,
  'An unmatched payment stays a distinct item');
select is((select count(*)::integer from public.operator_finance_exceptions() where kind = 'unmatched_payment' and status = 'mismatch'), 1,
  'A mismatched payment stays a distinct item');
select is((select count(distinct intent_id)::integer from public.operator_finance_exceptions() where kind = 'deposit_payment_failed'), 1,
  'Each failure names the intent it belongs to');
select is((select count(*)::integer from public.operator_finance_exceptions() where kind = 'deposit_payment_failed' and status <> 'failure_recorded'), 0,
  'Failure items carry the failure disposition and nothing else');
select is((select count(*)::integer from public.operator_finance_exceptions() where kind = 'paid_unconfirmed'), 0, 'A failed attempt is not reported as paid but unconfirmed');
select is((select count(*)::integer from public.customer_booking_status()), 0, 'The operator has no customer bookings of their own');

reset role;
select is((select status from public.service_deposit_intents where id = current_setting('test.intent1')::uuid), 'awaiting_payment', 'A failed attempt leaves the deposit awaiting payment');
select is((select count(*)::integer from public.service_jobs where request_id = '97100000-0000-4000-8000-000000000001'), 0, 'A failed attempt creates no job');

set local role service_role;
select is((public.tst_pay('p1', 'payment_received', current_setting('test.ref1')::uuid, 20000) ->> 'booking_confirmed')::boolean, true,
  'A later verified payment still confirms the booking');
reset role;
set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000005');
select is((select count(*)::integer from public.operator_finance_exceptions() where kind = 'deposit_payment_failed'), 0,
  'Failures of a confirmed deposit leave the exception queue');
select public.tst_as('97000000-0000-4000-8000-000000000001');
select is((select payment_failure_count from public.customer_booking_status() where request_id = '97100000-0000-4000-8000-000000000001'), 2,
  'The history of failures is still visible to the customer');
select is((select phase from public.customer_booking_status() where request_id = '97100000-0000-4000-8000-000000000001'), 'confirmed', 'Only verified payment confirms the booking');
reset role;

select public.tst_service();
select set_config('test.ref2', (select reference::text from public.service_deposit_intents where hold_id = current_setting('test.hold2')::uuid), true);
select is((public.tst_pay('f9', 'payment_failed', current_setting('test.ref2')::uuid, 20000) ->> 'disposition'), 'failure_recorded', 'A failure on a second live hold is recorded');
set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000005');
select is((select count(*)::integer from public.operator_finance_exceptions() where kind = 'deposit_payment_failed'), 1, 'The live hold failure is in the exception queue');
reset role;
select public.tst_service();
update public.service_booking_holds set state = 'expired', resolved_at = clock_timestamp() where id = current_setting('test.hold2')::uuid;
set local role authenticated;
select public.tst_as('97000000-0000-4000-8000-000000000005');
select is((select count(*)::integer from public.operator_finance_exceptions() where kind = 'deposit_payment_failed'), 0, 'A failure on a hold that is no longer live leaves the exception queue');
reset role;

select * from finish();
rollback;
