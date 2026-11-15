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
  '40001', 'request already reserved', 'Two Workers cannot hold the same request at once');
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

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(public.booking_v3_mode(), 'awaiting_deposit', 'Customer can see that the V3 flow is enabled');
select is((select count(*)::integer from public.customer_booking_holds()), 1, 'Customer sees an active Worker hold');
select is((select amount_minor from public.customer_booking_holds() limit 1), 250000::bigint, 'Customer sees the accepted quote amount, not a fabricated deposit');
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000004","role":"authenticated"}', true);
select is((select count(*)::integer from public.customer_booking_holds()), 0, 'Unrelated Customer cannot discover the hold');

select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is((select count(*)::integer from public.worker_offers()), 0, 'Another Worker cannot see the reserved invitation');
select set_config('request.jwt.claims', '{"sub":"95000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select is((select count(*)::integer from public.worker_booking_holds()), 1, 'Holding Worker reads one active hold');
select is((select basis from public.worker_offers() limit 1), 'booking_hold', 'Held invitation appears as waiting for deposit');
select is((public.accept_or_hold_service_invitation(
  '95400000-0000-4000-8000-000000000002', '95300000-0000-4000-8000-000000000001', 1,
  '95500000-0000-4000-8000-000000000099') ->> 'kind'), 'hold', 'Worker accepts into hold, not assigned job');
select is((select count(*)::integer from public.service_jobs), 0, 'Holding a Worker must not create a job');
select is(public.release_booking_invitation_hold('95400000-0000-4000-8000-000000000002'), true, 'Worker releases the hold from their invitation card');
select is((select state from public.service_invitations where id = '95400000-0000-4000-8000-000000000002'), 'declined',
  'Releasing Worker cannot silently reserve the same invitation again');
select is((select count(*)::integer from public.worker_booking_holds()), 0, 'Released hold disappears from active projections');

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
select ok(public.accept_service_invitation(
  '95400000-0000-4000-8000-000000000009', '95300000-0000-4000-8000-000000000009', 1) is not null,
  'Legacy assignment on a different request still works with V3 OFF');

reset role;
select is((select count(*)::integer from public.service_jobs where request_id = '95100000-0000-4000-8000-000000000009'), 1,
  'Legacy job row is created exactly once with V3 OFF');
select * from finish();
rollback;
