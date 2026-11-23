begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000c1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000c2', 'authenticated', 'authenticated');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select isnt(public.set_consent('ai_sharing', true, '2026-11-09'), null, 'Image customer consents');
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select set_config('test.media', public.kael_media_reserve('00000000-0000-4000-8000-0000000000c1', '30000000-0000-4000-8000-000000000001',
  null, 'client', repeat('a', 64), 100)::text, true);
reset role;
insert into storage.objects (bucket_id, name, metadata)
values ('kael-media', current_setting('test.media')::jsonb ->> 'path', '{"mimetype":"image/png","size":100}'::jsonb);
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.kael_media_uploaded('00000000-0000-4000-8000-0000000000c1', (current_setting('test.media')::jsonb ->> 'id')::uuid), true, 'Image is ready');
select is(public.kael_edge_start_media_run('00000000-0000-4000-8000-0000000000c2', '30000000-0000-4000-8000-000000000001',
  null, 'client', '', (current_setting('test.media')::jsonb ->> 'id')::uuid) ->> 'status', 'invalid', 'Another account cannot attach the image');
select set_config('test.edge', public.kael_edge_start_media_run('00000000-0000-4000-8000-0000000000c1', '30000000-0000-4000-8000-000000000001',
  null, 'client', '', (current_setting('test.media')::jsonb ->> 'id')::uuid)::text, true);
select is(current_setting('test.edge')::jsonb ->> 'status', 'started', 'An image-only Edge run starts');
select is((select content from public.kael_messages where run_id = (current_setting('test.edge')::jsonb ->> 'run_id')::uuid and role = 'user'), '', 'Image-only content remains empty');
select is((select state from public.kael_media where id = (current_setting('test.media')::jsonb ->> 'id')::uuid), 'attached', 'Admission attaches the image');
reset role;
select is((select count(*)::integer from nestscout_private.kael_durable_runs where run_id = (current_setting('test.edge')::jsonb ->> 'run_id')::uuid), 0, 'Edge admission does not create a durable lease');
set local role service_role;
select is(public.kael_edge_start_media_run('00000000-0000-4000-8000-0000000000c1', '30000000-0000-4000-8000-000000000001',
  null, 'client', '', (current_setting('test.media')::jsonb ->> 'id')::uuid) ->> 'status', 'replay', 'Identical admission replays');
select is(public.kael_edge_start_media_run('00000000-0000-4000-8000-0000000000c1', '30000000-0000-4000-8000-000000000001',
  null, 'client', 'changed', (current_setting('test.media')::jsonb ->> 'id')::uuid) ->> 'status', 'invalid', 'Changed text cannot reuse the request');
select is(public.kael_durable_start_media_run('00000000-0000-4000-8000-0000000000c1', '30000000-0000-4000-8000-000000000001',
  null, 'client', '', (current_setting('test.media')::jsonb ->> 'id')::uuid, 'test-holder', 30) ->> 'runtime', 'legacy', 'Durable routing recognizes the existing Edge run');
select set_config('test.durable_media', public.kael_media_reserve('00000000-0000-4000-8000-0000000000c1', '30000000-0000-4000-8000-000000000002',
  null, 'client', repeat('b', 64), 100)::text, true);
reset role;
insert into storage.objects (bucket_id, name, metadata)
values ('kael-media', current_setting('test.durable_media')::jsonb ->> 'path', '{"mimetype":"image/png","size":100}'::jsonb);
set local role service_role;
select is(public.kael_media_uploaded('00000000-0000-4000-8000-0000000000c1', (current_setting('test.durable_media')::jsonb ->> 'id')::uuid), true, 'Second image is ready');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select isnt(public.set_consent('ai_sharing', false, '2026-11-09'), null, 'Consent is withdrawn');
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.kael_edge_start_media_run('00000000-0000-4000-8000-0000000000c1', '30000000-0000-4000-8000-000000000002',
  null, 'client', 'Xem giúp', (current_setting('test.durable_media')::jsonb ->> 'id')::uuid) ->> 'status', 'consent_required', 'Consent is rechecked at admission');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select isnt(public.set_consent('ai_sharing', true, '2026-11-09'), null, 'Consent is restored');
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.kael_durable_start_media_run('00000000-0000-4000-8000-0000000000c1', '30000000-0000-4000-8000-000000000002',
  null, 'client', 'Xem giúp', (current_setting('test.durable_media')::jsonb ->> 'id')::uuid, 'test-holder', 30) ->> 'status', 'started', 'Image and text start a durable run');
select is(public.kael_edge_start_media_run('00000000-0000-4000-8000-0000000000c1', '30000000-0000-4000-8000-000000000002',
  null, 'client', 'Xem giúp', (current_setting('test.durable_media')::jsonb ->> 'id')::uuid) ->> 'status', 'invalid', 'Edge admission cannot take over a durable run');
reset role;
update public.kael_runs set started_at = clock_timestamp() - interval '4 minutes' where id = (current_setting('test.edge')::jsonb ->> 'run_id')::uuid;
set local role service_role;
select is(public.kael_edge_start_media_run('00000000-0000-4000-8000-0000000000c1', '30000000-0000-4000-8000-000000000001',
  null, 'client', '', (current_setting('test.media')::jsonb ->> 'id')::uuid) ->> 'run_status', 'interrupted', 'A stale Edge replay is interrupted without starting another provider attempt');
select is(public.kael_finish_run('00000000-0000-4000-8000-0000000000c1', (current_setting('test.edge')::jsonb ->> 'run_id')::uuid,
  'completed', 'late result', true, 'anthropic', 'test', 1, 1, 1, null), false, 'A late result cannot complete the interrupted run');
reset role;
select is((select status from public.kael_runs where id = (current_setting('test.edge')::jsonb ->> 'run_id')::uuid), 'interrupted', 'Interrupted state is persisted');
select is((select status from public.kael_runs where owner_id = '00000000-0000-4000-8000-0000000000c1'
  and request_id = '30000000-0000-4000-8000-000000000002'), 'running', 'A durable run remains running');
set constraints kael_empty_message_requires_media, kael_media_preserves_empty_message immediate;
select ok(not has_function_privilege('authenticated', 'public.kael_edge_start_media_run(uuid,uuid,uuid,text,text,uuid)', 'execute'), 'Customers cannot invoke server admission');
select * from finish();
rollback;
