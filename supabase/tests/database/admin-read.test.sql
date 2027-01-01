begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role, email, is_anonymous) values
  ('b0300000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'admin-operator@example.invalid', false),
  ('b0300000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'admin-customer@example.invalid', false),
  ('b0300000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'admin-worker@example.invalid', false),
  ('b0300000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'admin-revoked-worker@example.invalid', false);
update auth.users set email_confirmed_at = now()
where id in ('b0300000-0000-4000-8000-000000000001', 'b0300000-0000-4000-8000-000000000002');
insert into nestscout_private.admin_read_grants (user_id) values ('b0300000-0000-4000-8000-000000000001');
select ok(not nestscout_private.is_escalation_operator('b0300000-0000-4000-8000-000000000001'),
  'The designated read-only Admin receives no legacy operator authority');
insert into nestscout_private.admin_access_identity (user_id, email)
values ('b0300000-0000-4000-8000-000000000001', 'admin-operator@example.invalid');
insert into auth.sessions (id, user_id, created_at, not_after) values
  ('b0300000-0000-4000-8000-000000000101', 'b0300000-0000-4000-8000-000000000001', now(), now() + interval '1 hour'),
  ('b0300000-0000-4000-8000-000000000102', 'b0300000-0000-4000-8000-000000000002', now(), null),
  ('b0300000-0000-4000-8000-000000000103', 'b0300000-0000-4000-8000-000000000003', now(), null);
select throws_ok($test$insert into nestscout_private.admin_access_identity (user_id, email)
values ('b0300000-0000-4000-8000-000000000002', 'admin-customer@example.invalid')$test$,
  '23505', 'duplicate key value violates unique constraint "admin_access_identity_pkey"', 'Only one identity can be configured');
insert into public.worker_access_grants (user_id, status, revoked_at) values
  ('b0300000-0000-4000-8000-000000000003', 'active', null),
  ('b0300000-0000-4000-8000-000000000004', 'revoked', now());
insert into public.support_requests (id, owner_id, subject, body, submission_key) values
  ('b0300000-0000-4000-8000-000000000201', 'b0300000-0000-4000-8000-000000000002',
    'Admin test subject', 'Excluded private body', 'b0300000-0000-4000-8000-000000000202');
update public.support_requests set created_at = '2026-11-30T17:00:00Z'
  where id = 'b0300000-0000-4000-8000-000000000201';
insert into public.service_requests (id, owner_id, submission_key, description) values
  ('b0300000-0000-4000-8000-000000000301', 'b0300000-0000-4000-8000-000000000002',
    'b0300000-0000-4000-8000-000000000302', 'Excluded private description'),
  ('b0300000-0000-4000-8000-000000000311', 'b0300000-0000-4000-8000-000000000002',
    'b0300000-0000-4000-8000-000000000312', 'Released fixture'),
  ('b0300000-0000-4000-8000-000000000316', 'b0300000-0000-4000-8000-000000000002',
    'b0300000-0000-4000-8000-000000000317', 'Safety stopped fixture'),
  ('b0300000-0000-4000-8000-000000000318', 'b0300000-0000-4000-8000-000000000002',
    'b0300000-0000-4000-8000-000000000319', 'Expired hold fixture');
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at) values
  ('b0300000-0000-4000-8000-000000000320', 'b0300000-0000-4000-8000-000000000311', 1, 'Fixture work', 1000, 'VND', now() + interval '1 hour'),
  ('b0300000-0000-4000-8000-000000000326', 'b0300000-0000-4000-8000-000000000316', 1, 'Fixture work', 1000, 'VND', now() + interval '1 hour'),
  ('b0300000-0000-4000-8000-000000000328', 'b0300000-0000-4000-8000-000000000318', 1, 'Fixture work', 1000, 'VND', now() + interval '1 hour');
update public.service_quotes set accepted_at = now() - interval '15 minutes', accepted_by = 'b0300000-0000-4000-8000-000000000002'
where id in ('b0300000-0000-4000-8000-000000000326', 'b0300000-0000-4000-8000-000000000328');
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at) values
  ('b0300000-0000-4000-8000-000000000330', 'b0300000-0000-4000-8000-000000000311',
    'b0300000-0000-4000-8000-000000000320', 'b0300000-0000-4000-8000-000000000003', now() + interval '1 hour'),
  ('b0300000-0000-4000-8000-000000000336', 'b0300000-0000-4000-8000-000000000316',
    'b0300000-0000-4000-8000-000000000326', 'b0300000-0000-4000-8000-000000000003', now() + interval '1 hour'),
  ('b0300000-0000-4000-8000-000000000338', 'b0300000-0000-4000-8000-000000000318',
    'b0300000-0000-4000-8000-000000000328', 'b0300000-0000-4000-8000-000000000003', now() + interval '1 hour');
insert into public.service_dispatch_rounds (request_id, quote_id, round, invited_count, reason, outcome, created_at) values
  ('b0300000-0000-4000-8000-000000000316', 'b0300000-0000-4000-8000-000000000326', 1, 1, 'quote_accepted', 'invited', now() - interval '14 minutes'),
  ('b0300000-0000-4000-8000-000000000318', 'b0300000-0000-4000-8000-000000000328', 1, 1, 'quote_accepted', 'invited', now() - interval '14 minutes');
insert into public.service_booking_holds (id, request_id, invitation_id, quote_id, quote_version, owner_id, worker_id, hold_key, expires_at, created_at) values
  ('b0300000-0000-4000-8000-000000000348', 'b0300000-0000-4000-8000-000000000318', 'b0300000-0000-4000-8000-000000000338',
    'b0300000-0000-4000-8000-000000000328', 1, 'b0300000-0000-4000-8000-000000000002', 'b0300000-0000-4000-8000-000000000003',
    'b0300000-0000-4000-8000-000000000349', now() - interval '1 minute', now() - interval '10 minutes');
insert into public.service_job_releases (job_id, request_id, quote_id, invitation_id, worker_id, stage, job_version,
  released_by, released_by_role, reason, note, events, operation_key) values
  ('b0300000-0000-4000-8000-000000000340', 'b0300000-0000-4000-8000-000000000311',
    'b0300000-0000-4000-8000-000000000320', 'b0300000-0000-4000-8000-000000000330', 'b0300000-0000-4000-8000-000000000003',
    'assigned', 1, 'b0300000-0000-4000-8000-000000000003', 'worker', 'unavailable', 'Private note',
    '[{"id":"b0300000-0000-4000-8000-000000000341","event":"assigned","version":1,"created_at":"2026-12-01T00:00:00Z","actor_id":"b0300000-0000-4000-8000-000000000003"}]'::jsonb,
    'b0300000-0000-4000-8000-000000000342'),
  ('b0300000-0000-4000-8000-000000000346', 'b0300000-0000-4000-8000-000000000316',
    'b0300000-0000-4000-8000-000000000326', 'b0300000-0000-4000-8000-000000000336', 'b0300000-0000-4000-8000-000000000003',
    'paused', 4, 'b0300000-0000-4000-8000-000000000001', 'operator', 'safety_termination', null, '[]',
    'b0300000-0000-4000-8000-000000000347');

insert into public.service_requests (id, owner_id, submission_key, description) values
  ('b0300000-0000-4000-8000-000000000351', 'b0300000-0000-4000-8000-000000000002',
    'b0300000-0000-4000-8000-000000000352', 'Booked fixture');
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by) values
  ('b0300000-0000-4000-8000-000000000353', 'b0300000-0000-4000-8000-000000000351', 1, 'Fixture work', 1000, 'VND',
    now() + interval '1 hour', now(), 'b0300000-0000-4000-8000-000000000002');
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at) values
  ('b0300000-0000-4000-8000-000000000354', 'b0300000-0000-4000-8000-000000000351',
    'b0300000-0000-4000-8000-000000000353', 'b0300000-0000-4000-8000-000000000003', now() + interval '1 hour');
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id) values
  ('b0300000-0000-4000-8000-000000000355', 'b0300000-0000-4000-8000-000000000351',
    'b0300000-0000-4000-8000-000000000353', 'b0300000-0000-4000-8000-000000000354', 'b0300000-0000-4000-8000-000000000003');
select set_config('test.admin_reference', (select order_reference from public.service_jobs where id = 'b0300000-0000-4000-8000-000000000355'), true);
select set_config('test.waiting_reference', (select order_reference from public.service_requests where id = 'b0300000-0000-4000-8000-000000000301'), true);

select set_config('test.admin_worker_total', (select count(*)::text from public.worker_access_grants where status = 'active' and revoked_at is null), true);
select set_config('test.admin_support_total', (
  select ((select count(*) from public.support_requests) + (select count(*) from public.service_cases) + (select count(*) from public.service_job_escalations))::text
), true);
select set_config('test.admin_journey_total', (select count(*)::text from public.service_requests), true);

set local role anon;
select throws_ok('select public.admin_access()', '42501', 'permission denied for function admin_access', 'Anonymous has no execute grant');
reset role;
set local role authenticated;

select set_config('request.jwt.claims', '{"role":"authenticated","sub":"b0300000-0000-4000-8000-000000000002","session_id":"b0300000-0000-4000-8000-000000000102","is_anonymous":false,"aal":"aal1","amr":[{"method":"password"}]}', true);
select throws_ok('select public.admin_support(''all'', 0)', '42501', 'admin access required', 'Password-authenticated Customer cannot read support');
select throws_ok('select * from nestscout_private.admin_support_rows', '42501', 'permission denied for view admin_support_rows', 'Customer cannot call the private projection');
select ok(not has_table_privilege('authenticated', 'nestscout_private.admin_access_identity', 'INSERT')
  and not has_table_privilege('service_role', 'nestscout_private.admin_access_identity', 'UPDATE'),
  'Identity configuration is restricted to the database owner');

reset role;
select nestscout_private.grant_beta_operator('b0300000-0000-4000-8000-000000000002', 'admin denial verification', 1);
insert into nestscout_private.admin_read_grants (user_id) values ('b0300000-0000-4000-8000-000000000002');
set local role authenticated;
select throws_ok('select public.admin_access()', '42501', 'admin access required', 'A second granted operator still has no Admin access');
select throws_ok('select public.admin_journeys(''all'', 0)', '42501', 'admin access required', 'A second granted operator cannot read Admin data');

select set_config('request.jwt.claims', '{"role":"authenticated","sub":"b0300000-0000-4000-8000-000000000003","session_id":"b0300000-0000-4000-8000-000000000103","is_anonymous":false,"aal":"aal1","amr":[{"method":"password"}]}', true);
select throws_ok('select public.admin_workers(''all'', '''', 0)', '42501', 'admin access required', 'Password-authenticated Worker cannot read workers');

select set_config('request.jwt.claims', '{"role":"authenticated","sub":"b0300000-0000-4000-8000-000000000001","session_id":"b0300000-0000-4000-8000-000000000102","is_anonymous":false,"aal":"aal1","amr":[{"method":"password"}]}', true);
select throws_ok('select public.admin_access()', '42501', 'admin access required', 'A session owned by another user does not qualify');

select set_config('request.jwt.claims', '{"role":"authenticated","sub":"b0300000-0000-4000-8000-000000000001","session_id":"b0300000-0000-4000-8000-000000000101","is_anonymous":true,"aal":"aal1","amr":[{"method":"password"}]}', true);
select throws_ok('select public.admin_access()', '42501', 'admin access required', 'Anonymous Auth sessions do not qualify');

select set_config('request.jwt.claims', '{"role":"authenticated","sub":"b0300000-0000-4000-8000-000000000001","session_id":"b0300000-0000-4000-8000-000000000101","is_anonymous":false,"aal":"aal2","amr":[{"method":"otp"}]}', true);
select throws_ok('select public.admin_access()', '42501', 'admin access required', 'OTP without password authentication is denied');
select throws_ok('select public.admin_overview()', '42501', 'admin access required', 'OTP without password authentication cannot read counts');
select throws_ok('select public.admin_journeys(''all'', 0)', '42501', 'admin access required', 'OTP without password authentication cannot read journeys');
select throws_ok('select public.admin_journey_events(''b0300000-0000-4000-8000-000000000301'', 0)', '42501', 'admin access required', 'OTP without password authentication cannot read timeline');

select set_config('request.jwt.claims', '{"role":"authenticated","sub":"b0300000-0000-4000-8000-000000000001","session_id":"b0300000-0000-4000-8000-000000000101","is_anonymous":false,"aal":"aal1","amr":[{"method":"password"}]}', true);
select is(public.admin_access(), true, 'Designated staff can use a live password-only session');
select is(public.admin_overview() ->> 'workers', current_setting('test.admin_worker_total'), 'Worker total agrees with grants and excludes revoked');
select is(public.admin_overview() ->> 'support', current_setting('test.admin_support_total'), 'Support total agrees with three sources');
select is(public.admin_overview() ->> 'journeys', current_setting('test.admin_journey_total'), 'Journey total agrees with requests');
select is(public.admin_workers('active', 'b0300000-0000-4000-8000-000000000003', 0) -> 0 ->> 'id',
  'b0300000-0000-4000-8000-000000000003', 'Worker without profile remains visible');
select is(public.admin_workers('revoked', 'b0300000-0000-4000-8000-000000000004', 0) -> 0 ->> 'status', 'revoked', 'Revoked filter is separate');
select is(public.admin_workers('active', 'b0300000-0000-4000-8000-000000000003', 25), '[]'::jsonb, 'An exhausted page is empty');
select throws_ok('select public.admin_workers(''all'', '''', 1)', '22023', 'invalid admin worker filter', 'Reject invalid pagination');
select throws_ok('select public.admin_support(''unknown'', 0)', '22023', 'invalid admin support filter', 'Reject invalid support source');
select throws_ok('select public.admin_support(''all'', 0, ''2026-12-03'', ''2026-12-02'')', '22023', 'invalid admin support filter', 'Reject reversed business dates');
select ok(exists (
  select 1 from jsonb_array_elements(public.admin_support('support', 0, '2026-12-01', '2026-12-01')) s
  where s ->> 'id' = 'b0300000-0000-4000-8000-000000000201'
), 'An event at UTC 17:00 belongs to the next day in Vietnam');
select ok(not exists (
  select 1 from jsonb_array_elements(public.admin_support('support', 0, '2026-11-30', '2026-11-30')) s
  where s ->> 'id' = 'b0300000-0000-4000-8000-000000000201'
), 'Date range excludes the next Vietnam calendar day');
select ok(not has_column_privilege('authenticated', 'nestscout_private.admin_signoff_timing', 'signed_at', 'select')
  and not exists (
    select 1 from pg_attribute where attrelid = 'nestscout_private.admin_signoff_timing'::regclass and attname = 'strokes'
  ), 'Signoff timing projection remains private and omits drawings');
select ok(exists (
  select 1 from jsonb_array_elements(public.admin_support('support', 0)) s
  where s ->> 'id' = 'b0300000-0000-4000-8000-000000000201' and s ->> 'subject' = 'Admin test subject'
    and s ->> 'status' is null and s ->> 'request_id' is null and not (s ? 'body')
), 'Support includes authoritative subject and keeps status, link and private body out');
select is(public.admin_journeys('all', 0, 'b0300000-0000-4000-8000-000000000301') -> 0 ->> 'status', 'requested', 'Incomplete request remains visible');
select is(public.admin_journeys_with_references('all', 0, 'b0300000-0000-4000-8000-000000000301') -> 0 ->> 'order_reference',
  current_setting('test.waiting_reference'), 'Admin details show the order reference of a request that has no Worker yet');
select is(public.admin_journeys_with_references('all', 0, p_reference => 'NS-2345'), '[]'::jsonb,
  'An authorized Admin cannot search for a partial reference');
select is(public.admin_journeys_with_references('all', 0, p_reference => lower(replace(current_setting('test.admin_reference'), '-', ' '))) -> 0 ->> 'id',
  'b0300000-0000-4000-8000-000000000351', 'An authorized Admin finds the booking by its reference in any case or spacing');
select is(public.admin_journeys_with_references('all', 0, 'b0300000-0000-4000-8000-000000000351') -> 0 ->> 'order_reference',
  current_setting('test.admin_reference'), 'Admin details show the stored order reference');
select is(public.admin_journeys_with_references('all', 0, 'b0300000-0000-4000-8000-000000000301', p_reference => current_setting('test.admin_reference')),
  '[]'::jsonb, 'A reference does not match a different request filter');
select is(public.admin_journey_events('b0300000-0000-4000-8000-000000000301', 0) -> 0 ->> 'state', 'requested', 'Timeline reflects the persisted request');
select ok(exists (
  select 1 from jsonb_array_elements(public.admin_journey_events('b0300000-0000-4000-8000-000000000311', 0)) e
  where e ->> 'state' = 'assigned' and e ->> 'job_id' = 'b0300000-0000-4000-8000-000000000340' and not (e ? 'actor_id')
), 'An archived assignment remains visible without its actor payload');
select ok(exists (
  select 1 from jsonb_array_elements(public.admin_journey_events('b0300000-0000-4000-8000-000000000311', 0)) e
  where e ->> 'state' = 'job_released' and not (e ? 'note')
), 'Release timeline shows verified release without its private note');
select is(public.admin_journeys('all', 0, 'b0300000-0000-4000-8000-000000000316') -> 0 ->> 'status', 'safety_termination',
  'An archived safety stop takes precedence over stale dispatch');
select is(public.admin_journeys('hold_expired', 0, 'b0300000-0000-4000-8000-000000000318') -> 0 ->> 'status', 'hold_expired',
  'An overdue live hold appears in the expired filter');

reset role;
select nestscout_private.sweep_expired_booking_holds(100);
select is((select state from public.service_booking_holds where id = 'b0300000-0000-4000-8000-000000000348'), 'expired',
  'The sweeper persisted hold expiry');
set local role authenticated;
select is(public.admin_journeys('hold_expired', 0, 'b0300000-0000-4000-8000-000000000318') -> 0 ->> 'status', 'hold_expired',
  'Sweeping a hold leaves it in the expired filter');

reset role;
insert into public.service_dispatch_rounds (request_id, quote_id, round, invited_count, reason, outcome, created_at) values
  ('b0300000-0000-4000-8000-000000000318', 'b0300000-0000-4000-8000-000000000328', 2, 1, 'manual_retry', 'invited', clock_timestamp() + interval '1 second');
set local role authenticated;
select is(public.admin_journeys('all', 0, 'b0300000-0000-4000-8000-000000000318') -> 0 ->> 'status', 'invited',
  'A retry after hold expiry reports the newer dispatch');

reset role;
update nestscout_private.admin_read_grants set revoked_at = now() where user_id = 'b0300000-0000-4000-8000-000000000001';
set local role authenticated;
select throws_ok('select public.admin_access()', '42501', 'admin access required', 'Staff revocation takes effect with existing claims');

reset role;
update nestscout_private.admin_read_grants set revoked_at = null where user_id = 'b0300000-0000-4000-8000-000000000001';
update auth.sessions set not_after = now() - interval '1 minute' where id = 'b0300000-0000-4000-8000-000000000101';
set local role authenticated;
select throws_ok('select public.admin_overview()', '42501', 'admin access required', 'Expired session denied with existing claims');

reset role;
update auth.sessions set not_after = null, created_at = now() - interval '12 hours'
where id = 'b0300000-0000-4000-8000-000000000101';
set local role authenticated;
select throws_ok('select public.admin_access()', '42501', 'admin access required', 'A refreshed session cannot extend the absolute Admin lifetime');

reset role;
update auth.sessions set created_at = now() where id = 'b0300000-0000-4000-8000-000000000101';
update auth.users set email = 'moved-operator@example.invalid' where id = 'b0300000-0000-4000-8000-000000000001';
set local role authenticated;
select throws_ok('select public.admin_access()', '42501', 'admin access required', 'A changed email invalidates the designation without waiting for new claims');

reset role;
update auth.users set email = 'admin-operator@example.invalid' where id = 'b0300000-0000-4000-8000-000000000001';
delete from auth.sessions where id = 'b0300000-0000-4000-8000-000000000101';
set local role authenticated;
select throws_ok('select public.admin_access()', '42501', 'admin access required', 'A revoked session is denied even with existing password claims');

reset role;
select * from finish();
rollback;
