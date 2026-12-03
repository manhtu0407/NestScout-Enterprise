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
  ('96000000-0000-4000-8000-000000000005', 'beta_program', 'signoff-fixture', now() + interval '30 days');
update nestscout_private.operator_finance_policy set enabled = true, require_second_approver = false, approved_by = 'fixture', approved_reference = 'fixture-finance-policy';

insert into public.service_requests (id, owner_id, submission_key, description, location, service_id)
  select ('96100000-0000-4000-8000-00000000000' || n)::uuid, '96000000-0000-4000-8000-000000000001',
    ('96200000-0000-4000-8000-00000000000' || n)::uuid, 'Signoff request ' || n, 'Quận 1', 'electric'
  from generate_series(1, 4) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
  select ('96300000-0000-4000-8000-00000000000' || n)::uuid, ('96100000-0000-4000-8000-00000000000' || n)::uuid, 1, 'Scope ' || n,
    200000, 'VND', now() + interval '1 day', now(), '96000000-0000-4000-8000-000000000001'
  from generate_series(1, 4) n;
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at)
  select ('96400000-0000-4000-8000-00000000000' || n)::uuid, ('96100000-0000-4000-8000-00000000000' || n)::uuid,
    ('96300000-0000-4000-8000-00000000000' || n)::uuid, '96000000-0000-4000-8000-000000000002', now() + interval '2 hours'
  from generate_series(1, 4) n;

update nestscout_private.booking_v3_settings set enabled = true;
update nestscout_private.auto_dispatch_settings set max_active_jobs_per_worker = 10;
update nestscout_private.booking_merchant_policy set enabled = true, deposit_rate_bps = 1000,
  processor_contract_id = 'fixture-contract', verified_merchant_id = 'fixture-merchant', sandbox = true,
  refund_terms_version = 'fixture-refund-v1', refund_terms = 'Fixture refund terms';

create function public.tst_as(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', p_sub), true);
$$;
create function public.tst_anonymous(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated","is_anonymous":true}', p_sub), true);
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
  perform public.tst_as('96000000-0000-4000-8000-000000000002');
  v_hold := public.create_booking_hold(('96400000-0000-4000-8000-00000000000' || p_n)::uuid,
    ('96300000-0000-4000-8000-00000000000' || p_n)::uuid, 1, gen_random_uuid());
  perform public.tst_as('96000000-0000-4000-8000-000000000001');
  v_state := public.prepare_service_deposit(v_hold);
  perform public.consent_to_service_deposit((v_state ->> 'id')::uuid, v_state ->> 'terms_hash', gen_random_uuid());
  select i.reference into v_reference from public.service_deposit_intents i where i.id = (v_state ->> 'id')::uuid;
  perform public.tst_service();
  perform public.record_payment_evidence('sandbox', 'sign-dep-' || p_n, repeat('d', 64), 'payment_received', 'deposit', 'fixture-contract',
    'fixture-merchant', v_reference, (v_state ->> 'amount_minor')::bigint, 'VND', now(), true);
  return (select j.id from public.service_jobs j where j.request_id = ('96100000-0000-4000-8000-00000000000' || p_n)::uuid);
end;
$$;
create function public.tst_step(p_job uuid, p_next text) returns void language plpgsql as $$
begin
  perform public.tst_as('96000000-0000-4000-8000-000000000002');
  perform public.advance_service_job(p_job, (select j.version from public.service_jobs j where j.id = p_job), p_next);
end;
$$;
create function public.tst_accepted(p_job uuid) returns void language plpgsql as $$
declare
  v_submission uuid;
begin
  perform public.tst_step(p_job, 'en_route');
  perform public.tst_step(p_job, 'arrived');
  perform public.tst_step(p_job, 'working');
  perform public.tst_as('96000000-0000-4000-8000-000000000002');
  v_submission := public.submit_service_work(p_job, (select j.version from public.service_jobs j where j.id = p_job), gen_random_uuid(), 'Evidence');
  perform public.tst_as('96000000-0000-4000-8000-000000000001');
  perform public.decide_service_submission(v_submission, (select j.version from public.service_jobs j where j.id = p_job), 'accepted', null);
end;
$$;
create function public.tst_balance(p_event text, p_hash text, p_kind text, p_ref uuid, p_amount bigint)
returns jsonb language plpgsql as $$
begin
  perform public.tst_service();
  return public.record_payment_evidence('sandbox', p_event, repeat(p_hash, 64), p_kind, 'balance', 'fixture-contract', 'fixture-merchant',
    p_ref, p_amount, 'VND', now(), true);
end;
$$;
create function public.tst_sign(p_job uuid, p_strokes text default '[[[10,20],[300,200],[640,120]]]') returns jsonb language sql as $$
  select public.sign_job_completion(p_job, p_strokes::jsonb);
$$;
create function public.tst_zigzag(p_strokes integer, p_points integer) returns text language sql as $$
  select jsonb_agg(stroke.points)::text from (
    select (select jsonb_agg(jsonb_build_array(point % 1001, (point * 7) % 1001)) from generate_series(1, p_points) point) as points
    from generate_series(1, p_strokes)
  ) stroke;
$$;
grant execute on function public.tst_as(text), public.tst_anonymous(text), public.tst_service(), public.tst_booked(integer),
  public.tst_step(uuid, text), public.tst_accepted(uuid), public.tst_balance(text, text, text, uuid, bigint),
  public.tst_sign(uuid, text), public.tst_zigzag(integer, integer)
  to anon, authenticated, service_role;

set local role authenticated;
select set_config('test.job1', public.tst_booked(1)::text, true);
select set_config('test.job3', public.tst_booked(3)::text, true);
select set_config('test.job4', public.tst_booked(4)::text, true);
select public.tst_accepted(current_setting('test.job1')::uuid);
select public.tst_accepted(current_setting('test.job3')::uuid);
select public.tst_accepted(current_setting('test.job4')::uuid);
reset role;
select set_config('test.ref1', (select reference::text from nestscout_private.job_settlements where job_id = current_setting('test.job1')::uuid), true);
select set_config('test.ref4', (select reference::text from nestscout_private.job_settlements where job_id = current_setting('test.job4')::uuid), true);

select is((select count(*)::integer from nestscout_private.job_signoffs), 0, 'Accepting the work opens no signature window while the balance is unpaid');
set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000001');
select is((select count(*)::integer from public.customer_job_signoffs()), 0, 'The Customer is not asked to sign before paying');
select throws_ok(format('select public.tst_sign(%L)', current_setting('test.job1')), '42501', 'signature unavailable', 'An unpaid job cannot be signed');
reset role;

set local role service_role;
select is(public.tst_balance('sign-b1', 'a', 'payment_failed', current_setting('test.ref1')::uuid, 180000) ->> 'settlement_status', 'balance_failed',
  'A failed balance payment settles nothing');
select is(public.tst_balance('sign-b2', 'b', 'payment_received', current_setting('test.ref1')::uuid, 100000) ->> 'disposition', 'applied',
  'A partial balance payment is applied');
reset role;
select is((select count(*)::integer from nestscout_private.job_signoffs), 0, 'Failed and partial payments open no signature window');

set local role service_role;
select is(public.tst_balance('sign-b3', 'c', 'payment_received', current_setting('test.ref1')::uuid, 80000) ->> 'settlement_status', 'closed',
  'The remaining payment closes the settlement');
reset role;
select is((select count(*)::integer from nestscout_private.job_signoffs where job_id = current_setting('test.job1')::uuid), 1,
  'Full payment opens exactly one signature window');
select is((select s.expires_at - s.opened_at from nestscout_private.job_signoffs s where s.job_id = current_setting('test.job1')::uuid), interval '10 minutes',
  'The signature window lasts ten minutes by the server clock');
select is((select s.owner_id::text || '/' || (s.signed_at is null)::text || '/' || (s.strokes is null)::text from nestscout_private.job_signoffs s
  where s.job_id = current_setting('test.job1')::uuid), '96000000-0000-4000-8000-000000000001/true/true', 'The window belongs to the Customer and starts unsigned');
select is((select count(*)::integer from public.notifications where kind = 'signature_requested' and request_id = '96100000-0000-4000-8000-000000000001'
  and recipient_id = '96000000-0000-4000-8000-000000000001'), 1, 'Kael tells the Customer to sign');
select is((select count(*)::integer from public.notifications where kind = 'signature_requested' and recipient_id <> '96000000-0000-4000-8000-000000000001'), 0,
  'Nobody else is asked to sign');

select set_config('test.window1', (select s.expires_at::text from nestscout_private.job_signoffs s where s.job_id = current_setting('test.job1')::uuid), true);
set local role service_role;
select is(public.tst_balance('sign-b4', 'e', 'payment_received', current_setting('test.ref1')::uuid, 1000) ->> 'disposition', 'excess',
  'Payment after closure is excess');
select public.tst_service();
select is(public.reconcile_job_settlement(current_setting('test.job1')::uuid) ->> 'closed', 'true', 'Reconciliation keeps the settlement closed');
reset role;
select is((select count(*)::integer || '/' || min(s.expires_at)::text from nestscout_private.job_signoffs s where s.job_id = current_setting('test.job1')::uuid),
  '1/' || current_setting('test.window1'), 'Later payments and reconciliation never reopen or extend the window');
select is((select count(*)::integer from public.notifications where kind = 'signature_requested' and request_id = '96100000-0000-4000-8000-000000000001'), 1,
  'The Customer is asked only once');

update nestscout_private.booking_merchant_policy set deposit_rate_bps = 10000;
set local role authenticated;
select set_config('test.job2', public.tst_booked(2)::text, true);
select public.tst_accepted(current_setting('test.job2')::uuid);
reset role;
select is((select t.status || '/' || t.balance_due_minor::text from nestscout_private.job_settlements t where t.job_id = current_setting('test.job2')::uuid),
  'closed/0', 'A deposit that covers the whole price closes the settlement at acceptance');
select is((select count(*)::integer from nestscout_private.job_signoffs where job_id = current_setting('test.job2')::uuid), 1,
  'That settlement opens its signature window at once');

select ok(not has_table_privilege('authenticated', 'nestscout_private.job_signoffs', 'select,insert,update,delete')
  and not has_table_privilege('anon', 'nestscout_private.job_signoffs', 'select,insert,update,delete')
  and not has_table_privilege('service_role', 'nestscout_private.job_signoffs', 'insert,update,delete'),
  'No API role can read or write signature rows directly');

set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000001');
select is((select count(*)::integer from public.customer_job_signoffs()), 2, 'The Customer sees each open window');
select is((select c.state || '/' || c.request_id::text || '/' || (c.signed_at is null)::text || '/' || (c.server_now >= c.opened_at and c.server_now < c.expires_at)::text
  from public.customer_job_signoffs() c where c.job_id = current_setting('test.job1')::uuid),
  'awaiting/96100000-0000-4000-8000-000000000001/true/true', 'The state arrives with the server time');
select is((select c.request_summary from public.customer_job_signoffs() c where c.job_id = current_setting('test.job1')::uuid),
  'Signoff request 1', 'The Customer can tell which job is being signed');
select public.tst_as('96000000-0000-4000-8000-000000000004');
select is((select count(*)::integer from public.customer_job_signoffs()), 0, 'Another Customer sees no window');
select throws_ok(format('select public.tst_sign(%L)', current_setting('test.job1')), '42501', 'signature unavailable', 'Another Customer cannot sign');
select public.tst_as('96000000-0000-4000-8000-000000000002');
select is((select count(*)::integer from public.customer_job_signoffs()), 0, 'The assigned Worker sees no window');
select throws_ok(format('select public.tst_sign(%L)', current_setting('test.job1')), '42501', 'signature unavailable', 'The assigned Worker cannot sign for the Customer');
select public.tst_as('96000000-0000-4000-8000-000000000005');
select throws_ok(format('select public.tst_sign(%L)', current_setting('test.job1')), '42501', 'signature unavailable', 'An operator cannot sign for the Customer');
select public.tst_anonymous('96000000-0000-4000-8000-000000000001');
select is((select count(*)::integer from public.customer_job_signoffs()), 0, 'An anonymous session sees no window');
select throws_ok(format('select public.tst_sign(%L)', current_setting('test.job1')), '42501', 'signature unavailable', 'An anonymous session cannot sign');
select public.tst_as('96000000-0000-4000-8000-000000000001');
select throws_ok(format('select public.tst_sign(%L)', gen_random_uuid()), '42501', 'signature unavailable', 'An unknown job looks the same as a foreign one');
reset role;

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok('select * from public.customer_job_signoffs()', '42501', null, 'A signed-out visitor cannot read windows');
select throws_ok(format('select public.tst_sign(%L)', current_setting('test.job1')), '42501', null, 'A signed-out visitor cannot sign');
reset role;
set local role service_role;
select public.tst_service();
select throws_ok(format('select public.tst_sign(%L)', current_setting('test.job1')), '42501', null, 'A service credential cannot sign for the Customer');
reset role;

set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000001');
select throws_ok(format('select public.sign_job_completion(%L, null)', current_setting('test.job1')), '22023', 'invalid signature', 'A missing signature is refused');
select throws_ok(format('select public.tst_sign(%L, %L)', current_setting('test.job1'), bad.strokes), '22023', 'invalid signature', bad.description)
  from (values
    ('{"a":1}', 'An object is not a signature'),
    ('"drawn"', 'Text is not a signature'),
    ('[]', 'An empty drawing is refused'),
    ('[[]]', 'An empty stroke is refused'),
    ('[[[10,20]]]', 'A single dot is refused'),
    ('[[[10,20]],[[30,40]]]', 'Separate dots are refused'),
    ('[[[10,20],[10,20]]]', 'A stroke that never moves is refused'),
    ('[[10,20]]', 'A stroke must be a list of points'),
    ('[[[10,20],[30]]]', 'A point needs two coordinates'),
    ('[[[10,20],[30,40,50]]]', 'A point has only two coordinates'),
    ('[[[10,20],["30",40]]]', 'A coordinate must be a number'),
    ('[[[10,20],[30.5,40]]]', 'A coordinate must be a whole number'),
    ('[[[10,20],[-1,40]]]', 'A coordinate cannot be negative'),
    ('[[[10,20],[1001,40]]]', 'A coordinate cannot leave the pad'),
    ('[[[10,20],[30,40]],{"x":1}]', 'Every stroke must be a list')
  ) bad(strokes, description);
select throws_ok(format('select public.tst_sign(%L, public.tst_zigzag(65, 2))', current_setting('test.job1')), '22023', 'invalid signature', 'Too many strokes are refused');
select throws_ok(format('select public.tst_sign(%L, public.tst_zigzag(1, 2001))', current_setting('test.job1')), '22023', 'invalid signature', 'Too many points are refused');
reset role;
select is((select count(*)::integer from nestscout_private.job_signoffs where signed_at is not null or strokes is not null), 0,
  'No refused attempt stored anything');

set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000001');
select is(public.tst_sign(current_setting('test.job1')::uuid) ->> 'state', 'signed', 'The paying Customer signs inside the window');
select is((select c.state || '/' || (c.signed_at < c.expires_at)::text from public.customer_job_signoffs() c where c.job_id = current_setting('test.job1')::uuid),
  'signed/true', 'The window reports the signature');
select throws_ok(format('select public.tst_sign(%L, %L)', current_setting('test.job1'), '[[[1,1],[2,2]]]'), '22023', 'already signed', 'A job is signed only once');
select is(public.tst_sign(current_setting('test.job2')::uuid, public.tst_zigzag(64, 31)) ->> 'state', 'signed', 'A long signature inside the limits is accepted');
reset role;
select is((select s.strokes from nestscout_private.job_signoffs s where s.job_id = current_setting('test.job1')::uuid),
  '[[[10,20],[300,200],[640,120]]]'::jsonb, 'The first signature is what is stored');

select throws_ok(format('update nestscout_private.job_signoffs set strokes = %L where job_id = %L', '[[[1,1],[2,2]]]', current_setting('test.job1')),
  '22023', 'signature record is immutable', 'A stored signature cannot be replaced, even by the database owner');
select throws_ok(format('update nestscout_private.job_signoffs set strokes = null, signed_at = null where job_id = %L', current_setting('test.job1')),
  '22023', 'signature record is immutable', 'A stored signature cannot be cleared');

set local role service_role;
select is(public.tst_balance('sign-b5', 'f', 'payment_received', current_setting('test.ref4')::uuid, 180000) ->> 'settlement_status', 'closed',
  'The fourth job is paid');
reset role;
select throws_ok(format('update nestscout_private.job_signoffs set expires_at = expires_at + interval ''1 hour'' where job_id = %L', current_setting('test.job4')),
  '22023', 'signature record is immutable', 'An unsigned window cannot be extended');
alter table nestscout_private.job_signoffs disable trigger job_signoffs_guard;
update nestscout_private.job_signoffs set opened_at = clock_timestamp() - interval '11 minutes', expires_at = clock_timestamp() - interval '1 minute'
  where job_id = current_setting('test.job4')::uuid;
alter table nestscout_private.job_signoffs enable trigger job_signoffs_guard;

set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000001');
select is((select c.state from public.customer_job_signoffs() c where c.job_id = current_setting('test.job4')::uuid), 'expired',
  'A window past its deadline reads as expired');
select throws_ok(format('select public.tst_sign(%L)', current_setting('test.job4')), '22023', 'signature expired', 'A late signature is refused');
reset role;
select ok((select s.signed_at is null and s.strokes is null from nestscout_private.job_signoffs s where s.job_id = current_setting('test.job4')::uuid),
  'The expired window stays unsigned');
select is((select t.status from nestscout_private.job_settlements t where t.job_id = current_setting('test.job4')::uuid), 'closed',
  'Expiry leaves the settlement closed');
select is((select j.stage from public.service_jobs j where j.id = current_setting('test.job4')::uuid), 'completed', 'Expiry leaves the job completed');

update nestscout_private.worker_payout_policy set enabled = true, fee_bps = 1000, hold_hours = 0, approved_by = 'fixture', approved_reference = 'fixture-payout-policy';
set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000002');
select is((select count(*)::integer from public.worker_settlement_status() w where w.job_id in (current_setting('test.job1')::uuid,
  current_setting('test.job2')::uuid, current_setting('test.job4')::uuid) and w.customer_settled), 3,
  'The Worker sees signed and unsigned jobs as settled alike');
select public.tst_as('96000000-0000-4000-8000-000000000005');
select set_config('test.settle4', (select p.settlement_id::text from public.operator_payable_settlements() p where p.job_id = current_setting('test.job4')::uuid), true);
select is(public.operator_request_worker_payout(current_setting('test.settle4')::uuid, gen_random_uuid(), 'Release without a signature') ->> 'amount_minor',
  '180000', 'A Worker payout for an unsigned, expired job is unchanged');
reset role;

select is_empty($$
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'nestscout_private') and p.prosrc ~ 'nestscout_private\.job_signoffs'
    and p.proname not in ('open_job_signoff', 'guard_job_signoff_change', 'customer_job_signoffs', 'sign_job_completion', 'erase_account_data', 'export_my_data')
$$, 'No payment, payout or settlement function reads signatures');

set local role authenticated;
select public.tst_as('96000000-0000-4000-8000-000000000001');
select is((select count(*)::integer || '/' || count(*) filter (where signed ->> 'signed_at' is not null and signed -> 'strokes' is not null
    and signed ->> 'strokes' is not null)::text from jsonb_array_elements(public.export_my_data() -> 'job_signoffs') signed), '3/2',
  'The Customer export carries every signature window and the drawings they signed');
select public.tst_as('96000000-0000-4000-8000-000000000002');
select is(public.export_my_data() -> 'job_signoffs', '[]'::jsonb, 'A Worker export carries no Customer signature');
reset role;

insert into public.account_deletion_requests (user_id, requested_at) values ('96000000-0000-4000-8000-000000000001', clock_timestamp() - interval '31 days');
select nestscout_private.erase_account_data('96000000-0000-4000-8000-000000000001');
select is((select count(*)::integer from nestscout_private.job_signoffs where owner_id = '96000000-0000-4000-8000-000000000001'), 0,
  'Account erasure removes the stored signatures');
select is((select count(*)::integer from nestscout_private.job_settlements where owner_id = '96000000-0000-4000-8000-000000000001'), 4,
  'Erasing signatures keeps the settlement records');

update auth.users set email = 'settlement-admin@example.invalid', email_confirmed_at = now()
where id = '96000000-0000-4000-8000-000000000005';
insert into nestscout_private.admin_read_grants (user_id) values ('96000000-0000-4000-8000-000000000005');
insert into nestscout_private.admin_access_identity (user_id, email)
values ('96000000-0000-4000-8000-000000000005', 'settlement-admin@example.invalid');
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
values ('96000000-0000-4000-8000-000000000011', '96000000-0000-4000-8000-000000000005', 'totp', 'verified', now(), now());
insert into auth.sessions (id, user_id, created_at)
values ('96000000-0000-4000-8000-000000000012', '96000000-0000-4000-8000-000000000005', now());
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"96000000-0000-4000-8000-000000000005","session_id":"96000000-0000-4000-8000-000000000012","is_anonymous":false,"aal":"aal2","amr":[{"method":"totp"}]}', true);
select ok(exists (select 1 from jsonb_array_elements(public.admin_journey_events('96100000-0000-4000-8000-000000000001', 0)) e
  where e ->> 'state' = 'awaiting_balance'), 'Admin timeline preserves recorded positive-balance settlements');
select ok(exists (select 1 from jsonb_array_elements(public.admin_journey_events('96100000-0000-4000-8000-000000000002', 0)) e
  where e ->> 'state' = 'closed'), 'Admin timeline reports direct settlement closure');
select ok(not exists (select 1 from jsonb_array_elements(public.admin_journey_events('96100000-0000-4000-8000-000000000002', 0)) e
  where e ->> 'state' = 'awaiting_balance'), 'A fully prepaid job never appears to await a balance');
reset role;

select * from finish();
rollback;
