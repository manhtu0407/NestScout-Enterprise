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

insert into nestscout_private.finance_policy_versions
  (policy_revision, direct_debt_limit, direct_debt_warning_minor, referral_enabled, test_run, test_expires_at)
values (2, 500000, 400000, true, 'finance-database-tests', now() + interval '1 day');
insert into nestscout_private.finance_policy_versions(policy_revision, direct_debt_limit, direct_debt_warning_minor, test_run, test_expires_at)
values (2, 500000, 400000, 'other-finance-run', statement_timestamp() + interval '1 hour');

select public.finance_test_actor(3);
select set_config('test.inviter', public.finance_referral()->>'code', true);
select public.finance_test_actor(1);
select is(public.finance_referral(current_setting('test.inviter'))->>'claimed', 'true', 'Customer attributes referral before work');

insert into public.service_requests (id, owner_id, submission_key, description, location, service_id)
  select ('99200000-0000-4000-8000-00000000000' || n)::uuid,
    ('99100000-0000-4000-8000-00000000000' || (case n when 1 then 1 when 2 then 3 else 4 end))::uuid,
    gen_random_uuid(), 'Finance checkout fixture ' || n, 'Fixture location', 'electric'
  from generate_series(1, 6) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
  select ('99300000-0000-4000-8000-00000000000' || n)::uuid, r.id, 1, 'Fixture quote', 1000000,
    'VND', now() + interval '1 day', now(), r.owner_id
  from generate_series(1, 6) n join public.service_requests r on r.id = ('99200000-0000-4000-8000-00000000000' || n)::uuid;
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at)
  select ('99400000-0000-4000-8000-00000000000' || n)::uuid, q.request_id, q.id,
    '99100000-0000-4000-8000-000000000002', now() + interval '1 hour'
  from generate_series(1, 6) n join public.service_quotes q on q.id = ('99300000-0000-4000-8000-00000000000' || n)::uuid;
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, created_at)
  select ('99500000-0000-4000-8000-00000000000' || n)::uuid, i.request_id, i.quote_id, i.id, i.worker_id,
    case when n in (3, 6) then 'working' else 'completed' end, clock_timestamp() + n * interval '1 second'
  from generate_series(1, 6) n join public.service_invitations i on i.id = ('99400000-0000-4000-8000-00000000000' || n)::uuid;
insert into public.service_job_events (job_id, actor_id, event, version)
  select j.id, case j.stage when 'completed' then r.owner_id else j.worker_id end,
    case j.stage when 'completed' then 'accepted' else 'assigned' end, 1 from public.service_jobs j
  join public.service_requests r on r.id = j.request_id where j.id::text like '99500000-%';


set local role authenticated;
select public.finance_test_actor(1);
select is(public.finance_checkout_read('99500000-0000-4000-8000-000000000001'),
  '{"state":"signature_required"}'::jsonb, 'Unsigned V2 checkout exposes no quote or promotional amount');
select is(public.finance_request_signature('99500000-0000-4000-8000-000000000001')->>'state',
  'awaiting', 'Customer opens a V2 completion signature');
select public.finance_test_actor(4);
select throws_ok($$select public.finance_request_signature('99500000-0000-4000-8000-000000000001')$$,
  '42501', 'signature unavailable', 'Unrelated customer cannot open the signature');
select is(public.finance_direct_commitment('99500000-0000-4000-8000-000000000006', true)->>'state',
  'reserved', 'Customer may reserve approved cash exposure on an active job');
select is(public.finance_direct_commitment('99500000-0000-4000-8000-000000000006', true)->>'state',
  'reserved', 'The active reservation is idempotent');
reset role;
select is((select commission_minor from nestscout_private.finance_direct_commitments
  where job_id = '99500000-0000-4000-8000-000000000006'), 150000::bigint,
  'A reserved direct commitment holds exactly 15 percent of the approved 1000000 gross');

set local role service_role;
select ok(public.finance_checkout_basis('99500000-0000-4000-8000-000000000001', '99100000-0000-4000-8000-000000000001') is null,
  'Legacy checkout cannot bypass V2 signing');
select ok(public.finance_v2_checkout_basis('99500000-0000-4000-8000-000000000001', '99100000-0000-4000-8000-000000000001') is null,
  'Unsigned checkout has no V2 financial basis');
reset role;

set local role authenticated;
select public.finance_test_actor(1);
select is(public.sign_job_completion('99500000-0000-4000-8000-000000000001', '[[[10,20],[300,200],[640,120]]]')->>'state',
  'signed', 'Existing signature validator persists the approved V2 order');
select is(public.finance_checkout_read('99500000-0000-4000-8000-000000000001')->>'state',
  'ready', 'Only a signed order can select a method');
select ok(not (public.finance_checkout_read('99500000-0000-4000-8000-000000000001') ? 'discount'),
  'The checkout state has no unreserved promotion');
select public.finance_test_actor(3);
select public.finance_request_signature('99500000-0000-4000-8000-000000000002');
select public.sign_job_completion('99500000-0000-4000-8000-000000000002', '[[[10,20],[300,200],[640,120]]]');
select public.finance_test_actor(4);
select public.finance_request_signature('99500000-0000-4000-8000-000000000004');
select public.sign_job_completion('99500000-0000-4000-8000-000000000004', '[[[10,20],[300,200],[640,120]]]');
reset role;

set local role service_role;
select set_config('test.direct', public.finance_v2_open(
  '99500000-0000-4000-8000-000000000001', '99100000-0000-4000-8000-000000000001', 'direct',
  public.finance_v2_checkout_basis('99500000-0000-4000-8000-000000000001', '99100000-0000-4000-8000-000000000001'),
  150000, 149900)::text, true);
select is(current_setting('test.direct')::jsonb->>'payable', '850100', 'First-order promotion has exact VND payable');
select is(current_setting('test.direct')::jsonb->>'promotion_bps', '1499', 'First-order promotion is 1499 basis points');
select throws_ok($$select public.finance_v2_open(
  '99500000-0000-4000-8000-000000000001', '99100000-0000-4000-8000-000000000001', 'enterprise_qr', null, 150000, 149900)$$,
  '22023', 'payment method already committed', 'Existing direct intent refuses a payment method change');
select is(public.finance_v2_checkout_basis('99500000-0000-4000-8000-000000000002',
  '99100000-0000-4000-8000-000000000003')->>'promotion', '0', 'Unpaid introduction earns no entitlement');
reset role;

set local role authenticated;
select public.finance_test_actor(1);
select is(public.finance_confirm_direct('99500000-0000-4000-8000-000000000001',
  (current_setting('test.direct')::jsonb->>'reference')::uuid, 850100)->>'state', 'awaiting_payment',
  'Customer confirmation does not settle the order alone');
select public.finance_test_actor(2);
select is(public.finance_confirm_direct('99500000-0000-4000-8000-000000000001',
  (current_setting('test.direct')::jsonb->>'reference')::uuid, 850100)->>'worker_earnings', '850000',
  'Verified direct order leaves worker earnings unchanged');
select is(public.finance_worker_account()->>'debt', '100', 'The direct commission net of promotion is 100 VND');
reset role;
select is((select due_on from nestscout_private.finance_debt_obligations),
  (statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date + 30, 'Debt is due 30 local calendar days from accrual');
select is((select count(*) from nestscout_private.finance_inviter_entitlements), 1::bigint,
  'Verified first order credits one customer inviter entitlement');

set local role service_role;
select set_config('test.qr', public.finance_v2_open(
  '99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000003', 'enterprise_qr',
  public.finance_v2_checkout_basis('99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000003'),
  150000, 100000)::text, true);
select is(current_setting('test.qr')::jsonb->>'payable', '900000', 'Customer inviter receives one 10 percent discount');
select ok(current_setting('test.qr')::jsonb->>'qr_payload' like 'NS-SYNTHETIC:%', 'QR intent is visibly synthetic');
select ok(public.finance_simulation_context('99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000004') is null,
  'Unrelated synthetic customer cannot obtain collection evidence context');
select is(public.finance_record_collection('99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000003',
  '99600000-0000-4000-8000-000000000001', (current_setting('test.qr')::jsonb->>'reference')::uuid,
  'finance-database-tests', 900000, 'VND', true)->>'state', 'settled', 'Exact synthetic evidence posts the QR payment');
select is(public.finance_record_collection('99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000003',
  '99600000-0000-4000-8000-000000000001', (current_setting('test.qr')::jsonb->>'reference')::uuid,
  'finance-database-tests', 900000, 'VND', true)->>'state', 'settled', 'Exact evidence replay is idempotent');
select throws_ok($$select public.finance_record_collection('99500000-0000-4000-8000-000000000002', '99100000-0000-4000-8000-000000000003',
  '99600000-0000-4000-8000-000000000001', (current_setting('test.qr')::jsonb->>'reference')::uuid,
  'finance-database-tests', 900000, 'VND', false)$$, '22023', 'collection evidence conflict', 'Changed finality for the same event is rejected');
select set_config('test.review_qr', public.finance_v2_open(
  '99500000-0000-4000-8000-000000000004', '99100000-0000-4000-8000-000000000004', 'enterprise_qr',
  public.finance_v2_checkout_basis('99500000-0000-4000-8000-000000000004', '99100000-0000-4000-8000-000000000004'),
  150000, 0)::text, true);
select is(public.finance_record_collection('99500000-0000-4000-8000-000000000004', '99100000-0000-4000-8000-000000000004',
  '99600000-0000-4000-8000-000000000002', (current_setting('test.review_qr')::jsonb->>'reference')::uuid,
  'finance-database-tests', 999999, 'VND', true)->>'state', 'review', 'An incomplete transfer remains for reconciliation');
reset role;

set constraints all immediate;
select results_eq($$select commission_minor, promotion_minor, enterprise_cash_minor, worker_delta_minor
  from nestscout_private.finance_order_journal order by job_id$$,
  $$values (150000::bigint, 149900::bigint, 0::bigint, -100::bigint), (150000::bigint, 100000::bigint, 900000::bigint, 850000::bigint)$$,
  'Only two reconciled orders post balanced journal entries');
select is((select amount_minor from nestscout_private.finance_debt_allocations), 100::bigint,
  'Verified QR proceeds automatically recover the earlier same-worker debt');
select is((select disposition from nestscout_private.finance_collection_evidence
  where event_id = '99600000-0000-4000-8000-000000000002'), 'partial', 'The original incomplete evidence is retained');
select is(nestscout_private.finance_business_month('2026-12-31 16:59:59+00'), '2026-12-01'::date, 'One second before Vietnamese midnight stays in December');
select is(nestscout_private.finance_business_month('2026-12-31 17:00:00+00'), '2027-01-01'::date, 'Vietnamese midnight opens a new monthly cycle');
select ok(not has_function_privilege('authenticated', 'public.finance_record_collection(uuid,uuid,uuid,uuid,text,bigint,text,boolean)', 'execute'),
  'Only the trusted Edge role may record synthetic payment evidence');



insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data) values
  ('99100000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'finance-fixture-a@example.invalid', now(),
    '{"test_run":"finance-database-tests"}'),
  ('99100000-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'finance-fixture-b@example.invalid', now(),
    '{"test_run":"finance-database-tests"}');
insert into auth.sessions (id, user_id, created_at, not_after) values
  ('99100000-0000-4000-8000-000000000015', '99100000-0000-4000-8000-000000000005', now(), now() + interval '1 hour'),
  ('99100000-0000-4000-8000-000000000016', '99100000-0000-4000-8000-000000000006', now(), now() + interval '1 hour');
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values
  ('99100000-0000-4000-8000-000000000025', '99100000-0000-4000-8000-000000000005', 'totp', 'verified', now(), now()),
  ('99100000-0000-4000-8000-000000000026', '99100000-0000-4000-8000-000000000006', 'totp', 'verified', now(), now());
insert into nestscout_private.finance_sandbox_admins (test_run, user_id) values
  ('finance-database-tests', '99100000-0000-4000-8000-000000000005'),
  ('finance-database-tests', '99100000-0000-4000-8000-000000000006');
insert into nestscout_private.finance_bank_bins (bank_code, bin, approval_reference)
  values ('SYNTH', '000001', 'local V2 finance test fixture');
insert into public.worker_payout_accounts (worker_id, bank_code, bank_name, account_number, account_holder, qr_path, status)
  values ('99100000-0000-4000-8000-000000000002', 'SYNTH', 'Synthetic destination', '000000000001', 'SYNTHETIC WORKER',
    '99100000-0000-4000-8000-000000000002/fixture.png', 'verified');

select public.finance_test_actor(2);
select set_config('test.earnings_before_withdrawal', public.finance_worker_account()->>'earned', true);
set local role service_role;
select set_config('test.withdrawal', public.finance_request_withdrawal('99100000-0000-4000-8000-000000000002',
  '99100000-0000-4000-8000-000000000035', 1, public.finance_withdrawal_basis('99100000-0000-4000-8000-000000000002'), true)->>'id', true);
select isnt(public.finance_request_withdrawal('99100000-0000-4000-8000-000000000002',
  '99100000-0000-4000-8000-000000000036', 1, public.finance_withdrawal_basis('99100000-0000-4000-8000-000000000002'), true)->>'id',
  current_setting('test.withdrawal'), 'Distinct valid one-VND requests may share the same value');
reset role;
select is((select held from nestscout_private.finance_worker_position('99100000-0000-4000-8000-000000000002')), 2::bigint,
  'Separate requests reserve both one-VND amounts');
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000005","session_id":"99100000-0000-4000-8000-000000000015","is_anonymous":false,"aal":"aal1","amr":[{"method":"password"}]}', true);
select is(public.finance_sandbox_access(), 'mfa_required', 'Designated synthetic Admin must step up');
select throws_ok($$select public.admin_finance_withdrawals()$$, '42501', 'admin access required',
  'A single factor grants no withdrawal access');
select throws_ok($$select public.admin_finance_sandbox_withdrawals()$$, '42501', 'synthetic finance administration required',
  'The sandbox withdrawal route cannot fall back to regular Admin access');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000005","session_id":"99100000-0000-4000-8000-000000000015","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select is(public.finance_sandbox_access(), 'allowed', 'An active synthetic Admin MFA session is authorized for the run');
select throws_ok($$select public.admin_finance_summary(false)$$, '42501', 'admin access required',
  'Synthetic Admin cannot read real finance metrics');
select is(public.admin_finance_sandbox_summary()->>'commission_collected', '50100', 'Collection reporting includes net QR contribution and recovered debt');
select is(public.admin_finance_sandbox_withdrawals()->>'pending_count', '2', 'MFA finance inbox shows the two synthetic holds');
select is(public.admin_finance_sandbox_withdrawal_update(current_setting('test.withdrawal')::uuid, 'processing', 'Synthetic review')->>'state',
  'processing', 'First operator records the synthetic transfer stage');
select is(public.admin_finance_withdrawal_update(current_setting('test.withdrawal')::uuid, 'uncertain', 'Synthetic evidence pending')->>'state',
  'uncertain', 'Uncertain withdrawal remains in the inbox');
select set_config('test.withdrawal_memo', public.admin_finance_withdrawals(current_setting('test.withdrawal')::uuid)->'items'->0->>'memo', true);
select set_config('test.withdrawal_time', (select e->>'at' from jsonb_array_elements(
  public.admin_finance_withdrawals(current_setting('test.withdrawal')::uuid)->'items'->0->'events') e where e->>'state'='processing'), true);
select throws_ok($$select public.admin_finance_withdrawal_update(current_setting('test.withdrawal')::uuid, 'paid', 'First admin attempts reconciliation')$$,
  '42501', 'independent reconciliation required', 'The first operator cannot reconcile the synthetic transfer');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000006","session_id":"99100000-0000-4000-8000-000000000016","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select throws_ok($$select public.admin_finance_withdrawal_update(current_setting('test.withdrawal')::uuid, 'paid', 'Unlabeled evidence',
  'not-a-synthetic-reference', current_setting('test.withdrawal_time')::timestamptz, 'ordinary statement', 1, '000000000001', current_setting('test.withdrawal_memo'))$$,
  '22023', 'verified bank evidence required', 'Synthetic settlement refuses non-synthetic proof');
select is(public.admin_finance_withdrawal_update(current_setting('test.withdrawal')::uuid, 'paid', 'Synthetic statement matched',
  'SYNTHETIC-' || upper(current_setting('test.withdrawal')), current_setting('test.withdrawal_time')::timestamptz,
  'SYNTHETIC-STATEMENT-' || upper(current_setting('test.withdrawal')), 1, '000000000001', current_setting('test.withdrawal_memo'))->>'state',
  'paid', 'A distinct MFA operator reconciles matching synthetic evidence');
select is(public.admin_finance_withdrawal_update(current_setting('test.withdrawal')::uuid, 'paid', 'Synthetic statement matched',
  'SYNTHETIC-' || upper(current_setting('test.withdrawal')), current_setting('test.withdrawal_time')::timestamptz,
  'SYNTHETIC-STATEMENT-' || upper(current_setting('test.withdrawal')), 1, '000000000001', current_setting('test.withdrawal_memo'))->>'state',
  'paid', 'Replaying the exact withdrawal statement is idempotent');
reset role;
select public.finance_test_actor(2);
select is(public.finance_worker_account()->>'earned', current_setting('test.earnings_before_withdrawal'),
  'A paid withdrawal changes the settlement balance without changing service earnings');
select results_eq($$select balance, held from nestscout_private.finance_worker_position('99100000-0000-4000-8000-000000000002')$$,
  $$values (849899::bigint, 1::bigint)$$, 'A paid withdrawal releases its hold and debits once');

create temporary table finance_monthly_jobs (job uuid primary key, seq integer not null);
do $$
declare
  v_request uuid;
  v_quote uuid;
  v_invitation uuid;
  v_job uuid;
  v_customer uuid := '99100000-0000-4000-8000-000000000004';
  v_worker uuid := '99100000-0000-4000-8000-000000000002';
  v_order jsonb;
begin
  perform public.finance_test_actor(4);
  for n in 3..101 loop
    perform set_config('request.jwt.claims', '', true);
    insert into public.service_requests (owner_id, submission_key, description, location, service_id)
      values (v_customer, gen_random_uuid(), 'Monthly eligible-order fixture', 'Fixture location', 'electric') returning id into v_request;
    perform public.finance_test_actor(4);
    insert into public.service_quotes (request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
      values (v_request, 1, 'Fixture quote', 200000, 'VND', clock_timestamp() + interval '1 day', clock_timestamp(), v_customer)
      returning id into v_quote;
    insert into public.service_invitations (request_id, quote_id, worker_id, expires_at)
      values (v_request, v_quote, v_worker, clock_timestamp() + interval '1 hour') returning id into v_invitation;
    insert into public.service_jobs (request_id, quote_id, invitation_id, worker_id, stage)
      values (v_request, v_quote, v_invitation, v_worker, 'completed') returning id into v_job;
    insert into public.service_job_events (job_id, actor_id, event, version) values (v_job, v_customer, 'accepted', 1);
    perform public.finance_request_signature(v_job);
    perform public.sign_job_completion(v_job, '[[[10,20],[300,200],[640,120]]]');
    v_order := public.finance_v2_open(v_job, v_customer, 'enterprise_qr', public.finance_v2_checkout_basis(v_job, v_customer), 30000, 0);
    perform public.finance_record_collection(v_job, v_customer, gen_random_uuid(), (v_order ->> 'reference')::uuid,
      'finance-database-tests', 200000, 'VND', true);
    insert into finance_monthly_jobs (job, seq) values (v_job, n);
  end loop;
end;
$$;
select results_eq($$
  select j.seq, a.milestone, a.amount_minor
  from nestscout_private.finance_monthly_awards a join finance_monthly_jobs j on j.job = a.source_job
  order by a.milestone
$$, $$values (5, 5, 100000::bigint), (25, 25, 200000::bigint), (50, 50, 200000::bigint), (100, 100, 500000::bigint)$$,
  'Monthly orders accrue all four increments at the exact milestones');
select is((select sum(amount_minor)::bigint from nestscout_private.finance_monthly_awards), 1000000::bigint,
  'Order 101 does not exceed the worker monthly cap');
set local role authenticated;
select public.finance_test_actor(2);
select is(public.finance_worker_rewards()->>'orders', '101', 'Worker progress reports verified order count');
select is(public.finance_worker_rewards()->>'released', '1000000', 'Worker progress displays the persisted liability');
reset role;

insert into auth.users (id, aud, role, phone, phone_confirmed_at, raw_app_meta_data)
values ('99100000-0000-4000-8000-000000000007', 'authenticated', 'authenticated', '+12025550107', now(),
  '{"test_run":"finance-database-tests"}');
insert into public.worker_access_grants (user_id) values ('99100000-0000-4000-8000-000000000007');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active)
values ('99100000-0000-4000-8000-000000000007', 'local_fixture', true);

create function public.finance_test_create_debt(p_first_amount bigint default 200000, p_first_only boolean default false, p_gross bigint default 200000, p_qr boolean default false) returns uuid language plpgsql as $$
declare
  v_request uuid;
  v_quote uuid;
  v_invitation uuid;
  v_job uuid;
  v_customer uuid := '99100000-0000-4000-8000-000000000004';
  v_worker uuid := '99100000-0000-4000-8000-000000000007';
  v_order jsonb;
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.service_requests (owner_id, submission_key, description, location, service_id)
    values (v_customer, gen_random_uuid(), 'Repayment fixture', 'Fixture location', 'electric') returning id into v_request;
  perform public.finance_test_actor(4);
  insert into public.service_quotes (request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
    values (v_request, 1, 'Fixture quote', p_gross, 'VND', clock_timestamp() + interval '1 day', clock_timestamp(), v_customer)
    returning id into v_quote;
  insert into public.service_invitations (request_id, quote_id, worker_id, expires_at)
    values (v_request, v_quote, v_worker, clock_timestamp() + interval '1 hour') returning id into v_invitation;
  insert into public.service_jobs (request_id, quote_id, invitation_id, worker_id, stage)
    values (v_request, v_quote, v_invitation, v_worker, 'completed') returning id into v_job;
  insert into public.service_job_events (job_id, actor_id, event, version) values (v_job, v_customer, 'accepted', 1);
  perform public.finance_request_signature(v_job);
  perform public.sign_job_completion(v_job, '[[[10,20],[300,200],[640,120]]]');
  v_order := public.finance_v2_open(v_job, v_customer, case when p_qr then 'enterprise_qr' else 'direct' end,
    public.finance_v2_checkout_basis(v_job, v_customer), (p_gross * 1500 + 5000) / 10000, 0);
  if p_qr then
    perform public.finance_record_collection(v_job, v_customer, gen_random_uuid(), (v_order->>'reference')::uuid,
      'finance-database-tests', p_gross, 'VND', true);
    return v_job;
  end if;
  perform public.finance_confirm_direct(v_job, (v_order->>'reference')::uuid, p_first_amount);
  if not p_first_only then
    perform public.finance_test_actor(7);
    perform public.finance_confirm_direct(v_job, (v_order->>'reference')::uuid, p_gross);
  end if;
  return v_job;
end;
$$;

set constraints all deferred;
select public.finance_test_create_debt();
select public.finance_test_create_debt();
set constraints all immediate;
set local role authenticated;
select is(public.finance_worker_account()->>'debt_repayment_available', 'true', 'Eligible synthetic worker sees debt repayment');
select ok(not has_function_privilege('authenticated', 'public.finance_open_debt_repayment(uuid)', 'execute'),
  'Worker may not bypass the authenticated Edge adapter');
select ok(not has_table_privilege('service_role', 'nestscout_private.finance_debt_repayment_journal', 'insert'),
  'No service role journal writes outside the verified repayment command');
reset role;
set local role service_role;
select set_config('test.repayment', public.finance_open_debt_repayment('99100000-0000-4000-8000-000000000007')::text, true);
select is(current_setting('test.repayment')::jsonb->>'amount', '60000', 'QR matches both outstanding obligations');
select is(public.finance_open_debt_repayment('99100000-0000-4000-8000-000000000007')->>'reference',
  current_setting('test.repayment')::jsonb->>'reference', 'Retry finds the same unsettled intent');
select ok(public.finance_debt_repayment_context('99100000-0000-4000-8000-000000000002',
  (current_setting('test.repayment')::jsonb->>'reference')::uuid) is null, 'Reference remains private even within the same run');
select is(public.finance_record_debt_repayment('99100000-0000-4000-8000-000000000007',
  (current_setting('test.repayment')::jsonb->>'reference')::uuid, '99100000-0000-4000-8000-000000000047',
  'finance-database-tests', 60000, 'VND', true)->>'state', 'settled', 'Verified receipt clears the intent');
select is(public.finance_record_debt_repayment('99100000-0000-4000-8000-000000000007',
  (current_setting('test.repayment')::jsonb->>'reference')::uuid, '99100000-0000-4000-8000-000000000047',
  'finance-database-tests', 60000, 'VND', true)->>'state', 'settled', 'Exact receipt replay preserves the first posting');
select throws_ok($$select public.finance_record_debt_repayment('99100000-0000-4000-8000-000000000007',
  (current_setting('test.repayment')::jsonb->>'reference')::uuid, '99100000-0000-4000-8000-000000000047',
  'finance-database-tests', 59999, 'VND', true)$$, '22023', 'repayment evidence conflict', 'Changed evidence cannot reuse the same event');
select ok(public.finance_open_debt_repayment('99100000-0000-4000-8000-000000000007') is null,
  'Cleared debt does not accept another repayment');
reset role;
select is((select count(*) from nestscout_private.finance_debt_repayment_journal), 1::bigint, 'Journal posted exactly once');
select is((select count(*) from nestscout_private.finance_debt_repayment_allocations), 2::bigint, 'One verified receipt clears both lots');
set local role authenticated;
select is(public.finance_worker_account()->>'balance', '0', 'Debt repayment restores the signed balance');
select is(public.finance_worker_account()->>'earned', '340000', 'Repayment does not create Worker earnings');
select is(public.finance_worker_account()->'entries'->0->>'kind', 'debt_repayment', 'Worker transaction history recognizes repayment');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000006","session_id":"99100000-0000-4000-8000-000000000016","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select is(public.admin_finance_summary(true)->>'commission_receivable', '0', 'Admin no longer reports cleared debt');
select is(public.admin_finance_summary(true)->>'enterprise_receipts', '20760000', 'Admin counts the settled receipt once');
reset role;

set constraints all deferred;
select public.finance_test_create_debt();
set constraints all immediate;
set local role service_role;
select set_config('test.partial_repayment', public.finance_open_debt_repayment('99100000-0000-4000-8000-000000000007')::text, true);
select is(public.finance_record_debt_repayment('99100000-0000-4000-8000-000000000007',
  (current_setting('test.partial_repayment')::jsonb->>'reference')::uuid, '99100000-0000-4000-8000-000000000048',
  'finance-database-tests', 29999, 'VND', true)->>'state', 'review', 'Partial receipt is retained for review without settling debt');
select is(public.finance_record_debt_repayment('99100000-0000-4000-8000-000000000007',
  (current_setting('test.partial_repayment')::jsonb->>'reference')::uuid, '99100000-0000-4000-8000-000000000049',
  'finance-database-tests', 30000, 'VND', true)->>'state', 'review', 'An ambiguous intent cannot auto-post a later full receipt');
reset role;
select is((select outstanding from nestscout_private.finance_open_debts('99100000-0000-4000-8000-000000000007')),
  30000::bigint, 'Partial and uncertain evidence leave the original obligation intact');
select throws_ok($$update auth.users set raw_app_meta_data = jsonb_build_object('test_run', 'other-finance-run')
  where id='99100000-0000-4000-8000-000000000007'$$, '42501', 'finance identity scope is immutable',
  'The existing Worker cannot bring outstanding Run A debt or repayment evidence into Run B');
select throws_ok($$update auth.users set raw_app_meta_data = '{}' where id='99100000-0000-4000-8000-000000000007'$$,
  '42501', 'finance identity scope is immutable', 'Synthetic Worker debt cannot become commercial by removing the run');
select results_eq($$select run_scope, outstanding from nestscout_private.finance_debt_repayment_basis('99100000-0000-4000-8000-000000000007')$$,
  $$values ('finance-database-tests'::text, 30000::bigint)$$, 'The unchanged debt can only be serviced within the original finance run');
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000006","session_id":"99100000-0000-4000-8000-000000000016","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select is(public.admin_finance_summary(true)->>'payment_exceptions', '2', 'Admin counts each unresolved intent once');
select ok(jsonb_path_exists(public.admin_finance_summary(true),
  '$.review_items[*] ? (@.kind == "debt_repayment" && @.reason == "uncertain" && @.expected == "30000")'),
  'Admin sees the unresolved synthetic repayment evidence');
reset role;

select set_config('test.refund_job', (select job::text from finance_monthly_jobs where seq = 101), true);
set local role authenticated;
select public.finance_test_actor(2);
select set_config('test.earnings_before_qr_refund', public.finance_worker_account()->>'earned', true);
select public.finance_test_actor(1);
select throws_ok($$select public.admin_finance_refund_reviews()$$, '42501', 'synthetic finance administration required',
  'A Customer cannot read the Admin refund queue');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000005","session_id":"99100000-0000-4000-8000-000000000015","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select set_config('test.refund_review', public.admin_finance_refund_review(current_setting('test.refund_job')::uuid,
  'Synthetic receipt review')->>'reference', true);
select is(public.admin_finance_refund_review(current_setting('test.refund_job')::uuid, 'Retry') ->> 'reference',
  current_setting('test.refund_review'), 'Opening a refund review is idempotent');
select throws_ok($$select public.admin_finance_refund_review(current_setting('test.refund_job')::uuid, p_evidence =>
  'SYNTHETIC-REFUND-' || upper(current_setting('test.refund_review')), p_amount => 200000)$$,
  '42501', 'independent refund reconciliation required', 'The first operator cannot verify refund evidence');
select ok((select bool_and(item ->> 'order_reference' ~ '^NS(-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$') from jsonb_array_elements(public.admin_finance_refund_reviews()) item),
  'The refund queue names every order by its order reference');
select set_config('test.refund_manual', public.admin_finance_refund_review('99500000-0000-4000-8000-000000000002',
  'Worker funds already used')->>'reference', true);
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000006","session_id":"99100000-0000-4000-8000-000000000016","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select throws_ok($$select public.admin_finance_refund_review(current_setting('test.refund_job')::uuid, p_evidence =>
  'SYNTHETIC-REFUND-' || upper(current_setting('test.refund_review')), p_amount => 199999)$$,
  '22023', 'refund evidence does not match', 'A partial refund cannot post an exact full-order adjustment');
select is(public.admin_finance_refund_review(current_setting('test.refund_job')::uuid, p_evidence =>
  'SYNTHETIC-REFUND-' || upper(current_setting('test.refund_review')), p_amount => 200000)->>'state',
  'posted', 'The second operator posts a verified full refund when the Worker funds remain available');
select is(public.admin_finance_refund_review(current_setting('test.refund_job')::uuid, p_evidence =>
  'SYNTHETIC-REFUND-' || upper(current_setting('test.refund_review')), p_amount => 200000)->>'state',
  'posted', 'Exact verification replay adds no second adjustment');
select is(public.admin_finance_refund_review('99500000-0000-4000-8000-000000000002', p_evidence =>
  'SYNTHETIC-REFUND-' || upper(current_setting('test.refund_manual')), p_amount => 900000)->>'state',
  'manual_review', 'A verified refund with an intervening withdrawal remains in manual review');
select is(public.admin_finance_summary(true)->>'refunds_verified', '1100000', 'Admin separates verified refunds from original receipts');
select is(public.admin_finance_summary(true)->>'refunds_manual_review', '1', 'Admin sees the held refund review');
reset role;
select results_eq($$select commission_minor, promotion_minor, enterprise_cash_minor, worker_delta_minor
  from nestscout_private.finance_refund_adjustments$$,
  $$values (30000::bigint, 0::bigint, 200000::bigint, 170000::bigint)$$,
  'Only the eligible refund receives an exact compensating entry');
select is((select count(*) from nestscout_private.finance_order_journal where job_id in
  (current_setting('test.refund_job')::uuid, '99500000-0000-4000-8000-000000000002')), 2::bigint,
  'Both original journal entries remain intact');
set local role authenticated;
select public.finance_test_actor(2);
select is(public.finance_worker_account()->'entries'->0->>'kind', 'refund', 'Worker sees a separate refund adjustment');
select is((public.finance_worker_account()->>'earned')::bigint - current_setting('test.earnings_before_qr_refund')::bigint,
  -170000::bigint, 'C: the full 200000 QR refund leaves zero of the original 170000 earnings');
select is(public.finance_worker_rewards()->>'released', '1000000', 'Already accrued milestone rewards remain recorded');
select is(public.finance_worker_rewards()->>'orders', '99', 'Verified refunds no longer contribute qualifying orders');
select is(public.finance_checkout_read('99500000-0000-4000-8000-000000000002')->'refund',
  '{"state":"manual_review","amount":"900000"}'::jsonb, 'Worker sees the refund status and amount without Admin evidence details');
select public.finance_test_actor(3);
select is(public.finance_checkout_read('99500000-0000-4000-8000-000000000002')->'refund'->>'state',
  'manual_review', 'Customer sees manual refund review');
select public.finance_test_actor(1);
select ok(public.finance_checkout_read('99500000-0000-4000-8000-000000000002')->'refund' is null,
  'Unrelated Customer cannot see another order refund');
reset role;

select set_config('test.partial_refund_job', (select job::text from finance_monthly_jobs where seq = 99), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000005","session_id":"99100000-0000-4000-8000-000000000015","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select throws_ok($$select public.admin_finance_refund_review(current_setting('test.partial_refund_job')::uuid,
  'Excess synthetic refund', p_amount => 200001)$$,
  '22023', 'refund amount exceeds the original payment', 'A refund review cannot exceed the recorded charge');
select set_config('test.partial_refund_ref', public.admin_finance_refund_review(current_setting('test.partial_refund_job')::uuid,
  'Partial synthetic QR receipt', p_amount => 30000)->>'reference', true);
select throws_ok($$select public.admin_finance_refund_review(current_setting('test.partial_refund_job')::uuid,
  'Changed synthetic amount', p_amount => 50000)$$,
  '22023', 'refund amount already recorded', 'The requested amount remains immutable');
select set_config('test.direct_refund_ref', public.admin_finance_refund_review('99500000-0000-4000-8000-000000000001',
  'Synthetic direct receipt', p_amount => 100000)->>'reference', true);
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000006","session_id":"99100000-0000-4000-8000-000000000016","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select throws_ok($$select public.admin_finance_refund_review(current_setting('test.partial_refund_job')::uuid,
  p_evidence => 'SYNTHETIC-REFUND-' || upper(current_setting('test.partial_refund_ref')), p_amount => 200000)$$,
  '22023', 'refund evidence does not match', 'Evidence must match the approved partial refund amount');
select is(public.admin_finance_refund_review(current_setting('test.partial_refund_job')::uuid,
  p_evidence => 'SYNTHETIC-REFUND-' || upper(current_setting('test.partial_refund_ref')), p_amount => 30000)->>'state',
  'manual_review', 'A verified partial QR refund preserves allocation for manual review');
select is(public.admin_finance_refund_review(current_setting('test.partial_refund_job')::uuid,
  p_evidence => 'SYNTHETIC-REFUND-' || upper(current_setting('test.partial_refund_ref')), p_amount => 30000)->>'decision',
  'benefit_used', 'A verified refund that contributes to an earned milestone stays in manual review');
select is(public.admin_finance_refund_review('99500000-0000-4000-8000-000000000001',
  p_evidence => 'SYNTHETIC-REFUND-' || upper(current_setting('test.direct_refund_ref')), p_amount => 100000)->>'decision',
  'direct_cash_review', 'Direct refunds use independent evidence and manual cash reconciliation');
select is(public.admin_finance_refund_review('99500000-0000-4000-8000-000000000001',
  p_evidence => 'SYNTHETIC-REFUND-' || upper(current_setting('test.direct_refund_ref')), p_amount => 100000)->>'state',
  'manual_review', 'Matching direct replay stays in the same review');
select is(public.admin_finance_summary(true)->>'refunds_verified', '1230000', 'Only uniquely matched refund evidence reaches reporting');
reset role;
select is((select count(*) from nestscout_private.finance_refund_adjustments), 1::bigint,
  'Manual reconciliation leaves both original balances intact without another adjustment');

set local role authenticated;
select public.finance_test_actor(3);
select throws_ok($$select public.admin_finance_refund_allocate(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-ALLOCATION', 'Fixture authorization', 4500, 0, 25500, false)$$,
  '42501', 'synthetic refund unavailable', 'A Customer cannot authorize a compensation');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000006","session_id":"99100000-0000-4000-8000-000000000016","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select throws_ok($$select public.admin_finance_refund_allocate(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-ALLOCATION', 'Fixture authorization', 4500, 0, 25500, true)$$,
  '22023', 'authorized allocation required before reconciliation', 'Verified evidence alone cannot post an allocation');
select throws_ok($$select public.admin_finance_refund_allocate(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-ALLOCATION', 'Fixture authorization', 4500, 0, 25501, false)$$,
  '22023', 'authorized allocation does not balance against the original journal', 'An unbalanced allocation is rejected');
select is(public.admin_finance_refund_allocate(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-ALLOCATION', 'Fixture authorization', 4500, 0, 25500, false)->>'state',
  'awaiting_allocation_reconciliation', 'A recorded authorization awaits independent reconciliation');
select throws_ok($$select public.admin_finance_refund_allocate(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-ALLOCATION', 'Fixture authorization', 4500, 0, 25500, true)$$,
  '42501', 'independent allocation reconciliation required', 'The allocating Admin cannot reconcile the same decision');
select is(public.admin_finance_refund_cancel_allocation(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-ALLOCATION', 'Fixture approval needs correction')->>'state',
  'manual_review', 'The proposing Admin can return an unposted allocation to manual review');
select throws_ok($$select public.admin_finance_refund_allocate(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-ALLOCATION', 'Fixture authorization', 4500, 0, 25500, false)$$,
  '22023', 'withdrawn refund approval cannot be reused', 'A withdrawn approval cannot authorize a later adjustment');
select is(public.admin_finance_refund_allocate(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-SECOND-ALLOCATION', 'Fixture authorization', 4500, 0, 25500, false)->>'state',
  'awaiting_allocation_reconciliation', 'A new approval can replace an audited withdrawal');
select is(public.admin_finance_refund_allocate('99500000-0000-4000-8000-000000000001',
  'SYNTHETIC-DIRECT-CUSTOMER', 'Fixture direct evidence with unchanged financial accounts', 0, 0, 0, false)->>'state',
  'awaiting_allocation_reconciliation', 'A direct refund can record the approved external cash disposition');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000005","session_id":"99100000-0000-4000-8000-000000000015","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select throws_ok($$select public.admin_finance_refund_allocate(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-REPLACEMENT', 'Fixture authorization', 4500, 0, 25500, true)$$,
  '22023', 'refund allocation already recorded', 'Independent reconciliation cannot change the approved allocation');
savepoint interrupted_refund_reconciliation;
select public.admin_finance_refund_allocate(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-SECOND-ALLOCATION', 'Fixture authorization', 4500, 0, 25500, true);
rollback to interrupted_refund_reconciliation;
select is(public.admin_finance_refund_allocate(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-SECOND-ALLOCATION', 'Fixture authorization', 4500, 0, 25500, false)->>'state',
  'awaiting_allocation_reconciliation', 'An interrupted allocation remains pending');
select is(public.admin_finance_refund_allocate(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-SECOND-ALLOCATION', 'Fixture authorization', 4500, 0, 25500, true)->>'state',
  'posted', 'Independent reconciliation posts the approved QR adjustment');
select is(public.admin_finance_refund_allocate(current_setting('test.partial_refund_job')::uuid,
  'SYNTHETIC-SECOND-ALLOCATION', 'Fixture authorization', 4500, 0, 25500, true)->>'state',
  'posted', 'Replay returns the same posted allocation');
select is(public.admin_finance_refund_allocate('99500000-0000-4000-8000-000000000001',
  'SYNTHETIC-DIRECT-CUSTOMER', 'Fixture direct evidence with unchanged financial accounts', 0, 0, 0, true)->>'state',
  'posted', 'An independently verified direct cash disposition closes as an adjustment');
select throws_ok($$select public.admin_finance_refund_review(current_setting('test.partial_refund_job')::uuid,
  'Another instalment', p_amount => 1)$$, '22023', 'refund amount already recorded',
  'A later instalment cannot overwrite an existing verified refund');
reset role;
select is((select count(*) from nestscout_private.finance_refund_adjustments), 3::bigint,
  'Both approvals produce one adjustment each and preserve the earlier full refund');
select is((select direct_cash_minor from nestscout_private.finance_refund_adjustments where job_id='99500000-0000-4000-8000-000000000001'),
  100000::bigint, 'Direct return is tracked independently of enterprise cash');
select is((select outcome from nestscout_private.finance_refund_evidence where job_id=current_setting('test.partial_refund_job')::uuid),
  'manual_review', 'The original manual evidence disposition remains immutable');
select is((select count(*) from nestscout_private.finance_refund_allocation_cancellations
  where job_id=current_setting('test.partial_refund_job')::uuid), 1::bigint, 'The withdrawn proposal and its approval survive settlement');

set constraints all deferred;
select set_config('test.cash_review_job', public.finance_test_create_debt(199999)::text, true);
select set_config('test.cash_review_ref', (select reference::text from nestscout_private.finance_orders where job_id=current_setting('test.cash_review_job')::uuid), true);
set local role authenticated;
select public.finance_test_actor(1);
select throws_ok($$select public.finance_reconfirm_direct(current_setting('test.cash_review_job')::uuid,
  current_setting('test.cash_review_ref')::uuid, 200000)$$,
  '42501', 'cash review unavailable', 'An unrelated Customer cannot resolve another direct payment');
select public.finance_test_actor(4);
select is(public.finance_checkout_read(current_setting('test.cash_review_job')::uuid)->>'state', 'review', 'Original mismatched confirmation stays in review');
select throws_ok($$select public.finance_reconfirm_direct(current_setting('test.cash_review_job')::uuid,
  current_setting('test.cash_review_ref')::uuid, 199999)$$, '22023', 'reconfirmation amount does not match the order',
  'Review cannot change the approved payable amount');
select is(public.finance_reconfirm_direct(current_setting('test.cash_review_job')::uuid,
  current_setting('test.cash_review_ref')::uuid, 200000)->>'state', 'review', 'One fresh confirmation leaves the payment in review');
select is(public.finance_checkout_read(current_setting('test.cash_review_job')::uuid)->>'confirmed', 'true', 'Readback distinguishes the new confirmation from the original');
select public.finance_test_actor(7);
savepoint interrupted_cash_reconciliation;
select public.finance_reconfirm_direct(current_setting('test.cash_review_job')::uuid,
  current_setting('test.cash_review_ref')::uuid, 200000);
rollback to interrupted_cash_reconciliation;
select is(public.finance_checkout_read(current_setting('test.cash_review_job')::uuid)->>'state', 'review', 'An interrupted settlement leaves no committed paid state');
select is(public.finance_checkout_read(current_setting('test.cash_review_job')::uuid)->>'confirmed', 'false', 'An interrupted settlement leaves no committed second confirmation');
select is(public.finance_reconfirm_direct(current_setting('test.cash_review_job')::uuid,
  current_setting('test.cash_review_ref')::uuid, 200000)->>'state', 'settled', 'Matching confirmations from both participants settle the order');
select is(public.finance_reconfirm_direct(current_setting('test.cash_review_job')::uuid,
  current_setting('test.cash_review_ref')::uuid, 200000)->>'state', 'settled', 'Replaying a reviewed payment returns its existing journal result');
reset role;
set constraints all immediate;
select is((select count(*) from nestscout_private.finance_order_journal where job_id=current_setting('test.cash_review_job')::uuid),
  1::bigint, 'Financial reconstruction finds exactly one journal entry after review');
select is((select min(amount_minor) from nestscout_private.finance_direct_confirmations where job_id=current_setting('test.cash_review_job')::uuid),
  199999::bigint, 'Original mismatched evidence remains intact');
select is((select balance from nestscout_private.finance_worker_position('99100000-0000-4000-8000-000000000007')),
  (select sum(delta)::bigint from (
    select j.worker_delta_minor as delta from nestscout_private.finance_order_journal j join nestscout_private.finance_orders o using (job_id)
      where o.worker_id='99100000-0000-4000-8000-000000000007'
    union all select amount_minor from nestscout_private.finance_debt_repayment_journal where worker_id='99100000-0000-4000-8000-000000000007'
  ) entries), 'Signed Worker balance can be rebuilt independently from the cash and debt repayment postings');

select set_config('test.worker_prior_balance', (select balance::text from nestscout_private.finance_worker_position('99100000-0000-4000-8000-000000000002')), true);
update nestscout_private.finance_reward_points set posted_at =
  (nestscout_private.finance_business_month(statement_timestamp())::timestamp at time zone 'Asia/Ho_Chi_Minh') - interval '1 minute'
where worker_id='99100000-0000-4000-8000-000000000002';
update nestscout_private.finance_monthly_awards set cycle = (cycle - interval '1 month')::date
where worker_id='99100000-0000-4000-8000-000000000002';
set local role authenticated;
select public.finance_test_actor(2);
select is(public.finance_worker_rewards()->>'orders', '0', 'The current month starts with zero eligible orders after a prior-cycle fixture');
select is(public.finance_worker_rewards()->>'released', '0', 'Prior-cycle awards do not consume the current cycle cap');
select is(public.finance_worker_account()->>'balance', current_setting('test.worker_prior_balance'), 'Prior-cycle liabilities remain in the unified signed balance');
reset role;

set local role authenticated;
select public.finance_test_actor(4);
select public.finance_request_signature('99500000-0000-4000-8000-000000000005');
select public.sign_job_completion('99500000-0000-4000-8000-000000000005', '[[[10,20],[300,200],[640,120]]]');
set local role service_role;
select set_config('test.late_qr', public.finance_v2_open(
  '99500000-0000-4000-8000-000000000005', '99100000-0000-4000-8000-000000000004', 'enterprise_qr',
  public.finance_v2_checkout_basis('99500000-0000-4000-8000-000000000005', '99100000-0000-4000-8000-000000000004'),
  150000, 0)::text, true);
reset role;
update nestscout_private.finance_collection_intents set expires_at = statement_timestamp() - interval '1 second'
where job_id='99500000-0000-4000-8000-000000000005';
set local role service_role;
select is(public.finance_record_collection('99500000-0000-4000-8000-000000000005', '99100000-0000-4000-8000-000000000004',
  '99600000-0000-4000-8000-000000000011', (current_setting('test.late_qr')::jsonb->>'reference')::uuid,
  'finance-database-tests', 1000000, 'VND', true)->>'state', 'review', 'An exact late receipt does not automatically settle');
select is(public.finance_record_collection('99500000-0000-4000-8000-000000000004', '99100000-0000-4000-8000-000000000004',
  '99600000-0000-4000-8000-000000000012', (current_setting('test.review_qr')::jsonb->>'reference')::uuid,
  'finance-database-tests', 1000000, 'VND', true)->>'state', 'review', 'Conflicting evidence leaves the partial order in review');
select throws_ok($$select public.finance_record_collection('99500000-0000-4000-8000-000000000001',
  '99100000-0000-4000-8000-000000000001', '99600000-0000-4000-8000-000000000013',
  (current_setting('test.direct')::jsonb->>'reference')::uuid, 'finance-database-tests', 850100, 'VND', true)$$,
  '42501', 'synthetic collection unavailable', 'QR evidence cannot settle a direct order');
reset role;
set local role authenticated;
select public.finance_test_actor(4);
select throws_ok($$select public.admin_finance_collection_reviews()$$, '42501', 'synthetic finance administration required',
  'A Customer cannot view the Admin collection queue');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000006","session_id":"99100000-0000-4000-8000-000000000016","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select is(jsonb_array_length(public.admin_finance_collection_reviews()), 3, 'The Admin queue exposes late, partial and conflicting retained receipts');
select throws_ok($$select public.admin_finance_collection_review('99600000-0000-4000-8000-000000000002',
  'settle', 'Check partial receipt', false)$$, '22023', 'an unambiguous exact receipt is required',
  'A partial receipt cannot post a full payment');
select throws_ok($$select public.admin_finance_collection_review('99600000-0000-4000-8000-000000000012',
  'settle', 'Check conflicting receipt', false)$$, '22023', 'an unambiguous exact receipt is required',
  'An exact subsequent receipt remains ambiguous when other positive evidence exists');
select is(public.admin_finance_collection_review('99600000-0000-4000-8000-000000000002',
  'retain', 'Preserve partial evidence', false), 'awaiting_reconciliation', 'Partial evidence can be recorded for separate handling');
select is(public.admin_finance_collection_review('99600000-0000-4000-8000-000000000011',
  'settle', 'Independent synthetic receipt', false), 'awaiting_reconciliation', 'A complete late receipt can be proposed');
select throws_ok($$select public.admin_finance_collection_review('99600000-0000-4000-8000-000000000011',
  'settle', 'Independent synthetic receipt', true)$$, '42501', 'independent collection reconciliation required',
  'The checker cannot be the proposing Admin');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000005","session_id":"99100000-0000-4000-8000-000000000015","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select is(public.admin_finance_collection_review('99600000-0000-4000-8000-000000000002',
  'retain', 'Preserve partial evidence', true), 'retain', 'Independent review retains partial evidence without settlement');
select is(public.admin_finance_collection_review('99600000-0000-4000-8000-000000000011',
  'settle', 'Independent synthetic receipt', true), 'settle', 'Second Admin posts the exact late receipt');
select is(public.admin_finance_collection_review('99600000-0000-4000-8000-000000000011',
  'settle', 'Independent synthetic receipt', true), 'settle', 'Late receipt replay returns the posted result');
reset role;
select is((select sum(enterprise_cash_minor)::bigint from nestscout_private.finance_order_journal
  where job_id in ('99500000-0000-4000-8000-000000000004','99500000-0000-4000-8000-000000000005')),
  1000000::bigint, 'Only the independently reconciled late receipt reaches the journal');
set constraints all deferred;
select public.finance_test_create_debt(p_gross => 2000000, p_qr => true);
select public.finance_test_actor(7);
select set_config('test.before_direct_earnings', public.finance_worker_account()->>'earned', true);
select set_config('test.direct_a', public.finance_test_create_debt(1000000, p_gross => 1000000)::text, true);
select set_config('test.direct_b', public.finance_test_create_debt(1000000, p_gross => 1000000)::text, true);
select is((public.finance_worker_account()->>'earned')::bigint - current_setting('test.before_direct_earnings')::bigint,
  1700000::bigint, 'Both million-VND direct orders contribute 850000 each before refunds');
select ok((select balance - reserved - held > 0 from nestscout_private.finance_worker_position('99100000-0000-4000-8000-000000000007')),
  'Available balance covers both direct fees before refund');
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000005","session_id":"99100000-0000-4000-8000-000000000015","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select set_config('test.direct_a_refund', public.admin_finance_refund_review(current_setting('test.direct_a')::uuid, 'Direct partial cash A', p_amount => 100000)->>'reference', true);
select set_config('test.direct_b_refund', public.admin_finance_refund_review(current_setting('test.direct_b')::uuid, 'Direct partial cash B', p_amount => 100000)->>'reference', true);
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000006","session_id":"99100000-0000-4000-8000-000000000016","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select public.admin_finance_refund_review(current_setting('test.direct_a')::uuid, p_evidence =>
  'SYNTHETIC-REFUND-' || upper(current_setting('test.direct_a_refund')), p_amount => 100000);
select public.admin_finance_refund_review(current_setting('test.direct_b')::uuid, p_evidence =>
  'SYNTHETIC-REFUND-' || upper(current_setting('test.direct_b_refund')), p_amount => 100000);
select public.admin_finance_refund_allocate(current_setting('test.direct_a')::uuid, 'TEST-EARNINGS-A', 'Explicit commission reversal', 15000, 0, -15000, false);
select public.admin_finance_refund_allocate(current_setting('test.direct_b')::uuid, 'TEST-EARNINGS-B', 'Cash only, no account adjustment', 0, 0, 0, false);
select public.finance_test_actor(7);
select is((public.finance_worker_account()->>'earned')::bigint - current_setting('test.before_direct_earnings')::bigint,
  1700000::bigint, 'Unposted direct refund allocations do not change earnings');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000005","session_id":"99100000-0000-4000-8000-000000000015","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select public.admin_finance_refund_allocate(current_setting('test.direct_a')::uuid, 'TEST-EARNINGS-A', 'Explicit commission reversal', 15000, 0, -15000, true);
select public.finance_test_actor(7);
select is((public.finance_worker_account()->>'earned')::bigint - current_setting('test.before_direct_earnings')::bigint - 850000,
  765000::bigint, 'A: direct cash returned less explicitly reversed commission leaves 765000 earned');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000005","session_id":"99100000-0000-4000-8000-000000000015","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select public.admin_finance_refund_allocate(current_setting('test.direct_b')::uuid, 'TEST-EARNINGS-B', 'Cash only, no account adjustment', 0, 0, 0, true);
select public.finance_test_actor(7);
select is((public.finance_worker_account()->>'earned')::bigint - current_setting('test.before_direct_earnings')::bigint - 765000,
  750000::bigint, 'B: the full direct cash returned reduces earnings even without an account adjustment');
reset role;
select set_config('test.stale_direct_job', public.finance_test_create_debt(200000, true)::text, true);
select set_config('test.stale_direct_ref', (select reference::text from nestscout_private.finance_orders
  where job_id=current_setting('test.stale_direct_job')::uuid), true);
select set_config('test.historical_withdrawal_count', (select count(*)::text from nestscout_private.finance_withdrawal_requests), true);
select set_config('test.historical_balance', (select balance::text from nestscout_private.finance_worker_position('99100000-0000-4000-8000-000000000002')), true);
select throws_ok($$update auth.users set raw_app_meta_data = jsonb_build_object('test_run', 'other-finance-run')
  where id='99100000-0000-4000-8000-000000000002'$$, '42501', 'finance identity scope is immutable',
  'A Worker with posted credits and rewards cannot move to a second active run');
select throws_ok($$update auth.users set raw_app_meta_data = '{}' where id='99100000-0000-4000-8000-000000000002'$$,
  '42501', 'finance identity scope is immutable', 'Synthetic funds and reward liabilities cannot become commercial');
select throws_ok($$update auth.users set raw_app_meta_data = jsonb_build_object('test_run', 'other-finance-run')
  where id='99100000-0000-4000-8000-000000000003'$$, '42501', 'finance identity scope is immutable',
  'A referral participant cannot carry entitlements into a second run');
set local role authenticated;
select public.finance_test_actor(7);
select ok(public.finance_participant_capability('worker') is not null, 'Eligible scoped Worker receives active capability');
select public.finance_test_actor(4);
select ok(public.finance_participant_capability('worker') is null, 'Customer cannot receive Worker finance capability');
select ok(public.finance_participant_capability('customer') is not null, 'Scoped Customer receives active capability');
reset role;
update nestscout_private.finance_policy_versions set test_expires_at=clock_timestamp() where test_run='finance-database-tests';
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"99100000-0000-4000-8000-000000000005","session_id":"99100000-0000-4000-8000-000000000015","is_anonymous":false,"aal":"aal2","amr":[{"method":"password"}]}', true);
select is(public.finance_sandbox_access(), 'denied', 'An expired synthetic grant cannot authorize the Admin UI');
select throws_ok($$select public.admin_finance_sandbox_summary()$$, '42501', 'synthetic finance administration required',
  'An expired grant cannot see a combined summary of other synthetic runs');
select throws_ok($$select public.admin_finance_sandbox_withdrawals(current_setting('test.withdrawal')::uuid)$$,
  '42501', 'synthetic finance administration required', 'An expired grant cannot load a direct withdrawal link');
select throws_ok($$select public.admin_finance_sandbox_withdrawal_update(current_setting('test.withdrawal')::uuid,
  'processing', 'Attempt after expiry')$$, '42501', 'synthetic finance administration required',
  'An expired grant cannot update a previously opened withdrawal');
select public.finance_test_actor(7);
select throws_ok($$select public.finance_confirm_direct(current_setting('test.stale_direct_job')::uuid,
  current_setting('test.stale_direct_ref')::uuid, 200000)$$, '42501', 'checkout unavailable',
  'An expired run cannot record the second cash confirmation');
reset role;
select ok(public.finance_withdrawal_basis('99100000-0000-4000-8000-000000000002') is null,
  'Run B does not supply a new withdrawal basis for the expired Run A Worker');
select throws_ok($$select public.finance_request_withdrawal('99100000-0000-4000-8000-000000000002',
  '99100000-0000-4000-8000-000000000077', 850000, public.finance_withdrawal_basis('99100000-0000-4000-8000-000000000002'), true)$$,
  '40001', 'withdrawal changed; retry', 'Run A funds cannot create a new withdrawal hold under Run B');
select is((select count(*)::text from nestscout_private.finance_withdrawal_requests),
  current_setting('test.historical_withdrawal_count'), 'Denied scope changes and withdrawal requests add no hold');
select is((select balance::text from nestscout_private.finance_worker_position('99100000-0000-4000-8000-000000000002')),
  current_setting('test.historical_balance'), 'Expired run history and the original signed balance stay auditable');
select is((select count(*) from nestscout_private.finance_order_journal where job_id=current_setting('test.stale_direct_job')::uuid),
  0::bigint, 'Scope changes and expiration leave the original cash order and journal untouched');
select is((select reserved from nestscout_private.finance_worker_position('99100000-0000-4000-8000-000000000007')),
  0::bigint, 'An expired synthetic checkout cannot retain an active Worker reservation');
select throws_ok($$insert into nestscout_private.finance_order_journal
  (job_id, actor_id, commission_minor, promotion_minor, enterprise_cash_minor, worker_delta_minor)
  values (current_setting('test.stale_direct_job')::uuid, '99100000-0000-4000-8000-000000000007', 30000, 0, 0, -30000)$$,
  '42501', 'order posting scope unavailable', 'The journal enforces scope even at the shared posting boundary');
set constraints all immediate;

set constraints all deferred;
insert into auth.users (id, aud, role, email, email_confirmed_at, is_anonymous)
  select ('9a700000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', 'labour-' || n || '@example.invalid', now(), false
  from generate_series(1, 9) n;
insert into public.worker_access_grants (user_id) values ('9a700000-0000-4000-8000-000000000001'), ('9a700000-0000-4000-8000-000000000002');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values
  ('9a700000-0000-4000-8000-000000000001', 'local_fixture', true), ('9a700000-0000-4000-8000-000000000002', 'local_fixture', true);
insert into nestscout_private.admin_read_grants (user_id) values ('9a700000-0000-4000-8000-000000000009');
insert into nestscout_private.admin_access_identity (user_id, email) values ('9a700000-0000-4000-8000-000000000009', 'labour-9@example.invalid');
insert into auth.sessions (id, user_id, created_at, not_after)
  select ('9a700000-0000-4000-8000-00000000001' || n)::uuid, ('9a700000-0000-4000-8000-00000000000' || n)::uuid, now(), now() + interval '1 hour'
  from generate_series(1, 9) n;
select nestscout_private.grant_beta_operator('9a700000-0000-4000-8000-000000000009', 'labour rules fixture', 1);
update nestscout_private.operator_finance_policy set enabled = true, require_second_approver = false,
  approved_by = 'fixture', approved_reference = 'local-labour-fixture';

create function public.labour_actor(p_actor integer) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', '9a700000-0000-4000-8000-00000000000' || p_actor, 'role', 'authenticated',
    'is_anonymous', false, 'aal', 'aal2', 'amr', '[{"method":"password"}]'::jsonb,
    'session_id', '9a700000-0000-4000-8000-00000000001' || p_actor)::text, true);
$$;
create function public.labour_job(p_worker integer, p_customer integer, p_labour bigint, p_materials bigint default 0, p_evidenced boolean default true, p_auto boolean default false)
returns uuid language plpgsql as $$
declare
  v_customer uuid := ('9a700000-0000-4000-8000-00000000000' || p_customer)::uuid;
  v_worker uuid := ('9a700000-0000-4000-8000-00000000000' || p_worker)::uuid;
  v_request uuid;
  v_quote uuid;
  v_invitation uuid;
  v_job uuid;
  v_scope uuid;
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.service_requests (owner_id, submission_key, description, location, service_id)
    values (v_customer, gen_random_uuid(), 'Labour rules fixture', 'Fixture location', 'water') returning id into v_request;
  insert into public.service_quotes (request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
    values (v_request, 1, 'Fixture quote', p_labour, 'VND', clock_timestamp() + interval '1 day', clock_timestamp(), v_customer) returning id into v_quote;
  insert into public.service_invitations (request_id, quote_id, worker_id, expires_at)
    values (v_request, v_quote, v_worker, clock_timestamp() + interval '1 hour') returning id into v_invitation;
  insert into public.service_jobs (request_id, quote_id, invitation_id, worker_id, stage, created_at)
    values (v_request, v_quote, v_invitation, v_worker, 'arrived', clock_timestamp()) returning id into v_job;
  if p_materials > 0 then
    perform public.labour_actor(p_worker);
    v_scope := public.propose_itemized_scope(v_job, 1, gen_random_uuid(), 'Itemized work', p_labour,
      jsonb_build_array(jsonb_build_object('name', 'Pump', 'quantity', 1, 'unit_price', p_materials)), 'Materials on site');
    perform public.labour_actor(p_customer);
    perform public.decide_service_scope(v_scope, 2, 1, 'approved');
    if p_evidenced then
      update public.service_scope_materials set receipt_path = 'fixture/' || v_scope, receipt_attached_at = now() where scope_change_id = v_scope;
    end if;
  end if;
  if p_auto then
    update public.service_jobs set stage = 'submitted' where id = v_job;
    insert into public.service_submissions (job_id, submitted_by, submission_key, submitted_from_version, evidence, review_due_at)
      values (v_job, v_worker, gen_random_uuid(), 1, 'Finished', clock_timestamp() - interval '1 minute');
    perform nestscout_private.sweep_submitted_work();
    return v_job;
  end if;
  update public.service_jobs set stage = 'completed' where id = v_job;
  insert into public.service_job_events (job_id, actor_id, event, version) values (v_job, v_customer, 'accepted', 9);
  perform public.labour_actor(p_customer);
  perform public.finance_request_signature(v_job);
  perform public.sign_job_completion(v_job, '[[[10,20],[300,200],[640,120]]]');
  return v_job;
end;
$$;
create function public.labour_open(p_job uuid, p_commission bigint, p_discount bigint, p_method text default 'direct') returns jsonb language sql as $$
  select public.finance_v2_open(p_job, r.owner_id, p_method, public.finance_v2_checkout_basis(p_job, r.owner_id), p_commission, p_discount)
  from public.service_jobs j join public.service_requests r on r.id = j.request_id where j.id = p_job;
$$;
create function public.labour_settle(p_worker integer, p_customer integer, p_job uuid) returns jsonb language plpgsql as $$
declare
  v_order nestscout_private.finance_orders%rowtype;
begin
  select * into strict v_order from nestscout_private.finance_orders where job_id = p_job;
  perform public.labour_actor(p_customer);
  perform public.finance_confirm_direct(p_job, v_order.reference, v_order.payable_minor);
  perform public.labour_actor(p_worker);
  return public.finance_confirm_direct(p_job, v_order.reference, v_order.payable_minor);
end;
$$;

select throws_ok($$insert into nestscout_private.finance_policy_versions (policy_revision, direct_debt_limit, direct_debt_warning_minor, approval_reference)
  values (2, 500000, 400000, 'real revision two')$$, '23514', null, 'The synthetic policy still cannot serve real accounts');
select throws_ok($$insert into nestscout_private.finance_policy_versions (policy_revision, direct_debt_limit, direct_debt_warning_minor, approval_reference)
  values (3, 400000, 500000, 'warning above limit')$$, '23514', null, 'The debt warning cannot sit above the limit');
insert into nestscout_private.finance_policy_versions (policy_revision, direct_debt_limit, direct_debt_warning_minor, referral_enabled, approval_reference)
  values (3, 500000, 400000, true, 'labour rules fixture');
select set_config('test.labour_policy', max(version)::text, true) from nestscout_private.finance_policy_versions;

select public.labour_actor(4);
select set_config('test.labour_code', public.finance_referral() ->> 'code', true);
select public.labour_actor(3);
select is(public.finance_referral(current_setting('test.labour_code')) ->> 'claimed', 'true', 'A new Customer uses an invitation code');

select set_config('test.labour_new', public.labour_job(1, 3, 600000, 400000)::text, true);
select throws_ok($$select public.labour_open(current_setting('test.labour_new')::uuid, 90000, 149900)$$, '22023', 'promotion terms changed',
  'A promotion is never taken from materials');
select throws_ok($$select public.labour_open(current_setting('test.labour_new')::uuid, 150000, 89940)$$, '23514', null,
  'Commission is never taken from evidenced materials');
select throws_ok($$select public.labour_open(current_setting('test.labour_new')::uuid, 90000, 89940, 'enterprise_qr')$$, '22023',
  'business payment unavailable', 'A real order cannot use the synthetic QR');
select is(public.finance_checkout_read(current_setting('test.labour_new')::uuid),
  '{"state":"ready","gross":"1000000","synthetic_qr":false,"revision":3,"auto_accepted":false,"labour":"600000","materials":"400000"}'::jsonb,
  'The Customer sees labour and materials before paying');
select ok(not has_function_privilege('authenticated', 'public.finance_checkout_preview(uuid,uuid)', 'execute')
  and not has_function_privilege('anon', 'public.finance_checkout_preview(uuid,uuid)', 'execute'),
  'A client cannot supply the preview actor directly');
select set_config('test.position_source', pg_get_functiondef('nestscout_private.finance_worker_position(uuid)'::regprocedure), true);
create or replace function nestscout_private.finance_worker_position(p_worker uuid)
returns table(balance bigint, reserved bigint, held bigint)
language plpgsql stable set search_path = '' as $$
begin
  raise exception using errcode = '57014', message = 'worker ledger timed out';
end;
$$;
set local role service_role;
select is(public.finance_checkout_preview(current_setting('test.labour_new')::uuid, auth.uid()),
  '{"revision":3,"gross":"1000000","materials":"400000","evidenced":"400000","promotion":1}'::jsonb,
  'A ledger timeout cannot block pricing or expose private financial and referral details');
select is(public.finance_checkout_preview(current_setting('test.labour_new')::uuid, '9a700000-0000-4000-8000-000000000001'),
  null::jsonb, 'The assigned Worker cannot request Customer pricing');
reset role;
do $$ begin execute current_setting('test.position_source'); end; $$;
select set_config('test.labour_new_order', public.labour_open(current_setting('test.labour_new')::uuid, 90000, 89940)::text, true);
select is(public.finance_checkout_preview(current_setting('test.labour_new')::uuid, auth.uid()), null::jsonb,
  'A concurrent checkout closes the preview');
select results_eq($$select o ->> 'payable', o ->> 'discount', o ->> 'promotion_bps' from (select current_setting('test.labour_new_order')::jsonb o) x$$,
  $$values ('910060', '89940', '1499')$$, 'A new Customer saves 14.99 percent of labour');
select is(current_setting('test.labour_new_order')::jsonb -> 'receipt',
  '{"labour":"600000","materials":"400000","reduction":null,"commission":null,"commission_base":null,
    "lines":[{"name":"Pump","quantity":1,"unit_price":"400000","amount":"400000","evidenced":true}]}'::jsonb,
  'The Customer receipt itemizes the order without the platform commission');
select is(public.labour_settle(1, 3, current_setting('test.labour_new')::uuid) -> 'receipt' ->> 'commission', '90000', 'The Worker receipt shows the commission');
select is((select amount_minor from nestscout_private.finance_debt_obligations where job_id = current_setting('test.labour_new')::uuid), 60::bigint,
  'A referred first order leaves the Worker owing 60');

select set_config('test.labour_inviter', public.labour_job(1, 4, 600000, 400000)::text, true);
select is(public.labour_open(current_setting('test.labour_inviter')::uuid, 90000, 60000) ->> 'payable', '940000', 'The inviting Customer saves 10 percent of labour once');
select is((public.labour_settle(1, 4, current_setting('test.labour_inviter')::uuid) ->> 'state'), 'settled', 'The inviter order settles in cash');
select set_config('test.labour_plain', public.labour_job(1, 5, 600000, 400000)::text, true);
select is(public.labour_open(current_setting('test.labour_plain')::uuid, 90000, 0) ->> 'payable', '1000000', 'An ordinary Customer pays the agreed price');
select public.labour_settle(1, 5, current_setting('test.labour_plain')::uuid);
select set_config('test.labour_unproven', public.labour_job(1, 5, 600000, 400000, false)::text, true);
select throws_ok($$select public.labour_open(current_setting('test.labour_unproven')::uuid, 90000, 0)$$, '23514', null,
  'Materials without a receipt cannot lower the commission');
select is(public.labour_open(current_setting('test.labour_unproven')::uuid, 150000, 0) ->> 'payable', '1000000',
  'Missing receipts change the commission, not the Customer price');
select public.labour_settle(1, 5, current_setting('test.labour_unproven')::uuid);
select results_eq($$select o.job_id, d.amount_minor from nestscout_private.finance_debt_obligations d join nestscout_private.finance_orders o using (job_id)
  where o.policy_version = current_setting('test.labour_policy')::bigint and d.amount_minor > 60 order by d.amount_minor$$,
  $$values (current_setting('test.labour_inviter')::uuid, 30000::bigint), (current_setting('test.labour_plain')::uuid, 90000::bigint),
    (current_setting('test.labour_unproven')::uuid, 150000::bigint)$$, 'Each order leaves exactly its retained commission as debt');
select set_config('test.labour_small', public.labour_job(1, 5, 300000, 199999, false)::text, true);
select is(public.labour_open(current_setting('test.labour_small')::uuid, 45000, 0) ->> 'payable', '499999', 'Materials under 200000 need no receipt');
select public.labour_settle(1, 5, current_setting('test.labour_small')::uuid);

select set_config('test.labour_fifth', public.labour_job(1, 6, 600000)::text, true);
select public.labour_open(current_setting('test.labour_fifth')::uuid, 90000, 0);
select public.labour_settle(1, 6, current_setting('test.labour_fifth')::uuid);
select results_eq($$select -balance, (select count(*) from public.notifications where recipient_id = '9a700000-0000-4000-8000-000000000001' and kind = 'debt_notice')
  from nestscout_private.finance_worker_position('9a700000-0000-4000-8000-000000000001')$$, $$values (305060::bigint, 0::bigint)$$,
  'The first milestone keeps the debt below the warning level and sends no notice');
select set_config('test.labour_warning', public.labour_job(1, 6, 800000)::text, true);
select public.labour_open(current_setting('test.labour_warning')::uuid, 120000, 0);
select public.labour_settle(1, 6, current_setting('test.labour_warning')::uuid);
select set_config('test.labour_over', public.labour_job(1, 7, 700000)::text, true);
select public.labour_open(current_setting('test.labour_over')::uuid, 105000, 0);
select public.labour_settle(1, 7, current_setting('test.labour_over')::uuid);
select results_eq($$select title, substring(body from 'đang nợ NestScout ([0-9.]+đ)') from public.notifications
  where recipient_id = '9a700000-0000-4000-8000-000000000001' and kind = 'debt_notice' order by title collate "C"$$,
  $$select * from (values ('Bạn sắp chạm mức nợ tối đa'::text, '425.060đ'::text), ('Bạn đang nợ quá mức cho phép', '530.060đ')) x(title, debt) order by title collate "C"$$,
  'Crossing the warning and then the limit each send one notice with the exact debt');
select public.labour_actor(1);
select results_eq($$select a ->> 'debt', a ->> 'debt_limit', a ->> 'debt_warning', a ->> 'debt_repayment_available' from (select public.finance_worker_account() a) x$$,
  $$values ('530060', '500000', 'true', 'false')$$, 'The Worker account shows the debt while business payment is off');
update nestscout_private.finance_debt_obligations set incurred_at = now() - interval '40 days' where worker_id = '9a700000-0000-4000-8000-000000000001';
select is(nestscout_private.remind_overdue_debts(), 1, 'Overdue debts send one reminder per Worker');
select is(nestscout_private.remind_overdue_debts(), 0, 'The same overdue debt is not announced again');
select set_config('test.labour_blocked', public.labour_job(1, 7, 200000)::text, true);
select is(public.labour_open(current_setting('test.labour_blocked')::uuid, 30000, 0) ->> 'state', 'awaiting_payment',
  'An overdue Worker above the limit still takes cash orders');

select public.labour_actor(9);
select is((select jsonb_agg(d - 'due_on') from jsonb_array_elements(public.admin_finance_summary(false) -> 'debtors') d),
  '[{"worker":"9a700000-0000-4000-8000-000000000001","name":null,"debt":"530060","over_limit":true}]'::jsonb, 'Admin sees the Worker above the debt limit');

set local role service_role;
select ok(public.finance_open_debt_repayment('9a700000-0000-4000-8000-000000000001') is null, 'No repayment opens before a business account exists');
reset role;
select throws_ok($$update nestscout_private.finance_business_payee set enabled = true$$, '23514', null, 'Business payment cannot open without account details');
update nestscout_private.finance_business_payee set enabled = true, bank_bin = '000001', bank_name = 'Fixture Bank', account_number = '000000000009',
  account_holder = 'NESTSCOUT FIXTURE', approval_reference = 'local payee fixture';
set local role service_role;
select set_config('test.labour_repayment', public.finance_open_debt_repayment('9a700000-0000-4000-8000-000000000001')::text, true);
reset role;
select results_eq($$select r ->> 'amount', r -> 'transfer' ->> 'account_number', r -> 'transfer' ->> 'memo' ~ '^NS[0-9A-F]{20}$'
  from (select current_setting('test.labour_repayment')::jsonb r) x$$, $$values ('530060', '000000000009', true)$$,
  'The Worker gets the business account, exact amount and a unique memo');
set local role authenticated;
select public.labour_actor(1);
select throws_ok($$select public.admin_finance_confirm_debt_collection((current_setting('test.labour_repayment')::jsonb ->> 'reference')::uuid, 530060, 'BANK-0001')$$,
  '42501', 'finance reconciliation access required', 'A Worker cannot confirm their own repayment');
select public.labour_actor(9);
select is(public.admin_finance_debt_collections() -> 0 ->> 'amount', '530060', 'Admin sees the repayment to match against the bank');
select throws_ok($$select public.admin_finance_confirm_debt_collection((current_setting('test.labour_repayment')::jsonb ->> 'reference')::uuid, 530000, 'BANK-0001')$$,
  '22023', 'transfer does not match the requested amount', 'A different amount never clears the debt');
select is(public.admin_finance_confirm_debt_collection((current_setting('test.labour_repayment')::jsonb ->> 'reference')::uuid, 530060, 'BANK-0001') ->> 'state',
  'settled', 'A matching bank receipt settles the repayment');
select is(public.admin_finance_confirm_debt_collection((current_setting('test.labour_repayment')::jsonb ->> 'reference')::uuid, 530060, 'BANK-0001') ->> 'state',
  'settled', 'Repeating the confirmation posts nothing new');
reset role;
select is((select balance from nestscout_private.finance_worker_position('9a700000-0000-4000-8000-000000000001')), 0::bigint, 'The repayment clears the balance exactly');
select is((select count(*) from nestscout_private.finance_open_debts('9a700000-0000-4000-8000-000000000001')), 0::bigint, 'No repaid debt stays open');

select set_config('test.labour_refund', public.labour_job(2, 5, 600000, 400000)::text, true);
select public.labour_open(current_setting('test.labour_refund')::uuid, 90000, 0);
select public.labour_settle(2, 5, current_setting('test.labour_refund')::uuid);
set local role authenticated;
select public.labour_actor(2);
select throws_ok($$select public.admin_finance_cash_refund_basis(current_setting('test.labour_refund')::uuid)$$, '42501',
  'finance reconciliation access required', 'A Worker cannot read refund terms');
select public.labour_actor(9);
select is(public.admin_finance_cash_refund_basis(current_setting('test.labour_refund')::uuid),
  '{"commission":"90000","discount":"0","labour":"600000","payable":"1000000"}'::jsonb, 'The operator reads the settled terms');
reset role;
set local role service_role;
select throws_ok($$select public.finance_post_cash_refund('9a700000-0000-4000-8000-000000000002', current_setting('test.labour_refund')::uuid, 200000, 200000, 30000, 'Refund fixture')$$,
  '42501', 'cash refund unavailable', 'The Worker cannot post a refund');
select throws_ok($$select public.finance_post_cash_refund('9a700000-0000-4000-8000-000000000009', current_setting('test.labour_refund')::uuid, 200000, 200000, 90000, 'Refund fixture')$$,
  '22023', 'refund terms do not match the order', 'A partial refund cannot return the whole commission');
select throws_ok($$select public.finance_post_cash_refund('9a700000-0000-4000-8000-000000000009', current_setting('test.labour_refund')::uuid, 100000, 200000, 30000, 'Refund fixture')$$,
  '22023', 'refund terms do not match the order', 'Refunded labour cannot exceed the money returned');
select is(public.finance_post_cash_refund('9a700000-0000-4000-8000-000000000009', current_setting('test.labour_refund')::uuid, 200000, 200000, 30000, 'Refund fixture'),
  '{"refund":"200000","returned":"30000"}'::jsonb, 'Refunding a third of labour returns a third of the commission');
select is(public.finance_post_cash_refund('9a700000-0000-4000-8000-000000000009', current_setting('test.labour_refund')::uuid, 200000, 200000, 30000, 'Refund fixture'),
  '{"refund":"200000","returned":"30000"}'::jsonb, 'Repeating the refund posts nothing new');
reset role;
select results_eq($$select balance, (select sum(outstanding)::bigint from nestscout_private.finance_open_debts('9a700000-0000-4000-8000-000000000002'))
  from nestscout_private.finance_worker_position('9a700000-0000-4000-8000-000000000002')$$, $$values (-60000::bigint, 60000::bigint)$$,
  'The returned commission lowers both the balance and the open debt');

select set_config('test.labour_repeat', string_agg(public.labour_job(2, 8, 150000)::text, ',' order by n), true) from generate_series(1, 3) n;
select set_config('test.labour_below', public.labour_job(2, 7, 149999, 199000)::text, true);
select set_config('test.labour_case', public.labour_job(2, 6, 150000)::text, true);
do $$
declare
  v_job uuid;
begin
  for v_job in select x::uuid from unnest(string_to_array(current_setting('test.labour_repeat'), ',')) x loop
    perform public.labour_open(v_job, 22500, 0);
    perform public.labour_settle(2, 8, v_job);
  end loop;
  perform public.labour_open(current_setting('test.labour_below')::uuid, 22500, 0);
  perform public.labour_settle(2, 7, current_setting('test.labour_below')::uuid);
  perform public.labour_open(current_setting('test.labour_case')::uuid, 22500, 0);
  perform public.labour_settle(2, 6, current_setting('test.labour_case')::uuid);
end;
$$;
select public.labour_actor(2);
select is(public.finance_worker_rewards() ->> 'orders', '3', 'Rewards count two orders per Customer and only labour from 150000');
insert into public.service_cases (job_id, kind, opened_by, operation_key, reason)
  values (current_setting('test.labour_case')::uuid, 'aftercare', '9a700000-0000-4000-8000-000000000006', gen_random_uuid(), 'Warranty fixture');
select is(public.finance_worker_rewards() ->> 'orders', '3', 'A warranty request alone does not remove an order from the reward');
select set_config('test.labour_award', string_agg(public.labour_job(2, 3, 150000)::text, ',' order by n), true) from generate_series(1, 2) n;
select set_config('test.labour_before', (-balance)::text, true) from nestscout_private.finance_worker_position('9a700000-0000-4000-8000-000000000002');
do $$
declare
  v_job uuid;
begin
  for v_job in select x::uuid from unnest(string_to_array(current_setting('test.labour_award'), ',')) x loop
    perform public.labour_open(v_job, 22500, 0);
    perform public.labour_settle(2, 3, v_job);
  end loop;
end;
$$;
select results_eq($$select milestone, amount_minor from nestscout_private.finance_monthly_awards where worker_id = '9a700000-0000-4000-8000-000000000002'$$,
  $$values (5, 100000::bigint)$$, 'The fifth counted order earns the first milestone');
select results_eq($$select -balance, (select sum(outstanding)::bigint from nestscout_private.finance_open_debts('9a700000-0000-4000-8000-000000000002'))
  from nestscout_private.finance_worker_position('9a700000-0000-4000-8000-000000000002')$$,
  $$select x, x from (select current_setting('test.labour_before')::bigint + 45000 - 100000 as x) y$$, 'A reward pays down the open debt before anything else');

select set_config('test.labour_dispute', public.labour_job(2, 5, 600000, 400000)::text, true);
delete from nestscout_private.job_signoffs where job_id = current_setting('test.labour_dispute')::uuid;
update public.service_job_events set actor_id = '9a700000-0000-4000-8000-000000000009'
  where job_id = current_setting('test.labour_dispute')::uuid and event = 'accepted';
select ok(nestscout_private.finance_source(current_setting('test.labour_dispute')::uuid) is null, 'An acceptance without a resolved dispute stays unpayable');
insert into public.service_submissions (id, job_id, submitted_by, submission_key, submitted_from_version, evidence)
  values ('9a700000-0000-4000-8000-000000000098', current_setting('test.labour_dispute')::uuid, '9a700000-0000-4000-8000-000000000002', gen_random_uuid(), 8, 'Finished');
insert into public.service_cases (id, job_id, submission_id, kind, opened_by, operation_key, reason)
  values ('9a700000-0000-4000-8000-000000000099', current_setting('test.labour_dispute')::uuid, '9a700000-0000-4000-8000-000000000098', 'dispute', '9a700000-0000-4000-8000-000000000005', gen_random_uuid(), 'Dispute fixture');
insert into nestscout_private.service_case_resolutions (case_id, resolved_by, outcome, note, resolution_key, adjustment_minor)
  values ('9a700000-0000-4000-8000-000000000099', '9a700000-0000-4000-8000-000000000009', 'accepted', 'Reduced', gen_random_uuid(), 100000);
insert into nestscout_private.service_job_adjustments (job_id, case_id, reduction_minor)
  values (current_setting('test.labour_dispute')::uuid, '9a700000-0000-4000-8000-000000000099', 100000);
select results_eq($$select gross_minor, materials_minor, evidenced_minor from nestscout_private.finance_source(current_setting('test.labour_dispute')::uuid)$$,
  $$values (900000::bigint, 400000::bigint, 400000::bigint)$$, 'A dispute reduction comes off labour and becomes payable');
select public.labour_actor(5);
select public.finance_request_signature(current_setting('test.labour_dispute')::uuid);
select public.sign_job_completion(current_setting('test.labour_dispute')::uuid, '[[[10,20],[300,200],[640,120]]]');
select results_eq($$select o ->> 'payable', o -> 'receipt' ->> 'labour', o -> 'receipt' ->> 'reduction'
  from (select public.labour_open(current_setting('test.labour_dispute')::uuid, 75000, 0) o) x$$, $$values ('900000', '500000', '100000')$$,
  'The receipt shows the reduced labour and the reduction');
select public.labour_actor(2);
select throws_ok(format('select public.attach_material_receipt(%L, ''{1}'', ''x'')', (select id from public.service_scope_changes
  where job_id = current_setting('test.labour_dispute')::uuid)), '22023', 'checkout already opened', 'Receipts are fixed once the checkout opens');

select set_config('test.labour_auto', public.labour_job(2, 6, 600000, 400000, true, true)::text, true);
select set_config('test.labour_manual', public.labour_job(2, 7, 300000)::text, true);
create function public.labour_worker_open(p_job uuid, p_worker integer, p_commission bigint, p_method text default 'direct') returns jsonb language sql as $$
  select public.finance_v2_open(p_job, ('9a700000-0000-4000-8000-00000000000' || p_worker)::uuid, p_method,
    public.finance_v2_checkout_basis(p_job, ('9a700000-0000-4000-8000-00000000000' || p_worker)::uuid), p_commission, 0);
$$;
select public.labour_actor(2);
select results_eq($$select r ->> 'state', r ->> 'auto_accepted', r ->> 'labour' from (select public.finance_checkout_read(current_setting('test.labour_auto')::uuid) r) x$$,
  $$values ('ready', 'true', '600000')$$, 'The Worker can record cash for work accepted automatically');
select is(public.finance_checkout_read(current_setting('test.labour_manual')::uuid) ->> 'state', 'unavailable', 'The Worker cannot open a checkout the Customer accepted');
select throws_ok($$select public.labour_worker_open(current_setting('test.labour_manual')::uuid, 2, 45000)$$, '42501', 'checkout unavailable', 'Only automatic acceptance lets a Worker open the checkout');
select throws_ok($$select public.labour_worker_open(current_setting('test.labour_auto')::uuid, 1, 90000)$$, '42501', 'checkout unavailable', 'Another Worker cannot open it');
select throws_ok($$select public.labour_worker_open(current_setting('test.labour_auto')::uuid, 2, 90000, 'enterprise_qr')$$, '22023', 'unsupported method', 'A Worker records cash only');
select set_config('test.labour_auto_order', public.labour_worker_open(current_setting('test.labour_auto')::uuid, 2, 90000)::text, true);
select results_eq($$select o ->> 'payable', o ->> 'auto_accepted' from (select current_setting('test.labour_auto_order')::jsonb o) x$$, $$values ('1000000', 'true')$$,
  'The cash order keeps the agreed total');
select is(public.finance_confirm_direct(current_setting('test.labour_auto')::uuid, (current_setting('test.labour_auto_order')::jsonb ->> 'reference')::uuid, 1000000) ->> 'state',
  'settled', 'The Worker confirmation settles work accepted automatically');
select results_eq($$select commission_minor, worker_delta_minor from nestscout_private.finance_order_journal where job_id = current_setting('test.labour_auto')::uuid$$,
  $$values (90000::bigint, -90000::bigint)$$, 'The commission is recorded once');

select ok(current_setting('test.labour_auto')::uuid in (select job_id from nestscout_private.finance_rewardable_orders('9a700000-0000-4000-8000-000000000002',
  nestscout_private.finance_business_month(now()))), 'The settled order counts toward the monthly reward');
insert into public.service_cases (id, job_id, kind, opened_by, operation_key, reason)
  values ('9a700000-0000-4000-8000-000000000097', current_setting('test.labour_auto')::uuid, 'aftercare', '9a700000-0000-4000-8000-000000000006', gen_random_uuid(), 'Leak');
select ok(current_setting('test.labour_auto')::uuid in (select job_id from nestscout_private.finance_rewardable_orders('9a700000-0000-4000-8000-000000000002',
  nestscout_private.finance_business_month(now()))), 'An open warranty request does not remove the reward');
insert into nestscout_private.service_case_resolutions (case_id, resolved_by, outcome, note, resolution_key, worker_fault)
  values ('9a700000-0000-4000-8000-000000000097', '9a700000-0000-4000-8000-000000000009', 'resolved', 'Poor joint', gen_random_uuid(), true);
select ok(current_setting('test.labour_auto')::uuid not in (select job_id from nestscout_private.finance_rewardable_orders('9a700000-0000-4000-8000-000000000002',
  nestscout_private.finance_business_month(now()))), 'A workmanship fault removes the reward');
select set_config('test.labour_unreceipted', public.labour_job(2, 4, 100000, 400000, false)::text, true);
select public.labour_open(current_setting('test.labour_unreceipted')::uuid, 75000, 0);
select public.labour_settle(2, 4, current_setting('test.labour_unreceipted')::uuid);
select ok(current_setting('test.labour_unreceipted')::uuid in (select job_id from nestscout_private.finance_rewardable_orders('9a700000-0000-4000-8000-000000000002',
  nestscout_private.finance_business_month(now()))), 'Materials without receipts count as labour toward the monthly reward');
set constraints all immediate;

select * from finish();
rollback;
