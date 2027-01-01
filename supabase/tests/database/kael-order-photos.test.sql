begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000c1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000c2', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000c3', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000c4', 'authenticated', 'authenticated');
insert into auth.sessions (id, user_id, created_at)
select ('00000000-0000-4000-9000-0000000000' || s)::uuid, ('00000000-0000-4000-8000-0000000000' || s)::uuid, now()
from unnest(array['a1', 'b2', 'c1', 'c2', 'c3', 'c4']) s;
insert into public.worker_access_grants (user_id)
select ('00000000-0000-4000-8000-0000000000c' || n)::uuid from generate_series(1, 4) n;
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active)
select ('00000000-0000-4000-8000-0000000000c' || n)::uuid, 'local_fixture', true from generate_series(1, 4) n;
insert into public.consent_events (user_id, purpose, granted, policy_version)
select ('00000000-0000-4000-8000-0000000000' || s)::uuid, 'ai_sharing', true, '2026-11-09' from unnest(array['a1', 'b2']) s;
insert into public.kael_conversations (id, owner_id, mode) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'client'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000b2', 'client');
insert into public.kael_tasks (id, conversation_id, owner_id, title, kind, status, summary, artifact) values
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'Sửa vòi bếp', 'service_request', 'running', '',
    '{"effect_required":true,"draft":{"description":"Vòi bếp rỉ nước","location":"Quận 1","preferred_time":"Sáng mai","service_id":"water","missing":[]},
      "photos":{"status":"requested","asks":1,"view":{"id":"40000000-0000-4000-8000-000000000001","task_id":"30000000-0000-4000-8000-000000000001","prompt":"Cho mình xem ảnh vòi bếp","max":3}}}');
update nestscout_private.kael_intelligence_policy set enabled = true where id;

create function pg_temp.act_as(p_suffix text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', '00000000-0000-4000-8000-0000000000' || p_suffix,
    'session_id', '00000000-0000-4000-9000-0000000000' || p_suffix, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.act_as_server() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;
create function pg_temp.photo(p_name text) returns uuid language sql as $$ select (current_setting('test.' || p_name)::jsonb ->> 'id')::uuid $$;

select is_empty($$
  select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.proname in ('kael_photo_reserve', 'kael_edge_start_photos_run', 'kael_vision_reserve', 'kael_vision_authorize_photos', 'kael_vision_close_photos',
      'kael_order_photo_args', 'kael_release_draft_photos', 'worker_visible_requests')
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))
$$, 'Clients cannot call the photo admission, spending or visibility internals');

select pg_temp.act_as_server();
set local role service_role;
select is(public.kael_photo_reserve('00000000-0000-4000-8000-0000000000a1', gen_random_uuid(), null, repeat('a', 64), 100) ->> 'status', 'invalid',
  'A scene photo belongs to an existing conversation');
select is(public.kael_photo_reserve('00000000-0000-4000-8000-0000000000b2', gen_random_uuid(), '10000000-0000-4000-8000-000000000001', repeat('a', 64), 100) ->> 'status', 'invalid',
  'Another customer cannot reserve a photo in this conversation');
select set_config('test.p' || n, public.kael_photo_reserve('00000000-0000-4000-8000-0000000000a1', ('20000000-0000-4000-8000-00000000000' || n)::uuid,
  '10000000-0000-4000-8000-000000000001', repeat(n::text, 64), 100)::text, true) from generate_series(1, 4) n;
select set_config('test.foreign', public.kael_photo_reserve('00000000-0000-4000-8000-0000000000b2', '20000000-0000-4000-8000-000000000005',
  '10000000-0000-4000-8000-000000000002', repeat('5', 64), 100)::text, true);
select is(current_setting('test.p1')::jsonb ->> 'path', 'scene/' || (current_setting('test.p1')::jsonb ->> 'id') || '.png', 'A scene photo path carries no account id');
select is(public.kael_photo_reserve('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001', repeat('1', 64), 100), current_setting('test.p1')::jsonb, 'A retried upload keeps the same photo');
reset role;
insert into storage.objects (bucket_id, name, metadata)
select 'kael-media', current_setting('test.' || s)::jsonb ->> 'path', '{"mimetype":"image/png","size":100}'::jsonb from unnest(array['p1', 'p2', 'p3', 'p4', 'foreign']) s;
set local role service_role;
select is((select count(*)::integer from unnest(array['p1', 'p2', 'p3', 'p4']) s where public.kael_media_uploaded('00000000-0000-4000-8000-0000000000a1', pg_temp.photo(s))), 4,
  'The four photos are uploaded');
select is(public.kael_media_uploaded('00000000-0000-4000-8000-0000000000b2', pg_temp.photo('foreign')), true, 'The other customer photo is uploaded');
reset role;

create function pg_temp.start_photos(p_owner text, p_ids uuid[], p_request text default '21000000-0000-4000-8000-000000000001', p_attempt integer default 1) returns text language sql as $$
  select public.kael_edge_start_photos_run(('00000000-0000-4000-8000-0000000000' || p_owner)::uuid, null, p_request::uuid,
    '10000000-0000-4000-8000-000000000001', 'Mình gửi ảnh hiện trường.', p_ids, 'edge-90000000-0000-4000-8000-00000000000' || p_attempt) ->> 'status';
$$;
set local role service_role;
select is(pg_temp.start_photos('a1', '{}'), 'invalid', 'A photo turn needs a photo');
select is(pg_temp.start_photos('a1', array[pg_temp.photo('p1'), pg_temp.photo('p2'), pg_temp.photo('p3'), pg_temp.photo('p4')]), 'invalid', 'A fourth photo is refused');
select is(pg_temp.start_photos('a1', array[pg_temp.photo('p1'), pg_temp.photo('p1')]), 'invalid', 'The same photo cannot be sent twice');
select is(pg_temp.start_photos('a1', array[pg_temp.photo('p1'), pg_temp.photo('foreign')]), 'invalid', 'A photo of another account is refused');
select is(pg_temp.start_photos('b2', array[pg_temp.photo('foreign')]), 'invalid', 'Another account cannot post into this conversation');
select is(pg_temp.start_photos('a1', array[pg_temp.photo('p2'), pg_temp.photo('p1')]), 'started', 'Two photos start one turn');
select is(pg_temp.start_photos('a1', array[pg_temp.photo('p2'), pg_temp.photo('p1')]), 'started', 'An attempt that missed its answer gets the same turn back');
select is(pg_temp.start_photos('a1', array[pg_temp.photo('p2'), pg_temp.photo('p1')], p_attempt => 2), 'replay', 'The same turn replays');
select is(pg_temp.start_photos('a1', array[pg_temp.photo('p1'), pg_temp.photo('p2')], p_attempt => 2), 'invalid', 'A replay cannot reorder the photos');
select is(pg_temp.start_photos('a1', array[pg_temp.photo('p3')], '21000000-0000-4000-8000-000000000002'), 'busy', 'A second turn waits for the first');
reset role;
select set_config('test.run', (select id::text from public.kael_runs where request_id = '21000000-0000-4000-8000-000000000001'), true);
select is((select array_agg(m.id order by m.position) from public.kael_media m join public.kael_messages x on x.id = m.message_id where x.run_id = current_setting('test.run')::uuid),
  array[pg_temp.photo('p2'), pg_temp.photo('p1')], 'The photos keep the order the customer sent them in');

create function pg_temp.authorize_photos(p_ids uuid[], p_hash text) returns jsonb language sql as $$
  select public.kael_vision_authorize_photos('00000000-0000-4000-8000-0000000000a1', current_setting('test.run')::uuid, p_ids, p_hash);
$$;
set local role service_role;
select throws_ok($$select pg_temp.authorize_photos(array[pg_temp.photo('p2')], null)$$, '42501', 'run lease not held', 'Photo spending needs the run lease');
select set_config('request.headers', '{"x-kael-lease":"edge-90000000-0000-4000-8000-000000000001:1"}', true);
select is(pg_temp.authorize_photos(array[pg_temp.photo('p2'), pg_temp.photo('p1')], repeat('b', 64)), null::jsonb, 'A disabled vision policy authorizes no spending');
reset role;
update nestscout_private.kael_vision_policy set enabled = true, price_checked_at = clock_timestamp() where singleton;
set local role service_role;
select is(pg_temp.authorize_photos(array[pg_temp.photo('p2'), pg_temp.photo('p3')], repeat('b', 64)), null::jsonb, 'A photo outside this turn cannot be paid for');
select is(pg_temp.authorize_photos(array[pg_temp.photo('p2'), pg_temp.photo('p1'), pg_temp.photo('p2'), pg_temp.photo('p1')], repeat('b', 64)), null::jsonb,
  'More than three photos cannot be paid for');
select isnt(pg_temp.authorize_photos(array[pg_temp.photo('p2'), pg_temp.photo('p1')], repeat('b', 64)), null::jsonb, 'The photos of the turn are read in one paid call');
select is(pg_temp.authorize_photos(array[pg_temp.photo('p2'), pg_temp.photo('p1')], repeat('b', 64)), null::jsonb, 'The same call cannot be paid for twice');
select is(public.kael_vision_authorize('00000000-0000-4000-8000-0000000000a1', current_setting('test.run')::uuid, pg_temp.photo('p2'), repeat('c', 64)), null::jsonb,
  'The single image path still refuses a leased turn');
reset role;
select is((select sum(reserved_micro_usd)::bigint from nestscout_private.kael_vision_reservations), 333333::bigint, 'One reading reserves one bounded debit');
set local storage.allow_delete_query = 'true';
select throws_ok($$delete from storage.objects where bucket_id = 'kael-media' and name = current_setting('test.p1')::jsonb ->> 'path'$$, '55000', null,
  'The second photo of an unsettled reading cannot be deleted');
set local role service_role;
select is(public.kael_vision_close_photos('00000000-0000-4000-8000-0000000000a1', current_setting('test.run')::uuid, repeat('b', 64)), true, 'A received answer settles the reading');
reset role;
select is((select bool_and(outcome_resolved) from nestscout_private.kael_vision_reservations), true, 'The reading no longer blocks the next one');

select pg_temp.act_as('a1');
set local role authenticated;
select is(public.kael_conversation_state('client') #>> '{photo_request,task_id}', '30000000-0000-4000-8000-000000000001', 'Reopening the chat restores the open photo box');
select is((select x -> 'media_ids' from jsonb_array_elements(public.kael_conversation_state('client') -> 'messages') x),
  jsonb_build_array(pg_temp.photo('p2'), pg_temp.photo('p1')), 'One message carries both photos in order');
select is(jsonb_array_length(public.kael_conversation_state('client') -> 'messages'), 1, 'Several photos do not repeat the message');
reset role;

select pg_temp.act_as_server();
update public.kael_tasks set artifact = jsonb_set(artifact, '{photos}', jsonb_build_object('status', 'read', 'asks', 1,
  'media_ids', jsonb_build_array(pg_temp.photo('p2'), pg_temp.photo('p1')), 'note', 'Một vòi bếp, đọng nước ở chân vòi')) where id = '30000000-0000-4000-8000-000000000001';
create function pg_temp.approve(p_extra jsonb) returns jsonb language sql as $$
  select public.kael_request_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.run')::uuid, '30000000-0000-4000-8000-000000000001', 1,
    'service_request_submit', '{"task_id":"30000000-0000-4000-8000-000000000001","description":"Vòi bếp rỉ nước","location":"Quận 1","preferred_time":"Sáng mai","service_id":"water"}'::jsonb || p_extra,
    repeat('a', 64), 'Gửi yêu cầu dịch vụ', '{}'::jsonb, 600);
$$;
set local role service_role;
select is(pg_temp.approve('{}') ->> 'status', 'invalid', 'A confirmation cannot drop the photos of the draft');
select is(pg_temp.approve(jsonb_build_object('photos', jsonb_build_array(pg_temp.photo('p2'), pg_temp.photo('p1')), 'photo_note', 'Lời khác')) ->> 'status', 'invalid',
  'A confirmation cannot carry words Kael did not save');
select is(pg_temp.approve(jsonb_build_object('photos', jsonb_build_array(pg_temp.photo('p3')), 'photo_note', 'Một vòi bếp, đọng nước ở chân vòi')) ->> 'status', 'invalid',
  'A confirmation cannot swap the photos');
select set_config('test.approval', pg_temp.approve(jsonb_build_object('photos', jsonb_build_array(pg_temp.photo('p2'), pg_temp.photo('p1')),
  'photo_note', 'Một vòi bếp, đọng nước ở chân vòi')) ->> 'approval_id', true);
select isnt(nullif(current_setting('test.approval'), ''), null, 'The saved photos and note open the confirmation');
reset role;
create function pg_temp.order_args(p_service text) returns jsonb language sql as $$
  select nestscout_private.kael_order_photo_args('00000000-0000-4000-8000-0000000000a1', current_setting('test.approval')::uuid,
    E'Vòi bếp rỉ nước\nThời gian mong muốn: Sáng mai', 'Quận 1', p_service) -> 'photos';
$$;
select is(pg_temp.order_args('water'), null::jsonb, 'A confirmation the customer has not given yet brings no photo');
set local role service_role;
select is(public.kael_consume_approval('00000000-0000-4000-8000-0000000000a1', current_setting('test.run')::uuid, current_setting('test.approval')::uuid, repeat('a', 64),
  array['service_request_submit'], 'approve') ->> 'status', 'ok', 'The customer confirms');
reset role;
select is(pg_temp.order_args('water'), jsonb_build_array(pg_temp.photo('p2'), pg_temp.photo('p1')), 'The given confirmation brings its photos');
select is(pg_temp.order_args('aircon'), null::jsonb, 'A confirmation brings no photo to another category');
set local role service_role;
select is(public.kael_finish_run('00000000-0000-4000-8000-0000000000a1', current_setting('test.run')::uuid, 'completed', 'Mình đã xem ảnh.', true, null, null, 0, 0, 1, null), true, 'The photo turn ends');
select is(pg_temp.start_photos('a1', array[pg_temp.photo('p3')], '21000000-0000-4000-8000-000000000003'), 'started', 'One photo is enough for a turn');
reset role;
select pg_temp.act_as('a1');
set local role authenticated;
select is((select x -> 'media_ids' from jsonb_array_elements(public.kael_conversation_state('client') -> 'messages') x where x ->> 'media_id' = pg_temp.photo('p3')::text),
  jsonb_build_array(pg_temp.photo('p3')), 'A single scene photo is still marked as one');
select is((select count(*)::integer from storage.objects where bucket_id = 'kael-media' and name = current_setting('test.p3')::jsonb ->> 'path'), 1, 'The customer can reopen it in the chat');
reset role;
select pg_temp.act_as_server();
select set_config('test.run', (select id::text from public.kael_runs where request_id = '21000000-0000-4000-8000-000000000003'), true);
select set_config('request.headers', (select jsonb_build_object('x-kael-lease', holder || ':' || epoch)::text from nestscout_private.kael_durable_runs
  where run_id = current_setting('test.run')::uuid), true);
update nestscout_private.kael_vision_reservations set outcome_resolved = false, media_ids = '{}' where payload_hash = repeat('b', 64);
set local role service_role;
select isnt(pg_temp.authorize_photos(array[pg_temp.photo('p3')], repeat('d', 64)), null::jsonb, 'A single image cut off long ago does not stop the photo box from being read');
reset role;
select is((select outcome_resolved from nestscout_private.kael_vision_reservations where payload_hash = repeat('d', 64)), false, 'A reading in progress stays open');
update public.kael_runs set status = 'interrupted', finished_at = clock_timestamp(), error_code = 'stale' where id = current_setting('test.run')::uuid;
select is((select outcome_resolved from nestscout_private.kael_vision_reservations where payload_hash = repeat('d', 64)), true, 'A crash during the reading does not block the next one');
select is((select sum(reserved_micro_usd)::bigint from nestscout_private.kael_vision_reservations), 666666::bigint, 'The interrupted reading still counts as spent');

select pg_temp.act_as('b2');
set local role authenticated;
select set_config('test.other_order', public.submit_service_request(current_setting('test.approval')::uuid, E'Vòi bếp rỉ nước\nThời gian mong muốn: Sáng mai', 'Quận 1', 'water')::text, true);
select is((select photo_note || photos_locked::text from public.service_requests), 'false', 'A stolen confirmation id brings no photo and no Kael words');
select is_empty($$select 1 from public.request_photos$$, 'A stolen confirmation id attaches nothing');
reset role;
select pg_temp.act_as('a1');
set local role authenticated;
select throws_ok($$insert into public.service_requests (submission_key, description, photo_note) values (gen_random_uuid(), 'Tự viết', 'Kael nói')$$, '42501', null, 'A customer cannot write Kael words');
select throws_ok($$insert into public.service_requests (submission_key, description, photos_locked) values (gen_random_uuid(), 'Tự viết', true)$$, '42501', null, 'A customer cannot set the photo lock');
select set_config('test.plain', public.submit_service_request(gen_random_uuid(), 'Vòi bếp rỉ nước', 'Quận 1', 'water')::text, true);
select is((select photo_note || photos_locked::text from public.service_requests), 'false', 'An order without a Kael confirmation stays as before');
select set_config('test.order', public.submit_service_request(current_setting('test.approval')::uuid, E'Vòi bếp rỉ nước\nThời gian mong muốn: Sáng mai', 'Quận 1', 'water')::text, true);
select is((select photo_note from public.service_requests where id = current_setting('test.order')::uuid), 'Một vòi bếp, đọng nước ở chân vòi', 'The order keeps what Kael saw');
select is((select array_agg(media_id order by position) from public.request_photos where request_id = current_setting('test.order')::uuid),
  array[pg_temp.photo('p2'), pg_temp.photo('p1')], 'The order holds the photos in the order they were sent');
select is(public.submit_service_request(current_setting('test.approval')::uuid, E'Vòi bếp rỉ nước\nThời gian mong muốn: Sáng mai', 'Quận 1', 'water')::text, current_setting('test.order'), 'A repeated confirmation returns the same order');
select is((select count(*)::integer from public.request_photos), 2, 'A repeated confirmation attaches nothing twice');
select throws_ok(format($$select public.add_request_photo(%L, %L)$$, current_setting('test.order'),
  '00000000-0000-4000-8000-0000000000a1/' || current_setting('test.order') || '/late.jpg'), '22023', 'photos locked', 'The photos are locked once the order exists');
reset role;

insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
select '50000000-0000-4000-8000-000000000001', current_setting('test.order')::uuid, coalesce(max(version), 0) + 1, 'Synthetic scope', 100, 'VND', now() + interval '1 day', now(),
  '00000000-0000-4000-8000-0000000000a1' from public.service_quotes where request_id = current_setting('test.order')::uuid;
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state)
select ('60000000-0000-4000-8000-00000000000' || n)::uuid, current_setting('test.order')::uuid, '50000000-0000-4000-8000-000000000001', ('00000000-0000-4000-8000-0000000000c' || n)::uuid,
  case n when 3 then now() - interval '1 minute' else now() + interval '1 day' end, case n when 2 then 'declined' else 'open' end
from generate_series(1, 3) n;

create function pg_temp.readable() returns integer language sql as $$ select count(*)::integer from storage.objects where bucket_id = 'kael-media' $$;
select pg_temp.act_as('c1');
set local role authenticated;
select is((select photos from public.worker_job_cards()), array[current_setting('test.p2')::jsonb ->> 'path', current_setting('test.p1')::jsonb ->> 'path'], 'An invited worker gets the photos on the new job card');
select is((select service_id || '|' || photo_note from public.worker_job_cards()), 'water|Một vòi bếp, đọng nước ở chân vòi', 'The card names the service and what Kael saw');
select is(pg_temp.readable(), 2, 'An invited worker opens only the photos of the order');
select is_empty($$select 1 from public.request_photos$$, 'A worker cannot list photo rows');
select is_empty($$select 1 from public.kael_media$$, 'A worker cannot list the customer chat media');
select set_config('request.jwt.claims', jsonb_set(current_setting('request.jwt.claims')::jsonb, '{is_anonymous}', 'true')::text, true);
select is(pg_temp.readable(), 0, 'An anonymous session opens nothing');
select pg_temp.act_as('c2');
select is(pg_temp.readable(), 0, 'A worker who declined loses the photos');
select pg_temp.act_as('c3');
select is(pg_temp.readable(), 0, 'An expired invitation loses the photos');
select pg_temp.act_as('c4');
select is(pg_temp.readable(), 0, 'A worker without an invitation sees no photo');
select pg_temp.act_as('b2');
select is(pg_temp.readable(), 1, 'Another customer sees only their own photo');
reset role;
update auth.sessions set not_after = now() - interval '1 second' where id = '00000000-0000-4000-9000-0000000000c1';
select pg_temp.act_as('c1');
set local role authenticated;
select is(pg_temp.readable(), 0, 'A revoked worker session opens nothing');
reset role;
update auth.sessions set not_after = null where id = '00000000-0000-4000-9000-0000000000c1';
update public.service_invitations set state = 'accepted' where id = '60000000-0000-4000-8000-000000000001';
set local role authenticated;
select is(pg_temp.readable(), 0, 'An accepted offer alone is not a job');
reset role;
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, version) values
  ('70000000-0000-4000-8000-000000000001', current_setting('test.order')::uuid, '50000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000c1', 'assigned', 1);
set local role authenticated;
select is(pg_temp.readable(), 2, 'The assigned worker keeps the photos');
reset role;
create temporary table released_job as select * from public.service_jobs where id = '70000000-0000-4000-8000-000000000001';
delete from public.service_jobs where id = '70000000-0000-4000-8000-000000000001';
set local role authenticated;
select is(pg_temp.readable(), 0, 'A worker who gives the job back loses the photos');
reset role;
insert into public.service_jobs select * from released_job;

select pg_temp.act_as_server();
set local role service_role;
select set_config('test.b_run', public.kael_edge_start_photos_run('00000000-0000-4000-8000-0000000000b2', null, '21000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000002',
  'Mình gửi ảnh máy lạnh.', array[pg_temp.photo('foreign')], 'edge-90000000-0000-4000-8000-000000000001') ->> 'run_id', true);
reset role;
select set_config('request.headers', (select jsonb_build_object('x-kael-lease', holder || ':' || epoch)::text from nestscout_private.kael_durable_runs
  where run_id = current_setting('test.b_run')::uuid), true);
insert into public.kael_tasks (id, conversation_id, owner_id, title, kind, status, summary, artifact)
select ('30000000-0000-4000-8000-00000000000' || n)::uuid, '10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000b2', 'Vệ sinh máy lạnh', 'service_request', 'running', '',
  jsonb_build_object('effect_required', true, 'draft', jsonb_build_object('description', 'Máy lạnh chảy nước', 'location', 'Quận 3', 'preferred_time', '', 'service_id', 'aircon', 'missing', '[]'::jsonb),
    'photo_danger', 'scorch', 'photos', jsonb_build_object('status', 'requested', 'asks', n - 1, 'media_ids', '[]'::jsonb, 'note', '', 'previous',
      case n when 2 then null else jsonb_build_object('status', 'unclear', 'media_ids', jsonb_build_array(pg_temp.photo('foreign')), 'note', 'Ảnh chưa đủ rõ để nhận định.') end))
from generate_series(2, 3) n;
create function pg_temp.approve_reopened(p_photos jsonb) returns jsonb language sql as $$
  select public.kael_request_approval('00000000-0000-4000-8000-0000000000b2', current_setting('test.b_run')::uuid, '30000000-0000-4000-8000-000000000003', 1, 'service_request_submit',
    '{"task_id":"30000000-0000-4000-8000-000000000003","description":"Máy lạnh chảy nước","location":"Quận 3","preferred_time":"","service_id":"aircon"}'::jsonb || p_photos,
    repeat('e', 64), 'Gửi yêu cầu dịch vụ', jsonb_build_object('Mô tả', repeat('ả', 1300), 'Kael thấy trong ảnh', repeat('ả', 240)), 600);
$$;
set local role service_role;
select is(pg_temp.approve_reopened('{"photos":[],"photo_note":""}') ->> 'status', 'invalid', 'An open second box cannot drop the first photos');
select set_config('test.b_approval', pg_temp.approve_reopened(jsonb_build_object('photos', jsonb_build_array(pg_temp.photo('foreign')), 'photo_note', 'Ảnh chưa đủ rõ để nhận định.')) ->> 'approval_id', true);
select isnt(nullif(current_setting('test.b_approval'), ''), null, 'An open second box keeps the first photos on the order, and Kael''s remark fits beside a long description');
select is(public.kael_finish_run('00000000-0000-4000-8000-0000000000b2', current_setting('test.b_run')::uuid, 'completed', 'Mình đã nhận ảnh.', true, null, null, 0, 0, 1, null), true, 'The turn ends');
reset role;
select pg_temp.act_as('b2');
set local role authenticated;
select cmp_ok(public.clear_kael_history('client'), '>', 0, 'The customer clears the chat history');
reset role;
select is((select status || '|' || (artifact ? 'photos')::text || '|' || (artifact ->> 'photo_danger') || '|' || (artifact #>> '{draft,description}') from public.kael_tasks where id = '30000000-0000-4000-8000-000000000003'),
  'running|false|scorch|Máy lạnh chảy nước', 'The complete draft survives without the erased photos and stays ready to confirm, with the danger they showed');
select is((select status from nestscout_private.kael_approvals where id = current_setting('test.b_approval')::uuid), 'superseded', 'The confirmation that needed them closes');
select is((select artifact #>> '{photos,status}' || version::text from public.kael_tasks where id = '30000000-0000-4000-8000-000000000002'), 'requested1', 'A box still waiting for photos stays open');
update nestscout_private.kael_approvals set status = 'consumed', decided_at = clock_timestamp(), effect_run_id = current_setting('test.b_run')::uuid, effect_task_version = 1
  where id = current_setting('test.b_approval')::uuid;
set local role authenticated;
select throws_ok($$select public.submit_service_request(current_setting('test.b_approval')::uuid, 'Máy lạnh chảy nước', 'Quận 3', 'aircon')$$, '22023', 'photos unavailable',
  'An order never drops a confirmed photo silently');
select is((select count(*)::integer from public.service_requests where submission_key = current_setting('test.b_approval')::uuid), 0, 'The refused order leaves nothing behind');
reset role;
update public.kael_tasks set artifact = jsonb_set(artifact, '{photos}', jsonb_build_object('status', 'read', 'media_ids', jsonb_build_array(pg_temp.photo('foreign'))))
  where id = '30000000-0000-4000-8000-000000000003';
insert into public.kael_messages (conversation_id, owner_id, run_id, seq, role, content, created_at) values
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000b2', current_setting('test.b_run')::uuid, 1, 'user', 'Tin nhắn cũ', clock_timestamp() - interval '40 days');
select pg_temp.act_as_server();
set local role service_role;
select is((public.purge_expired_data(interval '30 days', interval '30 days') ->> 'kael_messages')::integer, 1, 'Retention removes the old message');
reset role;
select is((select artifact ? 'photos' from public.kael_tasks where id = '30000000-0000-4000-8000-000000000003'), false, 'Retention releases drafts from erased photos too');

update nestscout_private.kael_approvals set outcome = 'succeeded' where id = current_setting('test.approval')::uuid;
select pg_temp.act_as('a1');
set local role authenticated;
select is(public.kael_delete_conversation('10000000-0000-4000-8000-000000000001') ->> 'deleted', 'true', 'The customer deletes the chat');
select is(pg_temp.readable(), 2, 'The order keeps its photos after the chat is gone');
reset role;
update public.kael_media set created_at = clock_timestamp() - interval '2 hours';
set local role service_role;
select pg_temp.act_as_server();
select is_empty($$select 1 from public.kael_media_cleanup_queue(10)$$, 'Cleanup needs a grace period');
reset role;
select is((select array_agg(state order by position desc) from public.kael_media where id in (pg_temp.photo('p1'), pg_temp.photo('p2'))), array['attached', 'attached'],
  'Cleanup leaves the photos of an order alone');
select is((select state from public.kael_media where id = pg_temp.photo('p3')), 'deleting', 'Cleanup still removes a photo no order uses');

insert into public.kael_media (owner_id, request_id, mode, path, content_hash, byte_size)
select '00000000-0000-4000-8000-0000000000a1', x, 'client', '00000000-0000-4000-8000-0000000000a1/' || x::text || '.png', repeat('a', 64), 100
from (select gen_random_uuid() as x from generate_series(1, 47)) ids;
insert into public.kael_conversations (id, owner_id, mode) values ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a1', 'client');
set local role service_role;
select is(public.kael_photo_reserve('00000000-0000-4000-8000-0000000000a1', gen_random_uuid(), '10000000-0000-4000-8000-000000000003', repeat('a', 64), 100) ->> 'status', 'reserved',
  'Photos kept by orders do not use up the upload quota');
select is(public.kael_photo_reserve('00000000-0000-4000-8000-0000000000a1', gen_random_uuid(), '10000000-0000-4000-8000-000000000003', repeat('a', 64), 100) ->> 'status', 'quota',
  'The quota still stops the fiftieth pending photo');
reset role;

update public.service_jobs set stage = 'completed' where id = '70000000-0000-4000-8000-000000000001';
insert into public.account_deletion_requests (user_id, requested_at) values ('00000000-0000-4000-8000-0000000000a1', clock_timestamp() - interval '20 days');
select is(nestscout_private.sweep_account_deletions(), 0, 'Account erasure waits for the photo files');
select is((select count(*)::integer from public.kael_media where owner_id = '00000000-0000-4000-8000-0000000000a1' and state <> 'deleting'), 0, 'Account erasure removes order photos too');
select pg_temp.act_as('c1');
set local role authenticated;
select is(pg_temp.readable() + cardinality((select photos from public.worker_job_cards())), 0, 'An erased account leaves no photo with the worker');
reset role;

select * from finish();
rollback;
