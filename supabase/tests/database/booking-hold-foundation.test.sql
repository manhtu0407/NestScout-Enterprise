begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('95000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated'),
  ('95000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated'),
  ('95000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated'),
  ('95000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated');

insert into public.worker_access_grants (user_id) values
  ('95000000-0000-4000-8000-000000000002'),
  ('95000000-0000-4000-8000-000000000003');

insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values
  ('95000000-0000-4000-8000-000000000002', 'local_fixture', true),
  ('95000000-0000-4000-8000-000000000003', 'local_fixture', true);

insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs) values
  ('95000000-0000-4000-8000-000000000002', 'Worker Alpha', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true),
  ('95000000-0000-4000-8000-000000000003', 'Worker Beta', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true);

insert into public.service_requests (id, owner_id, submission_key, description, location, service_id) values
  ('95100000-0000-4000-8000-000000000001', '95000000-0000-4000-8000-000000000001', '95200000-0000-4000-8000-000000000001', 'Replace a broken switch', 'Quận 1', 'electric');

insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by) values
  ('95300000-0000-4000-8000-000000000001', '95100000-0000-4000-8000-000000000001', 1, 'Service inspection', 250000, 'VND', now() + interval '1 day', now(), '95000000-0000-4000-8000-000000000001');

insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at) values
  ('95400000-0000-4000-8000-000000000001', '95100000-0000-4000-8000-000000000001', '95300000-0000-4000-8000-000000000001', '95000000-0000-4000-8000-000000000002', now() + interval '30 minutes'),
  ('95400000-0000-4000-8000-000000000002', '95100000-0000-4000-8000-000000000001', '95300000-0000-4000-8000-000000000001', '95000000-0000-4000-8000-000000000003', now() + interval '30 minutes');

select is((select enabled from nestscout_private.booking_v3_settings), false, 'V3 gate is OFF after migration');
select ok(not has_table_privilege('authenticated', 'nestscout_private.booking_v3_settings', 'select'), 'Clients cannot read booking settings');
select set_config('test.sent_reference', (select order_reference from public.service_requests where id = '95100000-0000-4000-8000-000000000001'), true);
select matches(current_setting('test.sent_reference'), '^NS(-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$', 'A request carries its order reference from the moment it is sent');
select throws_ok($$update public.service_requests set order_reference = null where id = '95100000-0000-4000-8000-000000000001'$$,
  '23514', 'order reference cannot change', 'The reference given at submission cannot be cleared');
select ok(not has_column_privilege('authenticated', 'public.service_requests', 'order_reference', 'insert, update'), 'Clients cannot choose their own order reference');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select order_reference from public.service_requests where id = '95100000-0000-4000-8000-000000000001'), current_setting('test.sent_reference'), 'The Customer who sent the request reads its reference');
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select is_empty($$select order_reference from public.service_requests where order_reference = current_setting('test.sent_reference')$$, 'Another person cannot look a request up by its reference');
reset role;
select ok(not has_table_privilege('authenticated', 'public.service_booking_holds', 'insert'), 'Clients cannot insert holds directly');
select ok(not has_table_privilege('authenticated', 'public.service_booking_holds', 'update'), 'Clients cannot mark a hold confirmed');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select public.create_booking_hold('95400000-0000-4000-8000-000000000001', '95300000-0000-4000-8000-000000000001', 1, gen_random_uuid())$$,
  '22023', 'booking V3 unavailable', 'No Worker hold while feature is disabled');

reset role;
update nestscout_private.booking_v3_settings set enabled = true;
select is(nestscout_private.auto_accept_invitation('95400000-0000-4000-8000-000000000001'), null::uuid,
  'V3 prevents Worker auto-accept from skipping the deposit hold');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select set_config('test.hold_alpha', public.create_booking_hold(
  '95400000-0000-4000-8000-000000000001', '95300000-0000-4000-8000-000000000001', 1,
  '95500000-0000-4000-8000-000000000001')::text, true);

select is(public.create_booking_hold(
  '95400000-0000-4000-8000-000000000001', '95300000-0000-4000-8000-000000000001', 1,
  '95500000-0000-4000-8000-000000000001')::text, current_setting('test.hold_alpha'), 'A duplicate exact Worker request is idempotent');
reset role;
select set_config('test.req_alpha', (select request_id::text from public.service_booking_holds where id = current_setting('test.hold_alpha')::uuid), true);
select set_config('test.owner_alpha', (select owner_id::text from public.service_booking_holds where id = current_setting('test.hold_alpha')::uuid), true);
set local role authenticated;
select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', current_setting('test.owner_alpha')), true);
select throws_ok($$select public.set_request_preferred_visit(current_setting('test.req_alpha')::uuid, now() + interval '2 days')$$, '22023', 'step unavailable',
  'The visit time cannot be changed while a live hold reserves it');
reset role;
savepoint ended_hold;
update public.service_booking_holds set state = 'expired', resolved_at = clock_timestamp() where id = current_setting('test.hold_alpha')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', current_setting('test.owner_alpha')), true);
select lives_ok($$select public.set_request_preferred_visit(current_setting('test.req_alpha')::uuid, now() + interval '2 days')$$,
  'The visit time can be changed again once the hold has ended');
reset role;
rollback to savepoint ended_hold;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

select throws_ok($$select public.create_booking_hold(
  '95400000-0000-4000-8000-000000000001', '95300000-0000-4000-8000-000000000001', 2,
  '95500000-0000-4000-8000-000000000001')$$,
  '22023', 'hold key conflict', 'Reusing the key with different quote version is rejected');

select throws_ok($$select public.accept_service_invitation(
  '95400000-0000-4000-8000-000000000001', '95300000-0000-4000-8000-000000000001', 1)$$,
  '22023', 'booking deposit not verified', 'Legacy direct accept cannot bypass the deposit barrier while V3 is ON');

select is((select count(*)::integer from public.service_booking_holds), 1, 'Worker can read exactly their own hold');

select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select public.create_booking_hold(
  '95400000-0000-4000-8000-000000000002', '95300000-0000-4000-8000-000000000001', 1,
  '95500000-0000-4000-8000-000000000002')$$,
  'PGRST', nestscout_private.conflict_body('request already reserved'), 'Two Workers cannot hold the same request at once');
select is((select count(*)::integer from public.service_booking_holds), 0, 'Another Worker cannot read the held request');

select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select is((select count(*)::integer from public.service_booking_holds), 0, 'Foreign account cannot read holds');
select throws_ok(format('select public.release_booking_hold(%L)', current_setting('test.hold_alpha')),
  '42501', 'hold unavailable', 'Foreign account cannot release a hold');

select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select count(*)::integer from public.service_booking_holds), 1, 'Customer can read their own hold');
select is(public.release_booking_hold(current_setting('test.hold_alpha')::uuid), true, 'Customer releases the held Worker');
reset role;
select is((select state from public.service_invitations where id = '95400000-0000-4000-8000-000000000001'), 'cancelled',
  'Customer cancellation closes the same invitation');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.release_booking_hold(current_setting('test.hold_alpha')::uuid), false, 'Repeated release does not create a second event');

select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select set_config('test.hold_beta', public.create_booking_hold(
  '95400000-0000-4000-8000-000000000002', '95300000-0000-4000-8000-000000000001', 1,
  '95500000-0000-4000-8000-000000000002')::text, true);

reset role;
select is((select count(*)::integer from public.service_booking_holds where state = 'held'), 1, 'A new Worker can hold the request after a release');
select is((select count(*)::integer from public.service_jobs where request_id = '95100000-0000-4000-8000-000000000001'), 0, 'A held request is not an assigned job');
select is((select array_agg(reference) from nestscout_private.service_order_references where request_id = '95100000-0000-4000-8000-000000000001'), array[current_setting('test.sent_reference')], 'A hold adds no second order reference');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.booking_v3_mode(), 'awaiting_deposit', 'Customer can see that the V3 flow is enabled');
select is((select count(*)::integer from public.customer_booking_holds()), 1, 'Customer sees an active Worker hold');
select is((select amount_minor from public.customer_booking_holds() limit 1), 250000::bigint, 'Customer sees the accepted quote amount, not a fabricated deposit');
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select is((select count(*)::integer from public.customer_booking_holds()), 0, 'Unrelated Customer cannot discover the hold');
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select throws_ok(format('select public.prepare_service_deposit(%L)',current_setting('test.hold_beta')),
  '22023', 'deposit provider not configured', 'Without a verified merchant policy no Customer payment intent can be prepared');
reset role;
select is((select enabled from nestscout_private.booking_merchant_policy), false,
  'Merchant payment policy is disabled by default');
select ok(not has_table_privilege('authenticated','nestscout_private.booking_merchant_policy','select'),
  'Customer cannot inspect or change private merchant credentials');
update nestscout_private.booking_merchant_policy
  set enabled=true,deposit_rate_bps=1000,processor_contract_id='fixture-contract',verified_merchant_id='fixture-merchant',
    refund_terms_version='fixture-refund-v1',refund_terms='Fixture refund terms';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select set_config('test.deposit',public.prepare_service_deposit(current_setting('test.hold_beta')::uuid)::text,true);
select is(current_setting('test.deposit')::jsonb ->> 'status','awaiting_provider',
  'Preparing a deposit produces no paid state');
select is(current_setting('test.deposit')::jsonb ->> 'amount_minor','25000',
  'Fixture policy computes a deposit from the accepted quote, not an AI-generated amount');
select is(current_setting('test.deposit')::jsonb ->> 'payable','false',
  'An intent cannot be used for transfer without a verified payment provider');
select is(public.prepare_service_deposit(current_setting('test.hold_beta')::uuid) ->> 'id',
  current_setting('test.deposit')::jsonb ->> 'id','Deposit preparation is retry-idempotent');
select is((select count(*)::integer from public.service_deposit_intents),1,
  'Customer sees only their own pending intent');
select ok(not has_table_privilege('authenticated','public.service_deposit_intents','update')
  and not has_table_privilege('authenticated','public.service_deposit_intents','insert'),
  'No client can alter or forge a deposit receipt');
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select is((select count(*)::integer from public.service_deposit_intents),0,'Foreign account cannot read deposit intents');
select throws_ok(format('select public.prepare_service_deposit(%L)',current_setting('test.hold_beta')),
  '42501','deposit unavailable','Foreign account cannot prepare Customer deposit');
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select throws_ok(format('select public.prepare_service_deposit(%L)',current_setting('test.hold_beta')),
  '42501','deposit unavailable','Worker cannot create a payment intent for the Customer');


select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is((select count(*)::integer from public.worker_offers()), 0, 'Another Worker cannot see the reserved invitation');
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select is((select count(*)::integer from public.worker_booking_holds()), 1, 'Holding Worker reads one active hold');
select is((select basis from public.worker_offers() limit 1), 'booking_hold', 'Held invitation appears as waiting for deposit');
select is((public.accept_or_hold_service_invitation(
  '95400000-0000-4000-8000-000000000002', '95300000-0000-4000-8000-000000000001', 1,
  '95500000-0000-4000-8000-000000000099') ->> 'kind'), 'hold', 'Worker accepts into hold, not assigned job');
select is((select count(*)::integer from public.service_jobs), 0, 'Holding a Worker must not create a job');
reset role;
update nestscout_private.booking_v3_settings set enabled = false;
set local role authenticated;
select is((select count(*)::integer from public.worker_booking_holds()), 1, 'Existing Worker hold remains visible when V3 is disabled');
select is(public.accept_or_hold_service_invitation(
  '95400000-0000-4000-8000-000000000002', '95300000-0000-4000-8000-000000000001', 1,
  '95500000-0000-4000-8000-000000000002') ->> 'id', current_setting('test.hold_beta'),
  'The original keyed acceptance recovers the hold after V3 is disabled');
select throws_ok($$select public.accept_or_hold_service_invitation(
  '95400000-0000-4000-8000-000000000002', '95300000-0000-4000-8000-000000000001', 2,
  '95500000-0000-4000-8000-000000000002')$$, '22023', 'hold key conflict',
  'A keyed retry cannot change the quote after V3 is disabled');
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select count(*)::integer from public.customer_booking_holds()), 1, 'Existing Customer hold remains visible when V3 is disabled');
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select is(public.release_booking_invitation_hold('95400000-0000-4000-8000-000000000002'), true, 'Worker releases the hold from their invitation card');
reset role;
select is((select status from public.service_deposit_intents where id=(current_setting('test.deposit')::jsonb ->> 'id')::uuid),'cancelled',
  'Releasing the held Worker cancels the unpaid intent without inventing a refund');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select is((select state from public.service_invitations where id = '95400000-0000-4000-8000-000000000002'), 'declined',
  'Releasing Worker cannot silently reserve the same invitation again');
select is((select count(*)::integer from public.worker_booking_holds()), 0, 'Released hold disappears from active projections');
select throws_ok($$select public.accept_or_hold_service_invitation(
  '95400000-0000-4000-8000-000000000002', '95300000-0000-4000-8000-000000000001', 1,
  '95500000-0000-4000-8000-000000000002')$$, '22023', 'hold key conflict',
  'A released hold key cannot become a legacy assignment after V3 is disabled');

reset role;
insert into public.service_booking_holds (id, request_id, invitation_id, quote_id, quote_version, owner_id, worker_id, hold_key, expires_at)
values ('95600000-0000-4000-8000-000000000001', '95100000-0000-4000-8000-000000000001',
  '95400000-0000-4000-8000-000000000002', '95300000-0000-4000-8000-000000000001', 1,
  '95000000-0000-4000-8000-000000000001', '95000000-0000-4000-8000-000000000003',
  '95500000-0000-4000-8000-000000000088', clock_timestamp() - interval '1 minute');
insert into public.service_deposit_intents (hold_id, request_id, quote_id, quote_version, owner_id, worker_id,
  amount_minor, processor_contract_id, merchant_id, expires_at)
values ('95600000-0000-4000-8000-000000000001', '95100000-0000-4000-8000-000000000001',
  '95300000-0000-4000-8000-000000000001', 1, '95000000-0000-4000-8000-000000000001',
  '95000000-0000-4000-8000-000000000003', 25000, 'fixture-contract', 'fixture-merchant', clock_timestamp() - interval '1 minute');
select is(nestscout_private.sweep_expired_booking_holds(), 1, 'Expiry sweep closes an overdue hold');
select is((select status from public.service_deposit_intents where hold_id = '95600000-0000-4000-8000-000000000001'),
  'expired', 'Expiry sweep closes the associated unpaid intent');
select is(nestscout_private.sweep_expired_booking_holds(), 0, 'Repeated expiry sweep is idempotent');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select throws_ok($$select public.accept_or_hold_service_invitation(
  '95400000-0000-4000-8000-000000000002', '95300000-0000-4000-8000-000000000001', 1,
  '95500000-0000-4000-8000-000000000088')$$, '22023', 'hold key conflict',
  'An expired hold key cannot become a legacy assignment after V3 is disabled');
reset role;
select ok(not has_function_privilege('authenticated', 'nestscout_private.sweep_expired_booking_holds(integer)', 'execute'),
  'Clients cannot invoke the expiry sweep');
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at) values
  ('95400000-0000-4000-8000-000000000088', '95100000-0000-4000-8000-000000000001',
   '95300000-0000-4000-8000-000000000001', '95000000-0000-4000-8000-000000000002', now() + interval '30 minutes');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select throws_ok($$select public.accept_service_invitation(
  '95400000-0000-4000-8000-000000000088', '95300000-0000-4000-8000-000000000001', 1)$$,
  '22023', 'booking deposit not verified', 'An expired V3 hold cannot fall through to a legacy assignment after flag-off');
reset role;
update nestscout_private.booking_v3_settings set enabled = false;
insert into public.service_requests (id, owner_id, submission_key, description, location, service_id) values
  ('95100000-0000-4000-8000-000000000009', '95000000-0000-4000-8000-000000000001',
   '95200000-0000-4000-8000-000000000009', 'Replace kitchen switch', 'Quận 1', 'electric');
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by) values
  ('95300000-0000-4000-8000-000000000009', '95100000-0000-4000-8000-000000000009',
   1, 'Switch replacement', 250000, 'VND', now() + interval '1 day', now(), '95000000-0000-4000-8000-000000000001');
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at) values
  ('95400000-0000-4000-8000-000000000009', '95100000-0000-4000-8000-000000000009',
   '95300000-0000-4000-8000-000000000009', '95000000-0000-4000-8000-000000000002', now() + interval '30 minutes');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select set_config('test.order_job', public.accept_service_invitation(
  '95400000-0000-4000-8000-000000000009', '95300000-0000-4000-8000-000000000009', 1)::text, true);
select set_config('test.order_reference',
  (select order_reference from public.worker_jobs_with_references() where job_id = current_setting('test.order_job')::uuid), true);
select matches(current_setting('test.order_reference'), '^NS(-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$', 'The Worker reads a formatted reference on the booked job');
select is(public.accept_service_invitation(
  '95400000-0000-4000-8000-000000000009', '95300000-0000-4000-8000-000000000009', 1)::text,
  current_setting('test.order_job'), 'Confirmation replay returns the original job');
select is((select order_reference from public.worker_jobs_with_references() where job_id = current_setting('test.order_job')::uuid),
  current_setting('test.order_reference'), 'Confirmation replay keeps the original reference');

select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select order_reference from public.service_jobs where id = current_setting('test.order_job')::uuid),
  current_setting('test.order_reference'), 'The owning Customer reads the same reference');
select is((select order_reference from public.service_requests where id = '95100000-0000-4000-8000-000000000009'), current_setting('test.order_reference'),
  'The booked job keeps the reference its request was sent with');
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select is_empty($$select order_reference from public.service_jobs where order_reference = current_setting('test.order_reference')$$,
  'Another Worker cannot discover the order by its exact reference');
select throws_ok($$select public.admin_journeys_with_references('all', 0, p_reference => current_setting('test.order_reference'))$$,
  '42501', 'admin access required', 'Order lookup requires the existing Admin grant');

reset role;
select is((select count(*)::integer from public.service_jobs where request_id = '95100000-0000-4000-8000-000000000009'), 1,
  'Legacy job row is created exactly once with V3 OFF');
alter table public.service_jobs disable trigger service_jobs_set_order_reference;
update public.service_jobs set order_reference = null where id = current_setting('test.order_job')::uuid;
alter table public.service_jobs enable trigger service_jobs_set_order_reference;
select is(nestscout_private.backfill_order_references(), 1, 'A job that predates references is backfilled once');
select is((select order_reference from public.service_jobs where id = current_setting('test.order_job')::uuid), current_setting('test.order_reference'),
  'The backfill restores the reference already reserved for the request');
select is(nestscout_private.backfill_order_references(), 0, 'A second backfill changes nothing');
alter table public.service_jobs disable trigger service_jobs_set_order_reference;
update public.service_jobs set order_reference = null where id = current_setting('test.order_job')::uuid;
alter table public.service_jobs enable trigger service_jobs_set_order_reference;
delete from nestscout_private.service_order_references where request_id = (select request_id from public.service_jobs where id = current_setting('test.order_job')::uuid);
select is(nestscout_private.backfill_order_references(), 1, 'A job whose reservation was lost is backfilled once');
select is((select order_reference from public.service_jobs where id = current_setting('test.order_job')::uuid), current_setting('test.order_reference'),
  'The backfill takes the reference from the request and never makes a second one');
select * from finish();
rollback;
