begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000a2', 'authenticated', 'authenticated');

set local role anon;
select throws_ok($$insert into public.service_requests (submission_key, description) values (gen_random_uuid(), 'Need help')$$,
  '42501', null, 'An unauthenticated client cannot insert a request');
select throws_ok($$select public.submit_service_request(gen_random_uuid(), 'Need help')$$,
  '42501', null, 'An unauthenticated client cannot call the request command');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","is_anonymous":true}', true);
select throws_ok($$insert into public.service_requests (submission_key, description) values (gen_random_uuid(), 'Need help')$$,
  '42501', null, 'A guest session cannot insert a request directly');
select throws_ok($$select public.submit_service_request(gen_random_uuid(), 'Need help')$$,
  '42501', 'authentication required', 'A guest session cannot call the request command');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok(format($$insert into public.service_requests (submission_key, description) values (gen_random_uuid(), %L)$$, repeat('x', 4001)),
  '23514', null, 'A direct insert enforces the description length limit');
select throws_ok(format($$select public.submit_service_request(gen_random_uuid(), %L)$$, repeat('x', 4001)),
  '22023', 'invalid request', 'The command enforces the same description length limit');
select throws_ok($$insert into public.service_requests (submission_key, description) values (gen_random_uuid(), '   ')$$,
  '23514', null, 'A direct insert refuses a blank description');
select throws_ok($$select public.submit_service_request(gen_random_uuid(), '   ')$$,
  '22023', 'invalid request', 'The command refuses a blank description');
select throws_ok($$insert into public.service_requests (submission_key, description) values (gen_random_uuid(), ' padded ')$$,
  '23514', null, 'A direct insert refuses an untrimmed description');
select lives_ok($$select public.submit_service_request('10000000-0000-4000-8000-000000000001', ' padded ')$$,
  'The command trims the description before storing it');
select is((select description from public.service_requests where submission_key = '10000000-0000-4000-8000-000000000001'), 'padded',
  'The stored description is trimmed');
select lives_ok($$insert into public.service_requests (submission_key, description) values ('10000000-0000-4000-8000-000000000002', 'Direct request')$$,
  'A direct insert of valid input is accepted for the caller');
select throws_ok($$insert into public.service_requests (submission_key, description) values ('10000000-0000-4000-8000-000000000002', 'Direct request')$$,
  '23505', null, 'A direct insert cannot replay a key');
select is(public.submit_service_request('10000000-0000-4000-8000-000000000001', 'padded'),
  (select id from public.service_requests where submission_key = '10000000-0000-4000-8000-000000000001'),
  'The command replays a key with the original request');
select throws_ok($$insert into public.service_requests (id, submission_key, description) values (gen_random_uuid(), gen_random_uuid(), 'Need help')$$,
  '42501', null, 'A direct insert cannot choose the request identifier');
select throws_ok($$insert into public.service_requests (created_at, submission_key, description) values ('2000-01-01', gen_random_uuid(), 'Need help')$$,
  '42501', null, 'A direct insert cannot choose the creation time');
select throws_ok($$insert into public.service_requests (owner_id, submission_key, description)
  values ('00000000-0000-4000-8000-0000000000a2', gen_random_uuid(), 'Need help')$$,
  '42501', null, 'A direct insert cannot name another owner');
select is((select count(*)::integer from public.service_requests where owner_id = '00000000-0000-4000-8000-0000000000a1'), 2,
  'Both paths produce requests owned by the caller');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a2","role":"authenticated"}', true);
select lives_ok($$select public.submit_service_request('10000000-0000-4000-8000-000000000001', 'Other Customer request')$$,
  'Another Customer may use the same key value for their own request');
select is((select count(*)::integer from public.service_requests), 1, 'A Customer reads only their own requests');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select public.submit_service_request(('10000000-0000-4000-8000-00000000010' || n)::uuid, 'Limit fixture') from generate_series(1, 3) n;
select throws_ok($$select public.submit_service_request('10000000-0000-4000-8000-000000000104', 'Limit fixture')$$, '22023', 'open request limit', 'A sixth open request is refused');
select throws_ok($$insert into public.service_requests (submission_key, description) values ('10000000-0000-4000-8000-000000000104', 'Limit fixture')$$,
  '22023', 'open request limit', 'A direct insert meets the same limit');
select lives_ok($$select public.submit_service_request('10000000-0000-4000-8000-000000000103', 'Limit fixture')$$, 'A retry of an existing request still succeeds at the limit');
select public.cancel_service_request(id) from public.service_requests;
select public.submit_service_request(('10000000-0000-4000-8000-00000000011' || n)::uuid, 'Limit fixture') from generate_series(1, 5) n;
select public.cancel_service_request(id) from public.service_requests where cancelled_at is null;
select throws_ok($$select public.submit_service_request('10000000-0000-4000-8000-000000000116', 'Limit fixture')$$, '22023', 'daily request limit', 'An eleventh request in one day is refused');
reset role;
update public.service_requests set created_at = created_at - interval '1 day' where owner_id = '00000000-0000-4000-8000-0000000000a1';
set local role authenticated;
select lives_ok($$select public.submit_service_request('10000000-0000-4000-8000-000000000116', 'Limit fixture')$$, 'The daily limit resets the next day');
reset role;

select * from finish();
rollback;
