begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users(id, aud, role, email, email_confirmed_at, is_anonymous) values
  ('9a100000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'finance-admin@example.invalid', now(), false),
  ('9a100000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'finance-worker@example.invalid', now(), false),
  ('9a100000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'finance-customer@example.invalid', now(), false);
insert into public.worker_access_grants (user_id) values ('9a100000-0000-4000-8000-000000000002');
insert into nestscout_private.admin_read_grants (user_id) values ('9a100000-0000-4000-8000-000000000001');
insert into nestscout_private.admin_access_identity (user_id, email)
values ('9a100000-0000-4000-8000-000000000001', 'finance-admin@example.invalid');
insert into auth.sessions (id, user_id, created_at, not_after)
values ('9a100000-0000-4000-8000-000000000101', '9a100000-0000-4000-8000-000000000001', now(), now() + interval '1 hour');
select nestscout_private.grant_beta_operator('9a100000-0000-4000-8000-000000000001', 'withdrawal fixture', 1);
update nestscout_private.operator_finance_policy set enabled = true, require_second_approver = false,
  approved_by = 'fixture', approved_reference = 'local-withdrawal-fixture';

insert into nestscout_private.finance_worker_accounts(worker_id) values ('9a100000-0000-4000-8000-000000000002');
insert into nestscout_private.finance_policy_versions (withdrawal_minimum_minor, withdrawal_maximum_minor, approval_reference,
  reward_cycle_start, reward_cycle_end, reward_order_points, reward_referral_points, reward_minimum_order_minor,
  reward_worker_cap_minor, reward_budget_minor, reward_commission_share_bps)
values (100000, 1000000, 'local-withdrawal-fixture', now() - interval '1 hour', now() + interval '1 hour', 10, 5, 250000, 45000, 45000, 5000)
returning set_config('test.finance_payout_policy', version::text, true);
insert into nestscout_private.finance_reward_tiers (policy_version, points, total_minor)
values (current_setting('test.finance_payout_policy')::bigint, 10, 20000), (current_setting('test.finance_payout_policy')::bigint, 20, 50000);
insert into nestscout_private.finance_bank_bins (bank_code, bin, approval_reference) values ('TEST', '000000', 'local-withdrawal-fixture');
insert into public.worker_payout_accounts(worker_id, bank_code, bank_name, account_number, account_holder, qr_path, status)
values ('9a100000-0000-4000-8000-000000000002', 'TEST', 'Test destination', '000000123456', 'TEST WORKER',
  '9a100000-0000-4000-8000-000000000002/example.png', 'verified');

insert into public.service_requests (id, owner_id, submission_key, description, location, service_id)
values ('9a200000-0000-4000-8000-000000000001', '9a100000-0000-4000-8000-000000000003', gen_random_uuid(),
  'Withdrawal balance fixture', 'Fixture location', 'electric');
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
values ('9a300000-0000-4000-8000-000000000001', '9a200000-0000-4000-8000-000000000001', 1, 'Fixture quote', 1000000,
  'VND', now() + interval '1 day', now(), '9a100000-0000-4000-8000-000000000003');
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at)
values ('9a400000-0000-4000-8000-000000000001', '9a200000-0000-4000-8000-000000000001',
  '9a300000-0000-4000-8000-000000000001', '9a100000-0000-4000-8000-000000000002', now() + interval '1 hour');
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage)
values ('9a500000-0000-4000-8000-000000000001', '9a200000-0000-4000-8000-000000000001', '9a300000-0000-4000-8000-000000000001',
  '9a400000-0000-4000-8000-000000000001', '9a100000-0000-4000-8000-000000000002', 'completed');
insert into nestscout_private.finance_orders (job_id, request_id, customer_id, worker_id, quote_id, quote_version, policy_version,
  gross_minor, commission_minor, discount_minor, method, status)
values ('9a500000-0000-4000-8000-000000000001', '9a200000-0000-4000-8000-000000000001', '9a100000-0000-4000-8000-000000000003',
  '9a100000-0000-4000-8000-000000000002', '9a300000-0000-4000-8000-000000000001', 1, current_setting('test.finance_payout_policy')::bigint,
  1000000, 150000, 0, 'enterprise_qr', 'settled');
insert into nestscout_private.finance_order_journal (job_id, actor_id, commission_minor, promotion_minor, enterprise_cash_minor, worker_delta_minor)
values ('9a500000-0000-4000-8000-000000000001', '9a100000-0000-4000-8000-000000000001', 150000, 0, 1000000, 850000);

select ok(not has_table_privilege('authenticated', 'nestscout_private.finance_withdrawal_requests', 'SELECT'), 'beneficiary data is private');
select ok(not has_function_privilege('authenticated', 'public.finance_request_withdrawal(uuid,uuid,bigint,jsonb,boolean)', 'EXECUTE'),
  'client cannot supply its own balance or request authorization');

set local role service_role;
select set_config('test.finance_old_basis', public.finance_withdrawal_basis('9a100000-0000-4000-8000-000000000002')::text, true);
select set_config('test.finance_withdrawal', public.finance_request_withdrawal('9a100000-0000-4000-8000-000000000002',
  '9a600000-0000-4000-8000-000000000001', 300000, current_setting('test.finance_old_basis')::jsonb, true)->>'id', true);
select is(public.finance_request_withdrawal('9a100000-0000-4000-8000-000000000002',
  '9a600000-0000-4000-8000-000000000001', 300000, null, false)->>'id', current_setting('test.finance_withdrawal'),
  'a retry with unchanged amount preserves the request across stale state');
select throws_ok($$select public.finance_request_withdrawal('9a100000-0000-4000-8000-000000000002',
  '9a600000-0000-4000-8000-000000000001', 310000, null, false)$$, '22023', 'withdrawal request changed', 'payload changes cannot reuse the key');
select throws_ok($$select public.finance_request_withdrawal('9a100000-0000-4000-8000-000000000002',
  '9a600000-0000-4000-8000-000000000002', 600000, current_setting('test.finance_old_basis')::jsonb, true)$$,
  '40001', 'withdrawal changed; retry', 'stale authorization cannot overcommit funds');
select throws_ok($$select public.finance_request_withdrawal('9a100000-0000-4000-8000-000000000002',
  '9a600000-0000-4000-8000-000000000002', 600000, public.finance_withdrawal_basis('9a100000-0000-4000-8000-000000000002'), true)$$,
  '22023', 'withdrawal amount unavailable', 'reserved withdrawal cannot be spent by another request');
reset role;
select is((select held from nestscout_private.finance_worker_position('9a100000-0000-4000-8000-000000000002')), 300000::bigint,
  'worker funds are held and owner sees one request');
select set_config('test.finance_memo', (select memo from nestscout_private.finance_withdrawal_requests), true);
update public.worker_payout_accounts set account_number = '000000654321' where worker_id = '9a100000-0000-4000-8000-000000000002';

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"9a100000-0000-4000-8000-000000000001","session_id":"9a100000-0000-4000-8000-000000000101","is_anonymous":false,"aal":"aal1","amr":[{"method":"password"}]}', true);
select is(public.admin_finance_withdrawals()->>'items', null, 'one-factor admin only sees aggregate pending count');
select throws_ok($$select public.admin_finance_withdrawal_update(current_setting('test.finance_withdrawal')::uuid, 'processing', 'Reviewed request')$$,
  '42501', 'verified finance operator required', 'one-factor admin cannot initiate payout reconciliation');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"9a100000-0000-4000-8000-000000000001","session_id":"9a100000-0000-4000-8000-000000000101","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select is(public.admin_finance_withdrawals()->'items'->0->>'account', '000000123456', 'MFA operator sees the original verified beneficiary');
select is(public.admin_finance_withdrawal_update(current_setting('test.finance_withdrawal')::uuid, 'processing', 'Reviewed request')->>'state',
  'processing', 'authorized operator starts manual transfer outside the application');
select is(public.admin_finance_withdrawal_update(current_setting('test.finance_withdrawal')::uuid, 'uncertain', 'Bank outcome unknown')->>'state',
  'uncertain', 'uncertain outcome is durable');
select is(public.admin_finance_withdrawal_update(current_setting('test.finance_withdrawal')::uuid, 'processing', 'Reviewed request')->>'state',
  'uncertain', 'retry cannot place an uncertain transfer back in progress');
select throws_ok($$select public.admin_finance_withdrawal_update(current_setting('test.finance_withdrawal')::uuid, 'failed', 'No completed transfer')$$,
  '22023', 'statement review required', 'hold cannot be released without reviewed statement');
select set_config('test.finance_bank_time', clock_timestamp()::text, true);
select throws_ok($$select public.admin_finance_withdrawal_update(current_setting('test.finance_withdrawal')::uuid,
  'paid', 'Statement matched', 'test-bank-transaction', current_setting('test.finance_bank_time')::timestamptz,
  'test-statement', 300000, '000000654321', current_setting('test.finance_memo'))$$,
  '22023', 'verified bank evidence required', 'evidence must match snapshotted destination');
select is(public.admin_finance_withdrawal_update(current_setting('test.finance_withdrawal')::uuid,
  'paid', 'Statement matched', 'test-bank-transaction', current_setting('test.finance_bank_time')::timestamptz,
  'test-statement', 300000, '000000123456', current_setting('test.finance_memo'))->>'state', 'paid', 'matching test evidence closes request');
select is(public.admin_finance_withdrawal_update(current_setting('test.finance_withdrawal')::uuid,
  'paid', 'Statement matched', 'TEST-BANK-TRANSACTION', current_setting('test.finance_bank_time')::timestamptz,
  'test-statement', 300000, '000000123456', current_setting('test.finance_memo'))->>'state', 'paid', 'normalized evidence is idempotent');

reset role;
select is((select balance from nestscout_private.finance_worker_position('9a100000-0000-4000-8000-000000000002')), 550000::bigint,
  'paid balance drops by the hold exactly once and with no new commission');
select is((select held from nestscout_private.finance_worker_position('9a100000-0000-4000-8000-000000000002')), 0::bigint,
  'a paid withdrawal releases its reservation atomically');

select is((select count(*) from nestscout_private.finance_reward_points), 1::bigint, 'one paid journal accrues one order point event');
set local role service_role;
select set_config('test.finance_reward_basis',
  public.finance_reward_basis('9a100000-0000-4000-8000-000000000002')::text, true);
select is(current_setting('test.finance_reward_basis')::jsonb->>'earned_points', '10', 'worker reaches exactly one funded milestone');
select is(public.finance_credit_reward('9a100000-0000-4000-8000-000000000002',
  current_setting('test.finance_reward_basis')::jsonb, 20000)->>'credited', '20000', 'funded tier credits its fixed amount');
select is(public.finance_credit_reward('9a100000-0000-4000-8000-000000000002',
  current_setting('test.finance_reward_basis')::jsonb, 20000)->>'credited', '20000', 'same tier replay returns original credit');
select throws_ok($$select public.finance_credit_reward('9a100000-0000-4000-8000-000000000002',
  current_setting('test.finance_reward_basis')::jsonb, 20001)$$, '22023', 'reward terms changed', 'same tier cannot change credited amount');
reset role;
select is((select balance from nestscout_private.finance_worker_position('9a100000-0000-4000-8000-000000000002')), 570000::bigint,
  'one award increments the same withdrawal account');
select * from finish();
rollback;
