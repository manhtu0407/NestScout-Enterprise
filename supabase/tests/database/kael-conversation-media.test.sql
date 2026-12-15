begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated');
insert into public.kael_conversations (id, owner_id, mode) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'client'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000b2', 'client');

select is((select public from storage.buckets where id = 'kael-media'), false, 'Kael media bucket is private');
select is((select file_size_limit from storage.buckets where id = 'kael-media'), 5242880::bigint, 'Kael media size is limited');
select ok((select relrowsecurity from pg_class where oid = 'public.kael_media'::regclass), 'Media metadata uses RLS');
select ok(not has_table_privilege('authenticated', 'public.kael_media', 'insert'), 'Clients cannot forge media records');
select ok(not has_function_privilege('authenticated', 'public.kael_media_reserve(uuid,uuid,uuid,text,text,integer)', 'execute'), 'Only the server reserves uploads');
select ok(not has_function_privilege('authenticated', 'public.kael_media_cleanup_queue(integer)', 'execute'), 'Clients cannot inspect the cleanup queue');

insert into auth.sessions (id, user_id, created_at) values
  ('00000000-0000-4000-8000-00000000a1a1', '00000000-0000-4000-8000-0000000000a1', now()),
  ('00000000-0000-4000-8000-00000000b2b2', '00000000-0000-4000-8000-0000000000b2', now());
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.kael_media_reserve('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001', null, 'client', repeat('a', 64), 100) ->> 'status',
  'consent_required', 'A media reservation requires AI sharing consent');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"00000000-0000-4000-8000-00000000a1a1","role":"authenticated"}', true);
select isnt(public.set_consent('ai_sharing', true, '2026-11-09'), null, 'Customer consents to AI sharing');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('kael-media', '00000000-0000-4000-8000-0000000000a1/raw.png')$$,
  '42501', null, 'A client cannot upload unvalidated bytes directly');
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.kael_media_reserve('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002', 'client', repeat('a', 64), 100) ->> 'status', 'invalid', 'Another account conversation is rejected');
select is(public.kael_media_reserve('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001', null, 'client', repeat('a', 64), 5242881) ->> 'status',
  'invalid', 'An oversized image is refused');
select set_config('test.media', public.kael_media_reserve('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001', 'client', repeat('a', 64), 100)::text, true);
select is(current_setting('test.media')::jsonb ->> 'status', 'reserved', 'The server reserves private media');
select is(public.kael_media_reserve('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001', 'client', repeat('a', 64), 100) ->> 'id', current_setting('test.media')::jsonb ->> 'id', 'A retry preserves the media identity');
select is(public.kael_media_reserve('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001', 'client', repeat('b', 64), 100) ->> 'status', 'invalid', 'A retry cannot replace image bytes');
select is(public.kael_media_uploaded('00000000-0000-4000-8000-0000000000a1', (current_setting('test.media')::jsonb ->> 'id')::uuid), false, 'A missing object cannot be marked uploaded');
reset role;
insert into storage.objects (bucket_id, name, metadata)
values ('kael-media', current_setting('test.media')::jsonb ->> 'path', '{"mimetype":"image/png","size":100}'::jsonb);
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.kael_media_uploaded('00000000-0000-4000-8000-0000000000b2', (current_setting('test.media')::jsonb ->> 'id')::uuid), false, 'Another actor cannot complete the upload');
select is(public.kael_media_uploaded('00000000-0000-4000-8000-0000000000a1', (current_setting('test.media')::jsonb ->> 'id')::uuid), true, 'The matching stored object can be marked uploaded');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"00000000-0000-4000-8000-00000000a1a1","role":"authenticated"}', true);
select is((select count(*)::integer from public.kael_media), 1, 'The owner can inspect the media record');
select is((select count(*)::integer from storage.objects where bucket_id = 'kael-media'), 1, 'The owner can read their private image');
reset role;
update auth.sessions set not_after = now() - interval '1 second' where id = '00000000-0000-4000-8000-00000000a1a1';
set local role authenticated;
select is_empty($$select name from storage.objects where bucket_id = 'kael-media'$$, 'A revoked session cannot read the private image');
reset role;
update auth.sessions set not_after = null where id = '00000000-0000-4000-8000-00000000a1a1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","session_id":"00000000-0000-4000-8000-00000000b2b2","role":"authenticated"}', true);
select is_empty($$select id from public.kael_media$$, 'Another account cannot see the record');
select is_empty($$select name from storage.objects where bucket_id = 'kael-media'$$, 'Another account cannot read the object');
select is(public.kael_media_discard((current_setting('test.media')::jsonb ->> 'id')::uuid), false, 'Another account cannot discard it');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"00000000-0000-4000-8000-00000000a1a1","role":"authenticated"}', true);
select is(public.kael_media_discard((current_setting('test.media')::jsonb ->> 'id')::uuid), true, 'The owner can discard an unbound image');
select is_empty($$select name from storage.objects where bucket_id = 'kael-media'$$, 'Discard immediately revokes image access');
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is_empty($$select id from public.kael_media_cleanup_queue(10)$$, 'Cleanup waits for in-flight uploads to finish');
reset role;
update public.kael_media set deleting_at = clock_timestamp() - interval '3 minutes' where id = (current_setting('test.media')::jsonb ->> 'id')::uuid;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is((select count(*)::integer from public.kael_media_cleanup_queue(10)), 1, 'Discarded media enters the cleanup queue');
select is(public.kael_media_cleanup_done((current_setting('test.media')::jsonb ->> 'id')::uuid), false, 'Cleanup cannot be acknowledged while the object remains');
reset role;

insert into public.kael_media (owner_id, request_id, mode, path, content_hash, byte_size)
select '00000000-0000-4000-8000-0000000000a1', gen_random_uuid(), 'client',
  '00000000-0000-4000-8000-0000000000a1/' || gen_random_uuid()::text || '.png', repeat('a', 64), 100
from generate_series(1, 49);
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select is(public.kael_media_reserve('00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000099', null,
  'client', repeat('a', 64), 100) ->> 'status', 'quota', 'Deleting records remain counted until cleanup completes');
reset role;

select * from finish();
rollback;
