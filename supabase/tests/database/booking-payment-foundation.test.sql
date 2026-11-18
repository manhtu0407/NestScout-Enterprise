begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('96000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated'),
  ('96000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated'),
  ('96000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated'),
  ('96000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated'),
  ('96000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values
  ('96000000-0000-4000-8000-000000000002'), ('96000000-0000-4000-8000-000000000003');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values
  ('96000000-0000-4000-8000-000000000002', 'local_fixture', true),
  ('96000000-0000-4000-8000-000000000003', 'local_fixture', true);
insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs) values
  ('96000000-0000-4000-8000-000000000002', 'Worker One', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true),
  ('96000000-0000-4000-8000-000000000003', 'Worker Two', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true);
insert into nestscout_private.operator_grants (user_id, basis, reference, expires_at) values
  ('96000000-0000-4000-8000-000000000005', 'beta_program', 'finance-fixture', now() + interval '30 days');
update nestscout_private.operator_finance_policy set enabled = true, require_second_approver = false, approved_by = 'fixture', approved_reference = 'fixture-finance-policy';

insert into public.service_requests (id, owner_id, submission_key, description, location, service_id)
  select ('96100000-0000-4000-8000-00000000000' || n)::uuid, '96000000-0000-4000-8000-000000000001',
    ('96200000-0000-4000-8000-00000000000' || n)::uuid, 'Request ' || n, 'Quận 1', 'electric'
  from generate_series(1, 6) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
  select ('96300000-0000-4000-8000-00000000000' || n)::uuid, ('96100000-0000-4000-8000-00000000000' || n)::uuid, 1, 'Scope ' || n,
    200000, 'VND', now() + interval '1 day', now(), '96000000-0000-4000-8000-000000000001'
  from generate_series(1, 6) n;
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at)
  select ('96400000-0000-4000-8000-00000000000' || n)::uuid, ('96100000-0000-4000-8000-00000000000' || n)::uuid,
    ('96300000-0000-4000-8000-00000000000' || n)::uuid, '96000000-0000-4000-8000-000000000002', now() + interval '2 hours'
  from generate_series(1, 6) n;
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at) values
  ('96400000-0000-4000-8000-0000000000a1', '96100000-0000-4000-8000-000000000001', '96300000-0000-4000-8000-000000000001',
   '96000000-0000-4000-8000-000000000003', now() + interval '2 hours');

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
create function public.tst_hold(p_worker text, p_n integer, p_invitation text default null) returns uuid language plpgsql as $$
begin
  perform public.tst_as(p_worker);
  return public.create_booking_hold(coalesce(p_invitation, '96400000-0000-4000-8000-00000000000' || p_n)::uuid,
    ('96300000-0000-4000-8000-00000000000' || p_n)::uuid, 1, gen_random_uuid());
end;
$$;
create function public.tst_deposit(p_hold uuid, p_consent boolean) returns jsonb language plpgsql as $$
declare
  v_state jsonb;
begin
  perform public.tst_as('96000000-0000-4000-8000-000000000001');
  v_state := public.prepare_service_deposit(p_hold);
  if p_consent then
    v_state := public.consent_to_service_deposit((v_state ->> 'id')::uuid, v_state ->> 'terms_hash', gen_random_uuid());
  end if;
  return v_state;
end;
$$;
create function public.tst_pay(p_event text, p_hash text, p_kind text, p_ref uuid, p_amount bigint, p_merchant text default 'fixture-merchant')
returns jsonb language plpgsql as $$
begin
  perform public.tst_service();
  return public.record_payment_evidence('sandbox', p_event, repeat(p_hash, 64), p_kind, 'deposit', 'fixture-contract', p_merchant,
    p_ref, p_amount, 'VND', now(), true);
end;
$$;
grant execute on function public.tst_as(text), public.tst_service(), public.tst_hold(text, integer, text),
  public.tst_deposit(uuid, boolean), public.tst_pay(text, text, text, uuid, bigint, text) to authenticated, service_role;

select ok(not has_function_privilege('authenticated', 'public.record_payment_evidence(text,text,text,text,text,text,text,uuid,bigint,text,timestamptz,boolean)', 'execute'),
  'Customers and Workers cannot assert payment evidence');
select ok(not has_function_privilege('authenticated', 'public.record_service_refund_outcome(uuid,text,text,text,text,text)', 'execute'),
  'Clients cannot assert a refund outcome');

set local role authenticated;
select set_config('test.hold1', public.tst_hold('96000000-0000-4000-8000-000000000002', 1)::text, true);
select set_config('test.intent1', public.tst_deposit(current_setting('test.hold1')::uuid, false)::text, true);
select is(current_setting('test.intent1')::jsonb ->> 'amount_minor', '20000', 'The deposit is the policy share of the accepted quote');
select is(current_setting('test.intent1')::jsonb ->> 'consented', 'false', 'Preparing a deposit records no consent');
select is((select phase from public.customer_booking_status() where request_id = '96100000-0000-4000-8000-000000000001'),
  'awaiting_consent', 'Customer sees that exact deposit terms still need consent');
select throws_ok(format('select public.consent_to_service_deposit(%L, %L, gen_random_uuid())',
  current_setting('test.intent1')::jsonb ->> 'id', repeat('0', 64)), 'PGRST', nestscout_private.conflict_body('stale terms'), 'Consent to different terms is refused');
select public.tst_as('96000000-0000-4000-8000-000000000004');
select throws_ok(format('select public.consent_to_service_deposit(%L, %L, gen_random_uuid())',
  current_setting('test.intent1')::jsonb ->> 'id', current_setting('test.intent1')::jsonb ->> 'terms_hash'),
  '42501', 'deposit unavailable', 'A foreign account cannot consent to someone else''s deposit');
select public.tst_as('96000000-0000-4000-8000-000000000002');
select throws_ok(format('select public.consent_to_service_deposit(%L, %L, gen_random_uuid())',
  current_setting('test.intent1')::jsonb ->> 'id', current_setting('test.intent1')::jsonb ->> 'terms_hash'),
  '42501', 'deposit unavailable', 'The Worker cannot consent for the Customer');
select public.tst_as('96000000-0000-4000-8000-000000000001');
select set_config('test.consent_key', gen_random_uuid()::text, true);
select is(public.consent_to_service_deposit((current_setting('test.intent1')::jsonb ->> 'id')::uuid,
  current_setting('test.intent1')::jsonb ->> 'terms_hash', current_setting('test.consent_key')::uuid) ->> 'status', 'awaiting_payment',
  'Exact consent moves the intent to awaiting payment');
select is(public.consent_to_service_deposit((current_setting('test.intent1')::jsonb ->> 'id')::uuid,
  current_setting('test.intent1')::jsonb ->> 'terms_hash', current_setting('test.consent_key')::uuid) ->> 'status', 'awaiting_payment',
  'A consent retry with the same key is idempotent');
select throws_ok(format('select public.consent_to_service_deposit(%L, %L, %L)', current_setting('test.intent1')::jsonb ->> 'id',
  repeat('1', 64), current_setting('test.consent_key')), '22023', 'consent key conflict', 'A reused consent key with other terms is rejected');
select is((select phase from public.customer_booking_status() where request_id = '96100000-0000-4000-8000-000000000001'),
  'awaiting_payment', 'Customer now awaits payment with no QR or paid claim');

reset role;
select set_config('test.intent1_id', (current_setting('test.intent1')::jsonb ->> 'id'), true);
select set_config('test.ref1', (select reference::text from public.service_deposit_intents where hold_id = current_setting('test.hold1')::uuid), true);
set local role service_role;
select is(public.tst_pay('e1', 'a', 'payment_received', current_setting('test.ref1')::uuid, 10000) ->> 'disposition', 'applied',
  'A verified partial payment is applied');
select is(public.tst_pay('e1', 'a', 'payment_received', current_setting('test.ref1')::uuid, 10000) ->> 'duplicate', 'true',
  'A repeated callback is recognised as a duplicate');
select throws_ok(format('select public.tst_pay(%L, %L, %L, %L, 10000)', 'e1', 'b', 'payment_received', current_setting('test.ref1')),
  '40001', 'evidence event conflict', 'The same provider event with different content is refused');
select is(public.tst_pay('e2', 'c', 'payment_failed', current_setting('test.ref1')::uuid, 20000) ->> 'disposition', 'failure_recorded',
  'A failed attempt is recorded without changing state');
select is(public.tst_pay('e3', 'd', 'payment_received', current_setting('test.ref1')::uuid, 10000, 'other-merchant') ->> 'disposition', 'mismatch',
  'Funds to a different merchant never count');
select is(public.tst_pay('e4', 'e', 'payment_received', gen_random_uuid(), 10000) ->> 'disposition', 'unmatched',
  'Funds that match no intent are held for reconciliation');
reset role;
select is((select count(*)::integer from public.service_jobs where request_id = '96100000-0000-4000-8000-000000000001'), 0,
  'A partial deposit never confirms the booking');
set local role service_role;
select is((public.tst_pay('e5', 'f', 'payment_received', current_setting('test.ref1')::uuid, 10000) ->> 'booking_confirmed')::boolean, true,
  'Full verified funds confirm the booking in the same transaction');
select is(public.tst_pay('e5', 'f', 'payment_received', current_setting('test.ref1')::uuid, 10000) ->> 'duplicate', 'true',
  'A repeated confirmation callback does nothing');
reset role;
select is((select count(*)::integer from public.service_jobs where request_id = '96100000-0000-4000-8000-000000000001'), 1,
  'Exactly one job exists after verified payment');
select is((select state from public.service_booking_holds where id = current_setting('test.hold1')::uuid), 'confirmed', 'The hold becomes confirmed');
select is((select state from public.service_invitations where id = '96400000-0000-4000-8000-000000000001'), 'accepted', 'The invitation is accepted');
select is((select status from public.service_deposit_intents where id = current_setting('test.intent1_id')::uuid), 'paid', 'The intent is paid');
select is(nestscout_private.intent_collected_minor(current_setting('test.intent1_id')::uuid), 20000::bigint,
  'Failed, mismatched, unmatched and duplicate events do not add funds');
select is((select state from public.service_invitations where id = '96400000-0000-4000-8000-0000000000a1'), 'cancelled',
  'Other open invitations for the booked request are closed');

set local role service_role;
select is(public.tst_pay('e6', '1', 'payment_received', current_setting('test.ref1')::uuid, 5000) ->> 'disposition', 'excess',
  'A second payment after confirmation is excess, not a second booking');
reset role;
select is((select count(*)::integer from public.service_jobs where request_id = '96100000-0000-4000-8000-000000000001'), 1,
  'Excess funds never create a second job');
select is((select amount_minor from nestscout_private.service_refunds where intent_id = current_setting('test.intent1_id')::uuid), 5000::bigint,
  'The excess payment becomes a refund request for its exact amount');

set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000001');
select is((select phase from public.customer_booking_status() where request_id = '96100000-0000-4000-8000-000000000001'), 'confirmed',
  'Customer sees a confirmed booking');
select is((select refund_succeeded_minor from public.customer_booking_status() where request_id = '96100000-0000-4000-8000-000000000001'),
  0::bigint, 'A requested refund is never presented as refunded');
select public.tst_as('96000000-0000-4000-8000-000000000002');
select is((select phase from public.worker_booking_status() where request_id = '96100000-0000-4000-8000-000000000001'), 'confirmed',
  'Worker sees the confirmed booking');
select public.tst_as('96000000-0000-4000-8000-000000000003');
select is((select count(*)::integer from public.worker_booking_status() where request_id = '96100000-0000-4000-8000-000000000001'), 0,
  'Another Worker cannot see this booking');
select public.tst_as('96000000-0000-4000-8000-000000000004');
select is((select count(*)::integer from public.customer_booking_status()), 0, 'A foreign Customer sees no booking');
select throws_ok($$select * from public.operator_finance_exceptions()$$, '42501', 'operator required', 'Finance exceptions are operator-only');

select public.tst_as('96000000-0000-4000-8000-000000000005');
select ok((select count(*) from public.operator_finance_exceptions()) >= 3, 'The operator sees unmatched, mismatched and pending refund items');
select throws_ok(format('select public.operator_request_service_refund(%L, 20001, gen_random_uuid(), %L)',
  current_setting('test.intent1_id'), 'goodwill'), '22023', 'refund exceeds collected funds',
  'Refund requests cannot exceed funds verified as collected');
select is(public.operator_request_service_refund(current_setting('test.intent1_id')::uuid, 15000,
  '96900000-0000-4000-8000-000000000001', 'goodwill') ->> 'status', 'requested', 'A bounded operator refund is requested');
select is(public.operator_request_service_refund(current_setting('test.intent1_id')::uuid, 15000,
  '96900000-0000-4000-8000-000000000001', 'goodwill') ->> 'status', 'requested', 'A retried operator refund is idempotent');
select throws_ok(format('select public.operator_request_service_refund(%L, 5001, gen_random_uuid(), %L)',
  current_setting('test.intent1_id'), 'again'), '22023', 'refund exceeds collected funds',
  'A further refund cannot exceed the remaining verified funds');

reset role;
select set_config('test.refund1', (select id::text from nestscout_private.service_refunds
  where intent_id = current_setting('test.intent1_id')::uuid and reason = 'excess_payment'), true);
set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000001');
select throws_ok(format('select public.approve_service_refund(%L)', current_setting('test.refund1')),
  '42501', 'operator required', 'A Customer cannot approve their own refund');

select set_config('test.hold2', public.tst_hold('96000000-0000-4000-8000-000000000002', 2)::text, true);
select set_config('test.intent2', public.tst_deposit(current_setting('test.hold2')::uuid, true)::text, true);
reset role;
select set_config('test.ref2', (select reference::text from public.service_deposit_intents where hold_id = current_setting('test.hold2')::uuid), true);
update public.service_booking_holds set expires_at = clock_timestamp() - interval '1 second' where id = current_setting('test.hold2')::uuid;
select is(nestscout_private.sweep_expired_booking_holds(), 1, 'The sweeper expires the unpaid hold');
select is((select status from public.service_deposit_intents where hold_id = current_setting('test.hold2')::uuid), 'expired', 'The unpaid intent expires with the hold');
set local role service_role;
select is(public.tst_pay('l1', '2', 'payment_received', current_setting('test.ref2')::uuid, 20000) ->> 'disposition', 'late',
  'Funds that arrive after expiry are late');
select is(public.tst_pay('l1', '2', 'payment_received', current_setting('test.ref2')::uuid, 20000) ->> 'duplicate', 'true', 'A repeated late callback is idempotent');
reset role;
select is((select status from public.service_deposit_intents where hold_id = current_setting('test.hold2')::uuid), 'late_received', 'The intent records that late funds arrived');
select is((select count(*)::integer from public.service_jobs where request_id = '96100000-0000-4000-8000-000000000002'), 0, 'Late funds never assign a Worker');
select is((select state from public.service_booking_holds where id = current_setting('test.hold2')::uuid), 'expired', 'Late funds never revive an expired hold');
select is((select count(*)::integer from nestscout_private.service_refunds where reason = 'late_payment'
  and intent_id = (select id from public.service_deposit_intents where hold_id = current_setting('test.hold2')::uuid)), 1,
  'Exactly one refund request exists for late funds');

select set_config('test.refund2', (select r.id::text from nestscout_private.service_refunds r where r.reason = 'late_payment'
  and r.intent_id = (select id from public.service_deposit_intents where hold_id = current_setting('test.hold2')::uuid)), true);
set local role service_role;
select public.tst_service();
select throws_ok(format('select public.begin_service_refund(%L)', current_setting('test.refund2')), '22023', 'refund unavailable',
  'A refund cannot be sent to the provider before human approval');
reset role;
set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000005');
select is(public.approve_service_refund(current_setting('test.refund2')::uuid) ->> 'status', 'approved', 'The operator approves the refund');
select is(public.approve_service_refund(current_setting('test.refund2')::uuid) ->> 'status', 'approved', 'A repeated approval is idempotent');
reset role;
set local role service_role;
select public.tst_service();
select is(public.begin_service_refund(current_setting('test.refund2')::uuid) ->> 'status', 'processing', 'The trusted server claims the refund for processing');
select throws_ok(format('select public.record_service_refund_outcome(%L, %L, %L, %L, %L, null)', current_setting('test.refund2'), 'sandbox', 'r0', repeat('3', 64), 'succeeded'),
  '22023', 'invalid refund evidence', 'Success requires a provider refund reference');
select is(public.record_service_refund_outcome(current_setting('test.refund2')::uuid, 'sandbox', 'r1', repeat('3', 64), 'unknown', null) ->> 'status', 'unknown',
  'An ambiguous outcome stays unknown and is not reported as refunded');
select is(public.record_service_refund_outcome(current_setting('test.refund2')::uuid, 'sandbox', 'r2', repeat('4', 64), 'succeeded', 'sandbox-ref-1') ->> 'status', 'succeeded',
  'Provider evidence resolves the unknown refund');
select is(public.record_service_refund_outcome(current_setting('test.refund2')::uuid, 'sandbox', 'r2', repeat('4', 64), 'succeeded', 'sandbox-ref-1') ->> 'duplicate', 'true',
  'A repeated refund callback is a duplicate');
select is(public.record_service_refund_outcome(current_setting('test.refund2')::uuid, 'sandbox', 'r3', repeat('5', 64), 'succeeded', 'sandbox-ref-1') ->> 'duplicate', 'true',
  'A second success event for a final refund does not refund twice');
select throws_ok(format('select public.record_service_refund_outcome(%L, %L, %L, %L, %L, null)', current_setting('test.refund2'), 'sandbox', 'r4', repeat('6', 64), 'failed'),
  '40001', 'refund already final', 'A contradictory result for a final refund is refused');
reset role;
select is((select status from nestscout_private.service_refunds where id = current_setting('test.refund2')::uuid), 'succeeded', 'The refund is finally recorded as succeeded');

set local role authenticated;
select set_config('test.hold3', public.tst_hold('96000000-0000-4000-8000-000000000002', 3)::text, true);
select set_config('test.intent3', public.tst_deposit(current_setting('test.hold3')::uuid, true)::text, true);
reset role;
select set_config('test.ref3', (select reference::text from public.service_deposit_intents where hold_id = current_setting('test.hold3')::uuid), true);
set local role service_role;
select public.tst_pay('p1', '7', 'payment_received', current_setting('test.ref3')::uuid, 5000);
reset role;
update public.service_booking_holds set expires_at = clock_timestamp() - interval '1 second' where id = current_setting('test.hold3')::uuid;
select is(nestscout_private.sweep_expired_booking_holds(), 1, 'The sweeper expires a partially paid hold');
select is((select amount_minor from nestscout_private.service_refunds where intent_id = (select id from public.service_deposit_intents
  where hold_id = current_setting('test.hold3')::uuid)), 5000::bigint, 'Partial funds on an ended hold are queued for refund');
select is(nestscout_private.sweep_expired_booking_holds(), 0, 'A repeated sweep does not queue a second refund');

set local role authenticated;
select set_config('test.hold4', public.tst_hold('96000000-0000-4000-8000-000000000002', 4)::text, true);
select set_config('test.intent4', public.tst_deposit(current_setting('test.hold4')::uuid, false)::text, true);
reset role;
select set_config('test.ref4', (select reference::text from public.service_deposit_intents where hold_id = current_setting('test.hold4')::uuid), true);
set local role service_role;
select is(public.tst_pay('u1', '8', 'payment_received', current_setting('test.ref4')::uuid, 20000) ->> 'disposition', 'unconsented',
  'A payment before consent never confirms a booking');
reset role;
select is((select count(*)::integer from public.service_jobs where request_id = '96100000-0000-4000-8000-000000000004'), 0, 'No job follows an unconsented payment');
select is((select count(*)::integer from nestscout_private.service_refunds where reason = 'unconsented_payment'), 1, 'An unconsented payment queues a refund');
set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000001');
select public.consent_to_service_deposit((current_setting('test.intent4')::jsonb ->> 'id')::uuid, current_setting('test.intent4')::jsonb ->> 'terms_hash', gen_random_uuid());
reset role;
set local role service_role;
select public.tst_service();
select public.reconcile_deposit_intent((current_setting('test.intent4')::jsonb ->> 'id')::uuid);
reset role;
select is((select confirmed_at is null from public.service_deposit_intents where id = (current_setting('test.intent4')::jsonb ->> 'id')::uuid), true,
  'Money already queued for refund never confirms a booking after the customer consents');
select is((select status from public.service_deposit_intents where id = (current_setting('test.intent4')::jsonb ->> 'id')::uuid), 'awaiting_payment',
  'Reconciliation leaves the deposit awaiting a payment that can be applied');
select is((select count(*)::integer from public.service_jobs where request_id = '96100000-0000-4000-8000-000000000004'), 0, 'No job follows money that is queued for refund');
set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000001');
select public.cancel_service_request('96100000-0000-4000-8000-000000000004');
reset role;
select is((select state from public.service_booking_holds where id = current_setting('test.hold4')::uuid), 'released', 'Cancelling the request releases the hold');
select is((select count(*)::integer from nestscout_private.service_refunds where intent_id = (select id from public.service_deposit_intents
  where hold_id = current_setting('test.hold4')::uuid)), 1, 'Cancellation does not duplicate a refund for already queued funds');

set local role authenticated;
select set_config('test.hold5', public.tst_hold('96000000-0000-4000-8000-000000000002', 5)::text, true);
select set_config('test.intent5', public.tst_deposit(current_setting('test.hold5')::uuid, true)::text, true);
reset role;
select set_config('test.ref5', (select reference::text from public.service_deposit_intents where hold_id = current_setting('test.hold5')::uuid), true);
update public.service_invitations set state = 'cancelled' where id = '96400000-0000-4000-8000-000000000005';
set local role service_role;
select is((public.tst_pay('c1', '9', 'payment_received', current_setting('test.ref5')::uuid, 20000) ->> 'booking_confirmed')::boolean, false,
  'A booking that cannot be confirmed is reported unconfirmed');
reset role;
select is((select status from public.service_deposit_intents where hold_id = current_setting('test.hold5')::uuid), 'paid', 'Verified funds are still recorded as paid');
select ok((select confirmation_error from public.service_deposit_intents where hold_id = current_setting('test.hold5')::uuid) like '40001%',
  'The confirmation failure is retained for reconciliation');
select is((select count(*)::integer from public.service_jobs where request_id = '96100000-0000-4000-8000-000000000005'), 0, 'No job is assigned when confirmation fails');
set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000005');
select ok(exists (select 1 from public.operator_finance_exceptions() where kind = 'paid_unconfirmed'), 'Paid but unconfirmed bookings reach the operator queue');
reset role;
set local role service_role;
select public.tst_service();
select is(public.reconcile_deposit_intent((select id from public.service_deposit_intents where hold_id = current_setting('test.hold5')::uuid)) ->> 'booking_confirmed', 'false',
  'Reconciliation does not fabricate a confirmation');
reset role;
update public.service_booking_holds set expires_at = clock_timestamp() - interval '1 second' where id = current_setting('test.hold5')::uuid;
set local role service_role;
select public.tst_service();
select ok(public.reconcile_deposit_intent((select id from public.service_deposit_intents where hold_id = current_setting('test.hold5')::uuid)) -> 'actions' ? 'expired_hold',
  'Reconciliation expires an overdue hold');
reset role;
select is((select amount_minor from nestscout_private.service_refunds where intent_id = (select id from public.service_deposit_intents
  where hold_id = current_setting('test.hold5')::uuid)), 20000::bigint, 'Collected funds that could not book are queued for full refund');

set local role authenticated;
select set_config('test.hold6', public.tst_hold('96000000-0000-4000-8000-000000000002', 6)::text, true);
select set_config('test.intent6', public.tst_deposit(current_setting('test.hold6')::uuid, true)::text, true);
reset role;
select set_config('test.ref6', (select reference::text from public.service_deposit_intents where hold_id = current_setting('test.hold6')::uuid), true);
update public.service_booking_holds set expires_at = clock_timestamp() - interval '1 second' where id = current_setting('test.hold6')::uuid;
set local role service_role;
select is(public.tst_pay('lapse1', 'b', 'payment_received', current_setting('test.ref6')::uuid, 20000) ->> 'disposition', 'late',
  'Funds arriving after the hold lapsed but before any sweep are late');
reset role;
select is((select state from public.service_booking_holds where id = current_setting('test.hold6')::uuid), 'expired', 'A late payment settles a lapsed hold as expired');
select is((select status from public.service_deposit_intents where hold_id = current_setting('test.hold6')::uuid), 'late_received',
  'The intent records late funds even when no sweep ran first');
select is(nestscout_private.sweep_expired_booking_holds(), 0, 'A later sweep finds nothing left to expire');
select is((select count(*)::integer from nestscout_private.service_refunds where intent_id = (select id from public.service_deposit_intents
  where hold_id = current_setting('test.hold6')::uuid)), 1, 'Exactly one refund exists for the lapsed-hold payment');

delete from public.service_job_events where job_id in (select id from public.service_jobs where request_id = '96100000-0000-4000-8000-000000000001');
delete from public.service_jobs where request_id = '96100000-0000-4000-8000-000000000001';
select is((select state from public.service_booking_holds where id = current_setting('test.hold1')::uuid), 'released', 'Deleting a confirmed job unwinds its hold');
select is((select status from public.service_deposit_intents where id = current_setting('test.intent1_id')::uuid), 'unwound', 'The intent records the unwound booking');
select is(nestscout_private.intent_committed_refund_minor(current_setting('test.intent1_id')::uuid), 25000::bigint,
  'Unwinding queues exactly the remaining collected funds');
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at) values
  ('96400000-0000-4000-8000-0000000000a2', '96100000-0000-4000-8000-000000000001', '96300000-0000-4000-8000-000000000001',
   '96000000-0000-4000-8000-000000000003', now() + interval '2 hours');
set local role authenticated;
select set_config('test.hold1b', public.tst_hold('96000000-0000-4000-8000-000000000003', 1, '96400000-0000-4000-8000-0000000000a2')::text, true);
reset role;
select is((select state from public.service_booking_holds where id = current_setting('test.hold1b')::uuid), 'held',
  'A released booking can be held by another Worker without a new request');

update nestscout_private.auto_dispatch_settings set max_active_jobs_per_worker = 1;
select is(nestscout_private.worker_unavailable_reason('96000000-0000-4000-8000-000000000003', '96100000-0000-4000-8000-000000000006'), 'capacity',
  'A live hold counts against Worker capacity for dispatch');
select is(nestscout_private.worker_unavailable_reason('96000000-0000-4000-8000-000000000003', '96100000-0000-4000-8000-000000000001'), null,
  'The Worker''s own held request is not counted twice');

select * from finish();
rollback;
