begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role, phone, phone_confirmed_at) values
  ('99100000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', '+12025550101', now()),
  ('99100000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', '+12025550102', now()),
  ('99100000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', '+12025550103', now()),
  ('99100000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', '+12025550104', now());
update auth.users set raw_app_meta_data = jsonb_build_object('test_run', 'finance-database-tests')
where id::text like '99100000-%';
insert into public.worker_access_grants (user_id) values ('99100000-0000-4000-8000-000000000002');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active)
values ('99100000-0000-4000-8000-000000000002', 'local_fixture', true);

create function public.finance_test_actor(p_actor integer) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub', '99100000-0000-4000-8000-00000000000' || p_actor, 'role', 'authenticated', 'is_anonymous', false
  )::text, true);
$$;

select ok(not has_function_privilege('anon', 'public.finance_checkout_read(uuid)', 'EXECUTE'), 'anon cannot read checkout');
select ok(not has_function_privilege('authenticated', 'public.finance_open_direct(uuid,uuid,jsonb,bigint)', 'EXECUTE'), 'client cannot open unchecked terms');
select ok(not has_table_privilege('authenticated', 'nestscout_private.finance_order_journal', 'SELECT'), 'client cannot read raw order journal');
select ok(not has_table_privilege('service_role', 'nestscout_private.finance_order_journal', 'INSERT'), 'service cannot insert raw journal');
select ok(not has_function_privilege('authenticated', 'public.finance_checkout_basis(uuid,uuid)', 'EXECUTE'), 'client cannot read risk inputs or promo offer');

select public.finance_test_actor(1);
select is(public.finance_referral()->>'state', 'unavailable', 'referral policy is absent by default');

insert into nestscout_private.finance_policy_versions (direct_debt_limit, referral_enabled, referral_discount_minor,
  referral_budget_minor, referral_minimum_minor, referral_expires_at, test_run, test_expires_at)
values (100000, true, 20000, 20000, 400000, now() + interval '1 day', 'finance-database-tests', now() + interval '1 day');

select public.finance_test_actor(2);
select set_config('test.finance_referral_code', public.finance_referral()->>'code', true);
select is(public.finance_referral(current_setting('test.finance_referral_code'))->>'state', 'invalid', 'same identity cannot refer itself');
select public.finance_test_actor(1);
select is(public.finance_referral(current_setting('test.finance_referral_code'))->>'claimed', 'true', 'new customer can reserve attribution');
select is(public.finance_referral(current_setting('test.finance_referral_code'))->>'state', 'ineligible', 'attribution is immutable');
select public.finance_test_actor(2);
select set_config('test.finance_cycle_code', public.finance_referral()->>'code', true);
select public.finance_test_actor(1);
select set_config('test.finance_customer_code', public.finance_referral()->>'code', true);
select public.finance_test_actor(2);
select is(public.finance_referral(current_setting('test.finance_customer_code'))->>'state', 'invalid', 'referral cycle is refused');
insert into auth.users (id, aud, role, raw_app_meta_data) values
  ('99100000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', jsonb_build_object('test_run', 'finance-database-tests'));
select public.finance_test_actor(5);
select is(public.finance_referral()->>'state', 'ready', 'a customer without a verified phone can use referral');
select is(public.finance_referral(current_setting('test.finance_referral_code'))->>'claimed', 'true', 'a customer without a phone can claim a verified inviter code');
select set_config('request.jwt.claims', jsonb_build_object('sub', '99100000-0000-4000-8000-000000000005', 'role', 'authenticated', 'is_anonymous', true)::text, true);
select throws_ok('select public.finance_referral()', '42501', 'signed-in account required', 'an anonymous session cannot use referral');

insert into public.service_requests (id, owner_id, submission_key, description, location, service_id)
  select ('99200000-0000-4000-8000-00000000000' || n)::uuid,
    ('99100000-0000-4000-8000-00000000000' || (case n when 1 then 1 else 3 end))::uuid,
    gen_random_uuid(), 'Finance checkout fixture ' || n, 'Fixture location', 'electric'
  from generate_series(1, 3) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
  select ('99300000-0000-4000-8000-00000000000' || n)::uuid, r.id, 1, 'Fixture quote', 400000,
    'VND', now() + interval '1 day', now(), r.owner_id
  from generate_series(1, 3) n join public.service_requests r on r.id = ('99200000-0000-4000-8000-00000000000' || n)::uuid;
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at)
  select ('99400000-0000-4000-8000-00000000000' || n)::uuid, q.request_id, q.id,
    '99100000-0000-4000-8000-000000000002', now() + interval '1 hour'
  from generate_series(1, 3) n join public.service_quotes q on q.id = ('99300000-0000-4000-8000-00000000000' || n)::uuid;
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, created_at)
  select ('99500000-0000-4000-8000-00000000000' || n)::uuid, i.request_id, i.quote_id, i.id, i.worker_id,
    case when n = 3 then 'working' else 'completed' end, clock_timestamp() + n * interval '1 second'
  from generate_series(1, 3) n join public.service_invitations i on i.id = ('99400000-0000-4000-8000-00000000000' || n)::uuid;
insert into public.service_job_events (job_id, actor_id, event, version)
values ('99500000-0000-4000-8000-000000000001', '99100000-0000-4000-8000-000000000001', 'accepted', 1),
  ('99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000003', 'accepted', 1);

set local role authenticated;
select public.finance_test_actor(1);
select is(public.finance_checkout_read('99500000-0000-4000-8000-000000000001')->>'state', 'ready', 'completed service opens checkout');
select ok(not (public.finance_checkout_read('99500000-0000-4000-8000-000000000001') ? 'discount'), 'unopened checkout does not advertise an unreserved discount');
select public.finance_test_actor(3);
select is(public.finance_checkout_read('99500000-0000-4000-8000-000000000003')->>'state', 'unavailable', 'in progress order cannot access checkout');
select public.finance_test_actor(4);
select is(public.finance_checkout_read('99500000-0000-4000-8000-000000000001')->>'state', 'unavailable', 'other customer cannot inspect checkout');
select throws_ok('select public.admin_finance_summary()', '42501', 'admin access required', 'ordinary user cannot inspect admin financial metrics');
reset role;

set local role service_role;
select set_config('test.finance_basis2', public.finance_checkout_basis(
  '99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000003')::text, true);
select set_config('test.finance_reference', (public.finance_open_direct(
  '99500000-0000-4000-8000-000000000001', '99100000-0000-4000-8000-000000000001',
  public.finance_checkout_basis('99500000-0000-4000-8000-000000000001', '99100000-0000-4000-8000-000000000001'), 60000
)->>'reference'), true);
select throws_ok($$
  select public.finance_open_direct('99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000003',
    current_setting('test.finance_basis2')::jsonb, 60000)
$$, '40001', 'checkout changed; retry', 'stale balance and reservation basis cannot open a second checkout');
select throws_ok($$
  select public.finance_open_direct('99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000003',
    public.finance_checkout_basis('99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000003'), 60000)
$$, '22023', 'direct payment exposure limit', 'a new direct checkout cannot exceed the worker debt policy');
reset role;

set local role authenticated;
select public.finance_test_actor(1);
select is(public.finance_checkout_read('99500000-0000-4000-8000-000000000001')->>'payable', '380000', 'promotion is reserved before accepting payment');
select is(public.finance_checkout_read('99500000-0000-4000-8000-000000000001')->>'order_reference',
  (select r.order_reference from public.service_requests r join public.service_jobs j on j.request_id = r.id where j.id = '99500000-0000-4000-8000-000000000001'),
  'the checkout names the order by the reference its request was sent with');
select is(public.finance_confirm_direct('99500000-0000-4000-8000-000000000001',
  current_setting('test.finance_reference')::uuid, 380000)->>'state', 'awaiting_payment', 'one confirmation does not mark paid');
select public.finance_test_actor(4);
select throws_ok($$
  select public.finance_confirm_direct('99500000-0000-4000-8000-000000000001', current_setting('test.finance_reference')::uuid, 380000)
$$, '42501', 'checkout unavailable', 'unrelated customer cannot confirm payment');
select public.finance_test_actor(2);
select is(public.finance_confirm_direct('99500000-0000-4000-8000-000000000001',
  current_setting('test.finance_reference')::uuid, 380000)->>'worker_earnings', '340000', 'promotion does not reduce worker earnings');
select is(public.finance_confirm_direct('99500000-0000-4000-8000-000000000001',
  current_setting('test.finance_reference')::uuid, 380000)->>'state', 'settled', 'exact replay returns already settled state');
select throws_ok($$
  select public.finance_confirm_direct('99500000-0000-4000-8000-000000000001', current_setting('test.finance_reference')::uuid, 380001)
$$, '22023', 'confirmation already recorded', 'changed confirmation cannot replace evidence');
select is(public.finance_worker_account()->>'balance', '-40000', 'worker sees signed balance after one direct debit and promo credit');
reset role;

select is((select count(*) from nestscout_private.finance_order_journal), 1::bigint, 'payment posted once');
select results_eq(
  $$ select commission_minor, promotion_minor, enterprise_cash_minor, worker_delta_minor
     from nestscout_private.finance_order_journal $$,
  $$ values (60000::bigint, 20000::bigint, 0::bigint, -40000::bigint) $$,
  'journal distinguishes accrued commission, subsidy, cash and worker debt'
);

set local role service_role;
select set_config('test.finance_reference2', (public.finance_open_direct(
  '99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000003',
  public.finance_checkout_basis('99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000003'), 60000
)->>'reference'), true);
reset role;
set local role authenticated;
select public.finance_test_actor(3);
select is(public.finance_confirm_direct('99500000-0000-4000-8000-000000000002',
  current_setting('test.finance_reference2')::uuid, 399999)->>'state', 'review', 'different payment amount is sent for review');
select public.finance_test_actor(2);
select is(public.finance_confirm_direct('99500000-0000-4000-8000-000000000002',
  current_setting('test.finance_reference2')::uuid, 400000)->>'state', 'review', 'other party cannot clear a mismatch');
reset role;
select is((select count(*) from nestscout_private.finance_order_journal), 1::bigint, 'disagreement never posts');
select * from finish();
rollback;
