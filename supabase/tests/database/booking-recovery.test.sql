begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('98000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated'),
  ('98000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated'),
  ('98000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated'),
  ('98000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values
  ('98000000-0000-4000-8000-000000000002'), ('98000000-0000-4000-8000-000000000003');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values
  ('98000000-0000-4000-8000-000000000002', 'local_fixture', true),
  ('98000000-0000-4000-8000-000000000003', 'local_fixture', true);
insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs) values
  ('98000000-0000-4000-8000-000000000002', 'Worker One', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true),
  ('98000000-0000-4000-8000-000000000003', 'Worker Two', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true);
insert into nestscout_private.operator_grants (user_id, basis, reference, expires_at) values
  ('98000000-0000-4000-8000-000000000004', 'beta_program', 'recovery-fixture', now() + interval '30 days');

insert into public.service_requests (id, owner_id, submission_key, description, location, service_id)
  select ('98100000-0000-4000-8000-00000000000' || n)::uuid, '98000000-0000-4000-8000-000000000001',
    ('98200000-0000-4000-8000-00000000000' || n)::uuid, 'Recovery request ' || n, 'Quận 1', 'electric'
  from generate_series(1, 4) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
  select ('98300000-0000-4000-8000-00000000000' || n)::uuid, ('98100000-0000-4000-8000-00000000000' || n)::uuid, 1, 'Scope ' || n,
    300000, 'VND', now() + interval '1 day', now(), '98000000-0000-4000-8000-000000000001'
  from generate_series(1, 4) n;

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
    values (('98100000-0000-4000-8000-00000000000' || p_n)::uuid, ('98300000-0000-4000-8000-00000000000' || p_n)::uuid,
      ('98000000-0000-4000-8000-00000000000' || p_worker)::uuid, now() + interval '2 hours') returning id into v_id;
  return v_id;
end;
$$;
create function public.tst_hold(p_n integer, p_worker integer, p_invitation uuid, p_key uuid) returns uuid language plpgsql as $$
begin
  perform public.tst_as('98000000-0000-4000-8000-00000000000' || p_worker);
  return public.create_booking_hold(p_invitation, ('98300000-0000-4000-8000-00000000000' || p_n)::uuid, 1, p_key);
end;
$$;
create function public.tst_pay(p_hold uuid, p_event text) returns jsonb language plpgsql security definer as $$
declare
  v_state jsonb;
  v_reference uuid;
  v_result jsonb;
begin
  perform public.tst_as('98000000-0000-4000-8000-000000000001');
  v_state := public.prepare_service_deposit(p_hold);
  perform public.consent_to_service_deposit((v_state ->> 'id')::uuid, v_state ->> 'terms_hash', gen_random_uuid());
  select i.reference into v_reference from public.service_deposit_intents i where i.id = (v_state ->> 'id')::uuid;
  perform public.tst_service();
  v_result := public.record_payment_evidence('sandbox', p_event, repeat('a', 64), 'payment_received', 'deposit', 'fixture-contract',
    'fixture-merchant', v_reference, (v_state ->> 'amount_minor')::bigint, 'VND', now(), true);
  return v_result || jsonb_build_object('intent_id', v_state ->> 'id', 'reference', v_reference);
end;
$$;
grant execute on function public.tst_as(text), public.tst_service(), public.tst_invite(integer, integer),
  public.tst_hold(integer, integer, uuid, uuid), public.tst_pay(uuid, text) to authenticated, service_role;

select set_config('test.inv1', public.tst_invite(1, 2)::text, true);
select set_config('test.key1', gen_random_uuid()::text, true);
set local role authenticated;
select set_config('test.hold1', public.tst_hold(1, 2, current_setting('test.inv1')::uuid, current_setting('test.key1')::uuid)::text, true);
reset role;
update public.service_booking_holds set expires_at = clock_timestamp() - interval '1 minute' where id = current_setting('test.hold1')::uuid;
select is(nestscout_private.sweep_expired_booking_holds(10), 1, 'The sweeper expires the lapsed hold');
select is((select state from public.service_booking_holds where id = current_setting('test.hold1')::uuid), 'expired', 'The lapsed hold is expired');
select is((select state from public.service_invitations where id = current_setting('test.inv1')::uuid), 'open',
  'The Worker invitation is still open after the hold lapsed');

set local role authenticated;
select public.tst_as('98000000-0000-4000-8000-000000000002');
select throws_ok(format('select public.create_booking_hold(%L, %L, 1, %L)', current_setting('test.inv1'), '98300000-0000-4000-8000-000000000001', current_setting('test.key1')),
  '22023', 'hold key conflict', 'An expired hold key cannot be replayed into a new hold');
select is(public.accept_or_hold_outcome(current_setting('test.inv1')::uuid, current_setting('test.key1')::uuid) ->> 'hold_state', 'expired',
  'Reconciling the lost response by its original key reports the lapsed hold');
reset role;
select is((select state from public.service_booking_holds where id = current_setting('test.hold1')::uuid), 'expired', 'Reconciliation does not revive the lapsed hold');
set local role authenticated;
select set_config('test.hold1b', public.tst_hold(1, 2, current_setting('test.inv1')::uuid, gen_random_uuid())::text, true);
reset role;
select isnt(current_setting('test.hold1b'), current_setting('test.hold1'), 'A fresh key on the open invitation creates a new hold without re-entering the request');
select is((select count(*)::integer from public.service_booking_holds where request_id = '98100000-0000-4000-8000-000000000001'), 2,
  'Both holds remain as history');
set local role authenticated;
select is(public.tst_pay(current_setting('test.hold1b')::uuid, 'rec-1') ->> 'disposition', 'applied', 'Verified funds apply to the recovered hold');
reset role;
select is((select count(*)::integer from public.service_jobs where request_id = '98100000-0000-4000-8000-000000000001'), 1, 'Recovery creates exactly one job');
select is((select count(*)::integer from nestscout_private.service_refunds r join public.service_deposit_intents i on i.id = r.intent_id
  where i.request_id = '98100000-0000-4000-8000-000000000001'), 0, 'A recovered booking queues no refund');

select set_config('test.inv2', public.tst_invite(2, 2)::text, true);
set local role authenticated;
select set_config('test.hold2', public.tst_hold(2, 2, current_setting('test.inv2')::uuid, gen_random_uuid())::text, true);
select public.tst_as('98000000-0000-4000-8000-000000000001');
select set_config('test.state2', public.prepare_service_deposit(current_setting('test.hold2')::uuid)::text, true);
select public.consent_to_service_deposit((current_setting('test.state2')::jsonb ->> 'id')::uuid, current_setting('test.state2')::jsonb ->> 'terms_hash', gen_random_uuid());
reset role;
update public.service_booking_holds set expires_at = clock_timestamp() - interval '1 minute' where id = current_setting('test.hold2')::uuid;
select set_config('test.ref2', (select reference::text from public.service_deposit_intents where id = (current_setting('test.state2')::jsonb ->> 'id')::uuid), true);
set local role service_role;
select public.tst_service();
select is(public.record_payment_evidence('sandbox', 'rec-late', repeat('b', 64), 'payment_received', 'deposit', 'fixture-contract', 'fixture-merchant',
  current_setting('test.ref2')::uuid, 30000, 'VND', now(), true) ->> 'disposition', 'late', 'Funds that arrive after the hold lapsed are late');
reset role;
select is((select count(*)::integer from public.service_jobs where request_id = '98100000-0000-4000-8000-000000000002'), 0, 'Late funds never assign a Worker');
select is((select amount_minor from nestscout_private.service_refunds where intent_id = (current_setting('test.state2')::jsonb ->> 'id')::uuid), 30000::bigint,
  'Late funds enter the refund path for the exact amount');

select set_config('test.inv2b', public.tst_invite(2, 3)::text, true);
set local role authenticated;
select set_config('test.hold2b', public.tst_hold(2, 3, current_setting('test.inv2b')::uuid, gen_random_uuid())::text, true);
select is(public.tst_pay(current_setting('test.hold2b')::uuid, 'rec-2') ->> 'disposition', 'applied', 'A different Worker is booked from fresh verified funds');
reset role;
select is((select worker_id::text from public.service_jobs where request_id = '98100000-0000-4000-8000-000000000002'), '98000000-0000-4000-8000-000000000003',
  'The job belongs to the recovered Worker');
select is((select count(*)::integer from nestscout_private.payment_evidence e join public.service_deposit_intents i on i.id = e.intent_id
  where i.request_id = '98100000-0000-4000-8000-000000000002'), 2, 'Both evidence records are retained');
select is((select count(*)::integer from nestscout_private.service_refunds where intent_id = (current_setting('test.state2')::jsonb ->> 'id')::uuid and status = 'requested'), 1,
  'Recovery leaves the earlier refund request intact');

select set_config('test.inv3', public.tst_invite(3, 2)::text, true);
select set_config('test.inv3b', public.tst_invite(3, 3)::text, true);
set local role authenticated;
select set_config('test.hold3', public.tst_hold(3, 2, current_setting('test.inv3')::uuid, gen_random_uuid())::text, true);
select public.tst_pay(current_setting('test.hold3')::uuid, 'rec-3');
reset role;
select set_config('test.job3', (select id::text from public.service_jobs where request_id = '98100000-0000-4000-8000-000000000003'), true);
select set_config('test.ref3', (select order_reference from public.service_jobs where id = current_setting('test.job3')::uuid), true);
select matches(current_setting('test.ref3'), '^NS(-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$', 'Payment-confirmed booking receives an order reference');
select throws_ok(format('update public.service_jobs set order_reference = null where id = %L', current_setting('test.job3')),
  '23514', 'order reference cannot change', 'A confirmed order reference cannot be cleared');
select throws_ok(format('update public.service_jobs set request_id = %L where id = %L', '98100000-0000-4000-8000-000000000002', current_setting('test.job3')),
  '23514', 'job request cannot change', 'A confirmed job cannot move to another request');
set local role authenticated;
select public.tst_as('98000000-0000-4000-8000-000000000002');
select is(public.release_service_job(current_setting('test.job3')::uuid, (select version from public.service_jobs where id = current_setting('test.job3')::uuid),
  gen_random_uuid(), 'unavailable', null) ->> 'outcome', 'released', 'The Worker withdraws from a confirmed booking');
reset role;
select is((select count(*)::integer from public.service_jobs where request_id = '98100000-0000-4000-8000-000000000003'), 0, 'Withdrawal removes the job');
select is((select r.amount_minor from nestscout_private.service_refunds r join public.service_deposit_intents i on i.id = r.intent_id
  where i.request_id = '98100000-0000-4000-8000-000000000003' and r.reason = 'booking_released'), 30000::bigint,
  'Withdrawal queues the verified deposit for refund');
select is((select i.state || '/' || coalesce(i.closed_reason, '') from public.service_invitations i where i.id = current_setting('test.inv3b')::uuid), 'cancelled/superseded',
  'The displaced candidate is marked superseded, not rejected');
select is((select count(*)::integer from public.service_invitations i where i.request_id = '98100000-0000-4000-8000-000000000003'
  and i.worker_id = '98000000-0000-4000-8000-000000000003' and i.state = 'open'), 1,
  'Withdrawal re-invites the displaced candidate without re-entering the request');
select set_config('test.inv3c', (select i.id::text from public.service_invitations i where i.request_id = '98100000-0000-4000-8000-000000000003'
  and i.worker_id = '98000000-0000-4000-8000-000000000003' and i.state = 'open'), true);
set local role authenticated;
select set_config('test.hold3b', public.tst_hold(3, 3, current_setting('test.inv3c')::uuid, gen_random_uuid())::text, true);
select is(public.tst_pay(current_setting('test.hold3b')::uuid, 'rec-3b') ->> 'disposition', 'applied', 'The replacement Worker is booked from a new verified deposit');
reset role;
select is((select count(*)::integer from public.service_jobs where request_id = '98100000-0000-4000-8000-000000000003'), 1, 'Exactly one job exists after replacement');
select is((select order_reference from public.service_jobs where request_id = '98100000-0000-4000-8000-000000000003'), current_setting('test.ref3'),
  'The replacement Worker job keeps the original order reference');
select ok((select order_reference ~ '^NS(-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$' and order_reference <> current_setting('test.ref3')
  from public.service_jobs where request_id = '98100000-0000-4000-8000-000000000002'),
  'An independently confirmed booking has its own distinct order reference');
select is((select count(*)::integer from public.service_booking_holds where request_id = '98100000-0000-4000-8000-000000000003' and state = 'confirmed'), 1,
  'Exactly one confirmed hold exists after replacement');

select * from finish();
rollback;
