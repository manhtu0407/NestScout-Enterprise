begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-00000000a2c1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a2c2', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a2d1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a2d2', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a2d3', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values
  ('00000000-0000-4000-8000-00000000a2d1'), ('00000000-0000-4000-8000-00000000a2d2'), ('00000000-0000-4000-8000-00000000a2d3');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values
  ('00000000-0000-4000-8000-00000000a2d1', 'local_fixture', true),
  ('00000000-0000-4000-8000-00000000a2d2', 'local_fixture', true),
  ('00000000-0000-4000-8000-00000000a2d3', 'local_fixture', true);
insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs) values
  ('00000000-0000-4000-8000-00000000a2d1', 'Thợ một', 'Thợ điện', 'Quận 7', 5, 'Sửa điện', array['Điện'], array['electric'], true),
  ('00000000-0000-4000-8000-00000000a2d2', 'Thợ hai', 'Thợ điện', 'Quận 3', 4, 'Sửa điện', array['Điện'], array['electric'], true),
  ('00000000-0000-4000-8000-00000000a2d3', 'Thợ ba', 'Thợ điện', 'Quận 1', 4, 'Sửa điện', array['Điện'], array['electric'], true);

update nestscout_private.auto_dispatch_settings set enabled = true, max_invites = 1, max_rounds = 2, retry_cooldown_minutes = 5;

select hasnt_column('public', 'service_dispatch_rounds', 'worker_id', 'Dispatch rounds never name a worker');
select ok(not has_table_privilege('authenticated', 'public.service_dispatch_rounds', 'insert'), 'Clients cannot write dispatch rounds');
select ok(not has_table_privilege('authenticated', 'public.service_dispatch_rounds', 'update'), 'Clients cannot edit dispatch rounds');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2c1","role":"authenticated"}', true);

select set_config('test.a', public.submit_service_request('32000000-0000-4000-8000-000000000001', 'Máy lạnh không mát', 'Quận 7', 'aircon')::text, true);
select set_config('test.qa', (select id::text from public.service_quotes where request_id = current_setting('test.a')::uuid), true);
select is((select state from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), 'awaiting_acceptance', 'A quoted request that is not accepted is awaiting acceptance');
select lives_ok($$select public.accept_service_quote(current_setting('test.qa')::uuid, 1)$$, 'The customer accepts the price');

select is((select state from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), 'no_match', 'A request with no matching worker reports no match');
select is((select rounds from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), 1, 'The empty round is recorded');
select is((select open_invites from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), 0, 'No offer is open');
select is((select can_retry from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), true, 'A retry is available straight after an empty search');
select is((select last_outcome from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), 'no_eligible_worker', 'The summary names the empty search');
select is((select can_cancel from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), true, 'The customer can cancel before a worker is assigned');
select is((select invited_count from public.service_dispatch_rounds where request_id = current_setting('test.a')::uuid and round = 1), 0, 'The round records no invitations');
select is((select reason from public.service_dispatch_rounds where request_id = current_setting('test.a')::uuid and round = 1), 'quote_accepted', 'The first round is attributed to the accepted quote');
select is((select count(*) from public.notifications where kind = 'dispatch_exhausted')::integer, 1, 'The customer is told that nobody was found');
select throws_ok($$select public.redispatch_service_request(current_setting('test.a')::uuid)$$, '22023', 'no_eligible_worker', 'The legacy retry entry point refuses to report success when nobody was invited');
select is(public.retry_service_dispatch(current_setting('test.a')::uuid) ->> 'outcome', 'no_eligible_worker', 'A retry with no eligible worker reports no_eligible_worker');
select is((select count(*) from public.service_dispatch_rounds where request_id = current_setting('test.a')::uuid)::integer, 2, 'The empty retry is recorded once');
select is((select can_retry from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), false, 'An empty retry only starts the short rate limit');
select ok((select next_retry_at from public.get_dispatch_summary(array[current_setting('test.a')::uuid])) > clock_timestamp(), 'The summary says when a retry is possible again');
select is(public.retry_service_dispatch(current_setting('test.a')::uuid) ->> 'outcome', 'cooldown', 'A second empty retry inside the rate limit is refused');
select is((select count(*) from public.service_dispatch_rounds where request_id = current_setting('test.a')::uuid)::integer, 2, 'The refused retry adds no round');

reset role;
update public.service_dispatch_rounds set created_at = created_at - interval '10 minutes' where request_id = current_setting('test.a')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2c1","role":"authenticated"}', true);

select is((select can_retry from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), true, 'A retry is allowed once the cooldown has passed');
select is(public.retry_service_dispatch(current_setting('test.a')::uuid) ->> 'outcome', 'no_eligible_worker', 'A later retry still reports that nobody was invited');
select is((select rounds from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), 3, 'The manual retry is recorded as a round');
select is((select reason from public.service_dispatch_rounds where request_id = current_setting('test.a')::uuid and round = 3), 'manual_retry', 'The third round is attributed to the manual retry');
select is((select count(*) from public.notifications where kind = 'dispatch_exhausted')::integer, 1, 'A manual retry does not repeat the notification');
select is((select can_retry from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), false, 'An empty manual retry restarts the short rate limit');

select is(public.cancel_service_request(current_setting('test.a')::uuid), current_setting('test.a')::uuid, 'The customer cancels the unassigned request');
select is((select state from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), 'cancelled', 'A cancelled request reports cancelled');
select is((select can_cancel from public.get_dispatch_summary(array[current_setting('test.a')::uuid])), false, 'A cancelled request cannot be cancelled again');
select is(public.cancel_service_request(current_setting('test.a')::uuid), current_setting('test.a')::uuid, 'Cancelling twice is idempotent');
select throws_ok($$select public.redispatch_service_request(current_setting('test.a')::uuid)$$, '22023', 'cancelled', 'A cancelled request cannot be retried');
select is(public.retry_service_dispatch(current_setting('test.a')::uuid) ->> 'outcome', 'cancelled', 'The structured retry reports cancelled');
reset role;
select is((select count(*)::integer from public.service_booking_holds where request_id = current_setting('test.a')::uuid), 0, 'B04: a search that found nobody leaves no Worker hold');
select is((select count(*)::integer from public.service_deposit_intents where request_id = current_setting('test.a')::uuid), 0, 'B04: a search that found nobody creates no deposit');
select is((select count(*)::integer from public.service_jobs where request_id = current_setting('test.a')::uuid), 0, 'B04: a search that found nobody assigns no job');
select is((select count(*)::integer from public.service_invitations where request_id = current_setting('test.a')::uuid), 0, 'B04: a search that found nobody never offers the job to a Worker');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2c1","role":"authenticated"}', true);

select set_config('test.b', public.submit_service_request('32000000-0000-4000-8000-000000000002', 'Máy lạnh chảy nước', 'Quận 7', 'aircon')::text, true);
select set_config('test.qb', (select id::text from public.service_quotes where request_id = current_setting('test.b')::uuid), true);
select is(public.cancel_service_request(current_setting('test.b')::uuid), current_setting('test.b')::uuid, 'A request can be cancelled before its quote is accepted');
select is((select rounds from public.get_dispatch_summary(array[current_setting('test.b')::uuid])), 0, 'No round exists for a request cancelled before dispatch');
select throws_ok($$select public.accept_service_quote(current_setting('test.qb')::uuid, 1)$$, '22023', 'request cancelled', 'A cancelled request cannot accept its quote');

select set_config('test.c', public.submit_service_request('32000000-0000-4000-8000-000000000003', 'Ổ cắm bị cháy', 'Quận 7', 'electric')::text, true);
select set_config('test.qc', (select id::text from public.service_quotes where request_id = current_setting('test.c')::uuid), true);
select lives_ok($$select public.accept_service_quote(current_setting('test.qc')::uuid, 1)$$, 'The customer accepts the electric price');
select is((select state from public.get_dispatch_summary(array[current_setting('test.c')::uuid])), 'searching', 'A live offer reports searching');
select is((select open_invites from public.get_dispatch_summary(array[current_setting('test.c')::uuid])), 1, 'One offer is open');
select ok((select earliest_expiry from public.get_dispatch_summary(array[current_setting('test.c')::uuid])) > clock_timestamp(), 'The summary exposes when the offer lapses');
select is((select can_retry from public.get_dispatch_summary(array[current_setting('test.c')::uuid])), false, 'A live search cannot be retried');

reset role;
select set_config('test.inv1', (select id::text from public.service_invitations where request_id = current_setting('test.c')::uuid and worker_id = '00000000-0000-4000-8000-00000000a2d1'), true);
select is((select count(*) from public.service_invitations where request_id = current_setting('test.c')::uuid)::integer, 1, 'Only the first worker is invited in round one');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2d1","role":"authenticated"}', true);
select lives_ok($$select public.decline_service_invitation(current_setting('test.inv1')::uuid, current_setting('test.qc')::uuid, 1)$$, 'The first worker declines');

reset role;
select is((select worker_id from public.service_invitations where request_id = current_setting('test.c')::uuid and state = 'open'), '00000000-0000-4000-8000-00000000a2d2'::uuid, 'A decline automatically invites the next worker');
select is((select reason from public.service_dispatch_rounds where request_id = current_setting('test.c')::uuid and round = 2), 'declined', 'The follow-up round is attributed to the decline');
select set_config('test.inv2', (select id::text from public.service_invitations where request_id = current_setting('test.c')::uuid and worker_id = '00000000-0000-4000-8000-00000000a2d2'), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2d2","role":"authenticated"}', true);
select lives_ok($$select public.decline_service_invitation(current_setting('test.inv2')::uuid, current_setting('test.qc')::uuid, 1)$$, 'The second worker declines');

reset role;
select is((select count(*) from public.service_invitations where request_id = current_setting('test.c')::uuid)::integer, 2, 'The round cap stops further automatic invitations');
select is((select invited_count from public.service_dispatch_rounds where request_id = current_setting('test.c')::uuid and round = 3), 0, 'The capped round records no invitations');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2c1","role":"authenticated"}', true);
select is((select state from public.get_dispatch_summary(array[current_setting('test.c')::uuid])), 'exhausted', 'All offers declined reports exhausted');
select is((select count(*) from public.notifications where kind = 'dispatch_exhausted')::integer, 2, 'The customer is told that every worker declined');
reset role;
select is((select count(*)::integer from public.service_booking_holds where request_id = current_setting('test.c')::uuid), 0, 'B03: every Worker declining leaves no Worker hold');
select is((select count(*)::integer from public.service_deposit_intents where request_id = current_setting('test.c')::uuid), 0, 'B03: every Worker declining creates no deposit');
select is((select count(*)::integer from public.service_jobs where request_id = current_setting('test.c')::uuid), 0, 'B03: every Worker declining assigns no job');
select is((select count(*)::integer from public.service_invitations where request_id = current_setting('test.c')::uuid and state = 'declined'), 2, 'B03: both declines are recorded as declined');
select is((select count(*)::integer from public.service_invitations where request_id = current_setting('test.c')::uuid and state = 'open'), 0, 'B03: no offer stays open after every Worker declined');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2c1","role":"authenticated"}', true);
select is((select can_retry from public.get_dispatch_summary(array[current_setting('test.c')::uuid])), false, 'The cooldown applies after automatic rounds');
select throws_ok($$select public.redispatch_service_request(current_setting('test.c')::uuid)$$, '22023', 'cooldown', 'A manual retry inside the cooldown is rejected');

reset role;
update public.service_dispatch_rounds set created_at = created_at - interval '10 minutes' where request_id = current_setting('test.c')::uuid;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2c1","role":"authenticated"}', true);
select is((select can_retry from public.get_dispatch_summary(array[current_setting('test.c')::uuid])), true, 'The customer may retry after the cooldown');
select is(public.redispatch_service_request(current_setting('test.c')::uuid), 1, 'A manual retry invites a worker beyond the automatic cap');

reset role;
select is((select worker_id from public.service_invitations where request_id = current_setting('test.c')::uuid and state = 'open'), '00000000-0000-4000-8000-00000000a2d3'::uuid, 'The retry reaches a worker not yet invited');
select set_config('test.inv3', (select id::text from public.service_invitations where request_id = current_setting('test.c')::uuid and worker_id = '00000000-0000-4000-8000-00000000a2d3'), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2d3","role":"authenticated"}', true);
select lives_ok($$select public.accept_service_invitation(current_setting('test.inv3')::uuid, current_setting('test.qc')::uuid, 1)$$, 'The third worker accepts');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2c1","role":"authenticated"}', true);
select is((select state from public.get_dispatch_summary(array[current_setting('test.c')::uuid])), 'assigned', 'An accepted offer reports assigned');
select is((select can_cancel from public.get_dispatch_summary(array[current_setting('test.c')::uuid])), true, 'An assigned request can be cancelled before the worker sets out');
select is(public.cancel_service_request(current_setting('test.c')::uuid), current_setting('test.c')::uuid, 'Cancelling an assigned request succeeds');
select is((select state from public.get_dispatch_summary(array[current_setting('test.c')::uuid])), 'cancelled', 'The cancelled request reports cancelled');
reset role;
select is((select count(*) from public.service_jobs where request_id = current_setting('test.c')::uuid)::integer, 0, 'The job ends with the cancellation');
select is((select reason from public.service_job_releases where request_id = current_setting('test.c')::uuid), 'customer_cancelled', 'The release records who cancelled');
select is((select count(*) from public.service_invitations where request_id = current_setting('test.c')::uuid and state = 'open')::integer, 0, 'No replacement worker is invited');
select is((select count(*) from public.notifications where kind = 'job_withdrawn' and recipient_id = '00000000-0000-4000-8000-00000000a2d3')::integer, 1, 'The worker is told about the cancellation');
set local role authenticated;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2c2","role":"authenticated"}', true);
select set_config('test.d', public.submit_service_request('32000000-0000-4000-8000-000000000004', 'Cầu dao nhảy liên tục', 'Quận 3', 'electric')::text, true);
select set_config('test.qd', (select id::text from public.service_quotes where request_id = current_setting('test.d')::uuid), true);
select lives_ok($$select public.accept_service_quote(current_setting('test.qd')::uuid, 1)$$, 'A second customer accepts a price');
select is((select open_invites from public.get_dispatch_summary(array[current_setting('test.d')::uuid])), 1, 'The second request has an open offer');

select is((select count(*) from public.get_dispatch_summary(array[current_setting('test.c')::uuid]))::integer, 0, 'A customer cannot read another customer summary');
select is((select count(*) from public.service_dispatch_rounds where request_id = current_setting('test.c')::uuid)::integer, 0, 'A customer cannot read another customer rounds');
select throws_ok($$select public.cancel_service_request(current_setting('test.a')::uuid)$$, '42501', 'request unavailable', 'A customer cannot cancel another customer request');
select throws_ok($$select public.redispatch_service_request(current_setting('test.c')::uuid)$$, '42501', 'request unavailable', 'A customer cannot retry another customer request');
select throws_ok($$select * from public.get_dispatch_summary((select array_agg(gen_random_uuid()) from generate_series(1, 101)))$$, '22023', 'invalid request', 'An oversized id list is rejected');

select is(public.cancel_service_request(current_setting('test.d')::uuid), current_setting('test.d')::uuid, 'The owner cancels while an offer is open');
reset role;
select is((select state from public.service_invitations where request_id = current_setting('test.d')::uuid), 'cancelled', 'Cancelling withdraws the open offer');
select set_config('test.inv4', (select id::text from public.service_invitations where request_id = current_setting('test.d')::uuid), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2d1","role":"authenticated"}', true);
select throws_ok($$select public.accept_service_invitation(current_setting('test.inv4')::uuid, current_setting('test.qd')::uuid, 1)$$, '22023', 'request cancelled', 'A worker cannot accept a withdrawn offer');
select is((select count(*) from public.get_dispatch_summary(array[current_setting('test.d')::uuid]))::integer, 0, 'A worker cannot read a customer dispatch summary');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2c1","role":"authenticated","is_anonymous":true}', true);
select throws_ok($$select * from public.get_dispatch_summary(array[current_setting('test.a')::uuid])$$, '42501', 'authentication required', 'An anonymous session cannot read summaries');
select throws_ok($$select public.cancel_service_request(current_setting('test.a')::uuid)$$, '42501', 'authentication required', 'An anonymous session cannot cancel');
select throws_ok($$select public.redispatch_service_request(current_setting('test.a')::uuid)$$, '42501', 'authentication required', 'An anonymous session cannot retry');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2c2","role":"authenticated"}', true);
select set_config('test.e', public.submit_service_request('32000000-0000-4000-8000-000000000009', 'Máy lạnh kêu to', 'Quận 2', 'aircon')::text, true);
select lives_ok($$select public.accept_service_quote((select id from public.service_quotes where request_id = current_setting('test.e')::uuid), 1)$$, 'A second customer accepts a price with no matching worker');
select is((select rounds from public.get_dispatch_summary(array[current_setting('test.e')::uuid])), 1, 'The first search found nobody');
select throws_ok($$select public.redispatch_service_request(current_setting('test.e')::uuid, 9)$$, 'PGRST', nestscout_private.conflict_body('stale round'), 'An approval bound to a round that is not next is refused');
select is((select count(*) from public.service_dispatch_rounds where request_id = current_setting('test.e')::uuid)::integer, 1, 'The refused approval adds no round');
select is(public.redispatch_service_request(current_setting('test.e')::uuid, 2), 0, 'An approved search that finds nobody reports zero instead of raising');
select is((select count(*) from public.service_dispatch_rounds where request_id = current_setting('test.e')::uuid and round = 2 and outcome = 'no_eligible_worker' and reason = 'manual_retry')::integer, 1, 'The empty round survives as audit history');
select ok((select next_retry_at from public.get_dispatch_summary(array[current_setting('test.e')::uuid])) > clock_timestamp(), 'The empty round keeps its cooldown');
select is((select can_retry from public.get_dispatch_summary(array[current_setting('test.e')::uuid])), false, 'The retry control stays closed during that cooldown');
select is(public.redispatch_service_request(current_setting('test.e')::uuid, 2), 0, 'Replaying the unsuccessful round returns the same result');
select is((select count(*) from public.service_dispatch_rounds where request_id = current_setting('test.e')::uuid)::integer, 2, 'The replay records no further round');
select throws_ok($$select public.redispatch_service_request(current_setting('test.e')::uuid, 3)$$, '22023', 'cooldown', 'A new approval inside the cooldown is refused');
select throws_ok($$select public.redispatch_service_request(current_setting('test.e')::uuid)$$, '22023', 'cooldown', 'The legacy entry point still raises inside the cooldown');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2c1","role":"authenticated"}', true);
select throws_ok($$select public.redispatch_service_request(current_setting('test.e')::uuid, 2)$$, '42501', 'request unavailable', 'Another account cannot replay the unsuccessful round');
reset role;

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-00000000a2e1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a2e2', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a2e3', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a2e4', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a2e5', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a2e6', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) select ('00000000-0000-4000-8000-00000000a2e' || n)::uuid from generate_series(1, 6) n;
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) select ('00000000-0000-4000-8000-00000000a2e' || n)::uuid, 'local_fixture', true from generate_series(1, 6) n;
insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs, radius_km, area_codes)
  select ('00000000-0000-4000-8000-00000000a2e' || n)::uuid, 'Thợ sofa ' || n, 'Thợ vệ sinh', 'TP.HCM', 4, 'Giặt sofa', array['Sofa'], array['sofa'], true, 5,
    case n when 1 then array['hcm-quan-7', 'hcm-quan-4'] when 2 then array['hcm-quan-1'] when 3 then array['hcm-quan-7'] when 6 then array['hcm-quan-1'] else '{}'::text[] end
  from generate_series(1, 6) n;
insert into nestscout_private.worker_coordinates (worker_id, latitude, longitude) values
  ('00000000-0000-4000-8000-00000000a2e3', 10.970, 106.490), ('00000000-0000-4000-8000-00000000a2e4', 10.740, 106.722), ('00000000-0000-4000-8000-00000000a2e6', 10.735, 106.720);
update nestscout_private.auto_dispatch_settings set max_invites = 10;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a2c2","role":"authenticated"}', true);
select public.prepare_request_place('32000000-0000-4000-8000-000000000021', 'hcm-quan-7', 10.7349, 106.7201);
select set_config('test.near', public.submit_service_request('32000000-0000-4000-8000-000000000021', 'Giặt sofa', 'Quận 7', 'sofa')::text, true);
select lives_ok($$select public.accept_service_quote((select id from public.service_quotes where request_id = current_setting('test.near')::uuid), 1)$$, 'The customer accepts a price for a request with an area');
select set_config('test.anywhere', public.submit_service_request('32000000-0000-4000-8000-000000000022', 'Giặt sofa', 'Quận 7', 'sofa')::text, true);
select lives_ok($$select public.accept_service_quote((select id from public.service_quotes where request_id = current_setting('test.anywhere')::uuid), 1)$$, 'The customer accepts a price for a request without an area');
reset role;
select is((select array_agg(right(worker_id::text, 1) order by worker_id) from public.service_invitations where request_id = current_setting('test.near')::uuid),
  array['1', '4', '5'], 'Only workers of that area within their radius are invited, and a worker without a choice is treated as before');
select is((select count(*)::integer from public.service_invitations where request_id = current_setting('test.anywhere')::uuid), 6,
  'A request without an area still reaches every matching worker');
update nestscout_private.worker_coordinates set latitude = 10.779, longitude = 106.720 where worker_id = '00000000-0000-4000-8000-00000000a2e4';
select ok(nestscout_private.worker_covers_request('00000000-0000-4000-8000-00000000a2e4', current_setting('test.near')::uuid), 'A worker 4.9 km away is inside a 5 km radius');
update nestscout_private.worker_coordinates set latitude = 10.781 where worker_id = '00000000-0000-4000-8000-00000000a2e4';
select ok(not nestscout_private.worker_covers_request('00000000-0000-4000-8000-00000000a2e4', current_setting('test.near')::uuid), 'A worker 5.1 km away is outside a 5 km radius');
delete from nestscout_private.request_coordinates where request_id = current_setting('test.near')::uuid;
select ok(nestscout_private.worker_covers_request('00000000-0000-4000-8000-00000000a2e4', current_setting('test.near')::uuid), 'Without the customer position only the area decides');
select ok(not nestscout_private.worker_covers_request('00000000-0000-4000-8000-00000000a2e6', current_setting('test.near')::uuid), 'A worker of another area stays excluded without positions');

select * from finish();
rollback;
