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
select is((select banned_until from auth.users where id = '00000000-0000-4000-8000-0000000000d1'), 'infinity'::timestamptz,
  'The due account can no longer sign in');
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

select * from finish();
rollback;
