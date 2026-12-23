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

reset role;
select ok(not has_table_privilege(r, t, 'select'), r || ' cannot read ' || t)
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['nestscout_private.request_coordinates', 'nestscout_private.worker_coordinates', 'nestscout_private.prepared_request_places']) t;
select ok(not has_column_privilege('authenticated', 'public.service_requests', 'area_code', 'insert')
  and not has_column_privilege('authenticated', 'public.service_requests', 'area_code', 'update'), 'A client cannot write the area around the command');
insert into auth.users (id, aud, role) values ('00000000-0000-4000-8000-0000000000a7', 'authenticated', 'authenticated'), ('00000000-0000-4000-8000-0000000000a8', 'authenticated', 'authenticated');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a7","role":"authenticated"}', true);
select is((select count(*)::integer from public.service_areas), 24, 'A signed-in customer reads the area list');
select ok(public.prepare_request_place('10000000-0000-4000-8000-000000000071', 'hcm-quan-1'), 'The customer chooses an area before sending');
select ok(public.prepare_request_place('10000000-0000-4000-8000-000000000071', 'hcm-quan-7', 10.73456, 106.72049), 'The customer may change the choice before sending');
select set_config('test.area', public.submit_service_request('10000000-0000-4000-8000-000000000071', 'Leaking tap', 'Quận 7', 'water')::text, true);
select is((select area_code from public.service_requests where id = current_setting('test.area')::uuid), 'hcm-quan-7', 'The request takes the last chosen area');
select ok(not public.prepare_request_place('10000000-0000-4000-8000-000000000071', 'hcm-quan-1', 10.8, 106.8), 'A sent request cannot be moved to another area');
select is(public.submit_service_request('10000000-0000-4000-8000-000000000071', 'Leaking tap', 'Quận 7', 'water'), current_setting('test.area')::uuid, 'A replay returns the same request');
select is((select area_code from public.service_requests where id = public.submit_service_request('10000000-0000-4000-8000-000000000072', 'Leaking tap', 'Quận 7', 'water')),
  null, 'A request sent without a choice has no area');
select throws_ok($$select public.prepare_request_place(gen_random_uuid(), 'hn-ba-dinh')$$, '22023', 'invalid request', 'An unknown area is refused');
select throws_ok($$select public.prepare_request_place(gen_random_uuid(), null)$$, '22023', 'invalid request', 'A missing area is refused');
select throws_ok($$select public.prepare_request_place(gen_random_uuid(), 'hcm-quan-7', 21.03, 105.85)$$, '22023', 'invalid request', 'A position outside the served city is refused');
select throws_ok($$select public.prepare_request_place(gen_random_uuid(), 'hcm-quan-7', 10.7, null)$$, '22023', 'invalid request', 'Half a position is refused');
select is(jsonb_array_length(public.export_my_data() -> 'request_locations'), 1, 'The customer data export includes the stored position');
reset role;
select is((select latitude || ',' || longitude from nestscout_private.request_coordinates where request_id = current_setting('test.area')::uuid), '10.735,106.720', 'The stored position is rounded to about one hundred metres');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a8","role":"authenticated"}', true);
select is(public.forget_my_locations(), 0, 'Another customer cannot erase that position');
select ok(public.prepare_request_place('10000000-0000-4000-8000-000000000073', 'hcm-quan-1', 10.77, 106.7), 'Another customer prepares a place');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a7","role":"authenticated","is_anonymous":true}', true);
select throws_ok($$select public.prepare_request_place(gen_random_uuid(), 'hcm-quan-7')$$, '42501', 'authentication required', 'A guest cannot prepare a place');
select throws_ok($$select public.forget_my_locations()$$, '42501', 'authentication required', 'A guest cannot call the erasure command');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a7","role":"authenticated"}', true);
select is((select area_code from public.service_requests where id = public.submit_service_request('10000000-0000-4000-8000-000000000073', 'Leaking tap', 'Quận 1', 'water')),
  null, 'A submission key never picks up a place prepared by someone else');
select lives_ok($$select public.prepare_request_place('10000000-0000-4000-8000-000000000074', 'hcm-quan-7', 10.735, 106.72)$$, 'A second place is prepared');
select is(public.forget_my_locations(), 1, 'The customer erases their stored position');
select lives_ok($$select public.submit_service_request('10000000-0000-4000-8000-000000000074', 'Leaking tap', 'Quận 7', 'water')$$, 'The prepared request is sent after the erasure');
select count(public.prepare_request_place(gen_random_uuid(), 'hcm-quan-7')) from generate_series(1, 12);
reset role;
select is((select r.area_code || coalesce(c.latitude::text, ' without position') from public.service_requests r left join nestscout_private.request_coordinates c on c.request_id = r.id
  where r.submission_key = '10000000-0000-4000-8000-000000000074'), 'hcm-quan-7 without position', 'Erasure also clears a position that was prepared but not sent');
select is((select count(*)::integer from nestscout_private.prepared_request_places where owner_id = '00000000-0000-4000-8000-0000000000a7'), 10, 'Unsent places are limited per customer');
update nestscout_private.prepared_request_places set created_at = clock_timestamp() - interval '25 hours' where owner_id = '00000000-0000-4000-8000-0000000000a7';

insert into public.service_requests (id, owner_id, submission_key, description, area_code, cancelled_at, cancelled_by)
  select ('10000000-0000-4000-8000-00000000008' || n)::uuid, '00000000-0000-4000-8000-0000000000a8', gen_random_uuid(), 'Old request', 'hcm-quan-7',
    case n when 1 then clock_timestamp() - interval '31 days' when 2 then clock_timestamp() - interval '29 days' end,
    case when n < 3 then '00000000-0000-4000-8000-0000000000a8'::uuid end
  from generate_series(1, 4) n;
insert into nestscout_private.request_coordinates (request_id, latitude, longitude, created_at)
  select ('10000000-0000-4000-8000-00000000008' || n)::uuid, 10.7, 106.7, clock_timestamp() - case n when 3 then interval '91 days' else interval '60 days' end from generate_series(1, 4) n;
select is(nestscout_private.purge_request_coordinates(), 2, 'The purge removes positions 30 days after cancellation and 90 days after an unanswered request');
select is((select count(*)::integer from nestscout_private.prepared_request_places), 1, 'Places that were never sent are purged after a day');
select is((select array_agg(right(request_id::text, 1) order by request_id) from nestscout_private.request_coordinates where request_id::text like '10000000-0000-4000-8000-00000000008%'),
  array['2', '4'], 'Recent and open requests keep their position');
select is((select count(*)::integer from cron.job where jobname = 'nestscout-request-coordinate-purge' and active), 1, 'The purge is scheduled once');

select * from finish();
rollback;
