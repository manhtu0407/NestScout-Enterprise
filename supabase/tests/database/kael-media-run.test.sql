begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select isnt(public.set_consent('ai_sharing', true, '2026-11-09'), null, 'Image-only customer consents');
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select set_config('test.media', public.kael_media_reserve('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001',
  null, 'client', repeat('a', 64), 100)::text, true);
reset role;
insert into storage.objects (bucket_id, name, metadata)
values ('kael-media', current_setting('test.media')::jsonb ->> 'path', '{"mimetype":"image/png","size":100}'::jsonb);
select set_config('test.request_count', (select count(*)::text from public.service_requests), true);
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.kael_media_uploaded('00000000-0000-4000-8000-0000000000a1', (current_setting('test.media')::jsonb ->> 'id')::uuid), true, 'Media is ready to bind');
select set_config('test.run', public.kael_durable_start_media_run('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001',
  null, 'client', '', (current_setting('test.media')::jsonb ->> 'id')::uuid, 'test-holder', 30)::text, true);
select is(current_setting('test.run')::jsonb ->> 'status', 'started', 'An image-only message starts a durable run');
select is((select content from public.kael_messages where run_id = (current_setting('test.run')::jsonb ->> 'run_id')::uuid and role = 'user'),
  '', 'Image-only history contains no fabricated description');
select is((select state from public.kael_media where id = (current_setting('test.media')::jsonb ->> 'id')::uuid), 'attached', 'Media is attached in the start transaction');
select is(public.kael_media_for_run('00000000-0000-4000-8000-0000000000a1', (current_setting('test.run')::jsonb ->> 'run_id')::uuid,
  (current_setting('test.media')::jsonb ->> 'id')::uuid) ->> 'id', current_setting('test.media')::jsonb ->> 'id', 'The matching run resolves its attached media');
select is(public.kael_media_for_run('00000000-0000-4000-8000-0000000000a1', gen_random_uuid(),
  (current_setting('test.media')::jsonb ->> 'id')::uuid), null::jsonb, 'A different run cannot resolve the media');
select is(public.kael_durable_start_media_run('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001',
  null, 'client', '', (current_setting('test.media')::jsonb ->> 'id')::uuid, 'test-holder', 30) ->> 'status', 'replay', 'The identical request replays');
select is(public.kael_durable_start_media_run('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001',
  null, 'client', 'different', (current_setting('test.media')::jsonb ->> 'id')::uuid, 'test-holder', 30) ->> 'status', 'invalid', 'A replay cannot replace the user text');
select set_config('test.image_message', (select id::text from public.kael_messages where run_id = (current_setting('test.run')::jsonb ->> 'run_id')::uuid and role = 'user'), true);
select set_config('request.headers', '{"x-kael-lease":"test-holder:1"}', true);
select is(public.kael_finish_run('00000000-0000-4000-8000-0000000000a1', (current_setting('test.run')::jsonb ->> 'run_id')::uuid,
  'completed', 'Đã xem', true, null, null, 1, 1, 1, null), true, 'The original image run completes');
select set_config('request.headers', '{}', true);
select set_config('test.followup', public.kael_durable_start_run('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000002',
  (current_setting('test.run')::jsonb ->> 'conversation_id')::uuid, 'client', 'Còn gì nữa?', 'test-holder', 30)::text, true);
select is(public.kael_media_for_run('00000000-0000-4000-8000-0000000000a1', (current_setting('test.followup')::jsonb ->> 'run_id')::uuid,
  (current_setting('test.media')::jsonb ->> 'id')::uuid) ->> 'id', current_setting('test.media')::jsonb ->> 'id', 'A later run can retrieve earlier media in the same conversation');
select is(public.kael_media_for_history('00000000-0000-4000-8000-0000000000a1', (current_setting('test.followup')::jsonb ->> 'run_id')::uuid,
  array[current_setting('test.image_message')::uuid]) -> 0 ->> 'id', current_setting('test.media')::jsonb ->> 'id', 'Selected history preserves the attachment association');
select is(public.kael_media_for_history('00000000-0000-4000-8000-0000000000a1', (current_setting('test.followup')::jsonb ->> 'run_id')::uuid,
  array[gen_random_uuid()]), '[]'::jsonb, 'Unselected media is not returned');
select set_config('test.other', public.kael_durable_start_run('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000003',
  null, 'client', 'Khác', 'test-holder', 30)::text, true);
select is(public.kael_media_for_run('00000000-0000-4000-8000-0000000000a1', (current_setting('test.other')::jsonb ->> 'run_id')::uuid,
  (current_setting('test.media')::jsonb ->> 'id')::uuid), null::jsonb, 'Another conversation cannot resolve the image');
select is(public.kael_media_for_history('00000000-0000-4000-8000-0000000000a1', (current_setting('test.other')::jsonb ->> 'run_id')::uuid,
  array[current_setting('test.image_message')::uuid]), '[]'::jsonb, 'Another conversation cannot load image history');
reset role;
set constraints kael_empty_message_requires_media, kael_media_preserves_empty_message immediate;
select throws_ok(format($sql$insert into public.kael_messages (conversation_id, owner_id, run_id, seq, role, content)
  values (%L, %L, %L, 99, 'user', '')$sql$, current_setting('test.run')::jsonb ->> 'conversation_id',
  '00000000-0000-4000-8000-0000000000a1', current_setting('test.run')::jsonb ->> 'run_id'),
  '23514', 'empty message requires attached media', 'An unattached empty message is rejected');
select is((select count(*)::integer from public.service_requests), current_setting('test.request_count')::integer, 'Vision admission creates no business request');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select is((select count(*)::integer from public.kael_media where message_id is not null), 1, 'The owner can reopen the message attachment relationship');
select is(public.kael_open_conversation((current_setting('test.run')::jsonb ->> 'conversation_id')::uuid, 'client') -> 'messages' -> 0 ->> 'media_id',
  current_setting('test.media')::jsonb ->> 'id', 'The owner can reopen the image reference in the conversation snapshot');
select is(public.kael_media_discard((current_setting('test.media')::jsonb ->> 'id')::uuid), false, 'An attached image cannot be discarded as an abandoned upload');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);
select throws_ok(format('select public.kael_open_conversation(%L::uuid, %L)', current_setting('test.run')::jsonb ->> 'conversation_id', 'client'),
  '22023', 'conversation unavailable', 'Another account cannot reopen an image conversation');
select is(nestscout_private.kael_snapshot_with_media(jsonb_build_object('conversation_id', current_setting('test.run')::jsonb ->> 'conversation_id',
  'messages', jsonb_build_array(jsonb_build_object('id', current_setting('test.image_message'))))) -> 'messages' -> 0 ->> 'media_id',
  null::text, 'A forged snapshot cannot reveal another account image');
reset role;
select * from finish();
rollback;
