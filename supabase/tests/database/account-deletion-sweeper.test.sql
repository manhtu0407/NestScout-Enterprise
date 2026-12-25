begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000d1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000d2', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000d3', 'authenticated', 'authenticated');

insert into public.customer_settings (user_id) values
  ('00000000-0000-4000-8000-0000000000d1'), ('00000000-0000-4000-8000-0000000000d2'), ('00000000-0000-4000-8000-0000000000d3');

insert into public.account_deletion_requests (user_id, requested_at) values
  ('00000000-0000-4000-8000-0000000000d1', clock_timestamp() - interval '16 days'),
  ('00000000-0000-4000-8000-0000000000d2', clock_timestamp() - interval '14 days');

select ok(not has_function_privilege('authenticated', 'nestscout_private.sweep_account_deletions()', 'execute')
  and not has_function_privilege('anon', 'nestscout_private.sweep_account_deletions()', 'execute')
  and not has_function_privilege('service_role', 'nestscout_private.sweep_account_deletions()', 'execute'),
  'No API role can run the scheduled deletion sweep');
select ok(not has_function_privilege('service_role', 'nestscout_private.erase_due_accounts(interval)', 'execute')
  and not has_function_privilege('authenticated', 'nestscout_private.erase_due_accounts(interval)', 'execute'),
  'The unguarded erasure loop is reachable only through its guarded callers');
select ok(not has_function_privilege('authenticated', 'nestscout_private.schedule_account_deletion_sweeper()', 'execute'),
  'Clients cannot reschedule the deletion sweep');

select is(nestscout_private.sweep_account_deletions(), 1, 'Only the request older than the 15-day grace period is erased');
select isnt((select processed_at from public.account_deletion_requests where user_id = '00000000-0000-4000-8000-0000000000d1'), null,
  'The due request is marked processed');
select is((select count(*)::integer from public.customer_settings where user_id = '00000000-0000-4000-8000-0000000000d1'), 0,
  'Personal data of the due account is removed');
select is((select banned_until from auth.users where id = '00000000-0000-4000-8000-0000000000d1'), '9999-12-31 23:59:59+00'::timestamptz,
  'The due account can no longer sign in, with a finite ban that Auth can read');
select is((select processed_at from public.account_deletion_requests where user_id = '00000000-0000-4000-8000-0000000000d2'), null,
  'A request still inside the grace period is left pending');
select is((select count(*)::integer from public.customer_settings where user_id = '00000000-0000-4000-8000-0000000000d2'), 1,
  'Data inside the grace period is kept so the request can still be cancelled');
select is((select count(*)::integer from public.customer_settings where user_id = '00000000-0000-4000-8000-0000000000d3'), 1,
  'An account without a request is untouched');
select is(nestscout_private.sweep_account_deletions(), 0, 'A second sweep does not process the same account again');

set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.process_account_deletions(interval '13 days'), 1, 'The guarded manual path still processes due requests');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d3","role":"authenticated"}', true);
select throws_ok($$ select nestscout_private.erase_due_accounts(interval '0 seconds') $$, '42501', null,
  'A signed-in user cannot trigger erasure directly');
reset role;

select is((select count(*)::integer from cron.job where jobname = 'nestscout-account-deletion-sweeper'
  and schedule = '23 * * * *' and command = 'select nestscout_private.sweep_account_deletions()'), 1,
  'The hourly deletion sweep is scheduled once');
select is(nestscout_private.schedule_account_deletion_sweeper(), 'scheduled', 'Rescheduling is idempotent');
select is((select count(*)::integer from cron.job where jobname = 'nestscout-account-deletion-sweeper'), 1,
  'Rescheduling keeps a single job');

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000d4', 'authenticated', 'authenticated'), ('00000000-0000-4000-8000-0000000000d5', 'authenticated', 'authenticated');
insert into public.service_requests (id, owner_id, submission_key, description) values
  ('d4000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000d4', gen_random_uuid(), 'Open work'),
  ('d4000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000d4', gen_random_uuid(), 'Not assigned yet');
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by) values
  ('d4000000-0000-4000-8000-000000000003', 'd4000000-0000-4000-8000-000000000001', 1, 'Scope', 100000, 'VND', now() + interval '1 day', now(), '00000000-0000-4000-8000-0000000000d4');
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state) values
  ('d4000000-0000-4000-8000-000000000004', 'd4000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000d5', now() + interval '1 day', 'accepted');
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage) values
  ('d4000000-0000-4000-8000-000000000005', 'd4000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000003', 'd4000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000d5', 'working');
insert into nestscout_private.conduct_events (user_id, role, kind, points, job_id, request_id) values
  ('00000000-0000-4000-8000-0000000000d4', 'customer', 'late_cancel', 0, gen_random_uuid(), 'd4000000-0000-4000-8000-000000000001');
insert into public.account_deletion_requests (user_id, requested_at) values
  ('00000000-0000-4000-8000-0000000000d4', clock_timestamp() - interval '16 days'), ('00000000-0000-4000-8000-0000000000d5', clock_timestamp() - interval '16 days');
select is(nestscout_private.sweep_account_deletions(), 0, 'Neither the Customer nor the Worker of open work is erased');
update public.service_jobs set stage = 'completed' where id = 'd4000000-0000-4000-8000-000000000005';
insert into public.service_cases (id, job_id, kind, opened_by, operation_key, reason) values
  ('d4000000-0000-4000-8000-000000000006', 'd4000000-0000-4000-8000-000000000005', 'aftercare', '00000000-0000-4000-8000-0000000000d4', gen_random_uuid(), 'Leak');
select is(nestscout_private.sweep_account_deletions(), 0, 'An unresolved case also postpones erasure');
insert into nestscout_private.service_case_resolutions (case_id, resolved_by, outcome, note, resolution_key) values
  ('d4000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-0000000000d3', 'declined', 'Closed', gen_random_uuid());
insert into nestscout_private.request_coordinates (request_id, latitude, longitude) values ('d4000000-0000-4000-8000-000000000001', 10.7, 106.7);
insert into nestscout_private.worker_coordinates (worker_id, latitude, longitude) values ('00000000-0000-4000-8000-0000000000d5', 10.7, 106.7);
insert into nestscout_private.prepared_request_places (owner_id, submission_key, area_code) values ('00000000-0000-4000-8000-0000000000d4', gen_random_uuid(), 'hcm-quan-7');
select is(nestscout_private.sweep_account_deletions(), 2, 'Both accounts are erased once everything is closed');
select is((select count(*)::integer from nestscout_private.request_coordinates) + (select count(*)::integer from nestscout_private.worker_coordinates)
  + (select count(*)::integer from nestscout_private.prepared_request_places), 0, 'Stored positions are erased with the accounts');
select is((select count(*)::integer from public.service_requests where id = 'd4000000-0000-4000-8000-000000000002' and cancelled_at is null), 0, 'An unassigned request does not outlive the account');
select is((select count(*)::integer from nestscout_private.conduct_events where user_id = '00000000-0000-4000-8000-0000000000d4'), 0, 'Conduct records are erased with the account');

select * from finish();
rollback;
