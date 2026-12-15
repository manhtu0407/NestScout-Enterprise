begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated');
insert into auth.sessions (id, user_id, created_at) values
  ('00000000-0000-4000-8000-00000000a1a1', '00000000-0000-4000-8000-0000000000a1', now()),
  ('00000000-0000-4000-8000-00000000b2b2', '00000000-0000-4000-8000-0000000000b2', now());
insert into public.service_requests (id, owner_id, submission_key, description) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001', 'Sửa vòi nước'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000b2', '20000000-0000-4000-8000-000000000002', 'Yêu cầu của người khác');

select is((select public from storage.buckets where id = 'avatars'), false, 'The avatar bucket is private');
select is((select public from storage.buckets where id = 'request-photos'), false, 'The request photo bucket is private');
select is((select file_size_limit from storage.buckets where id = 'avatars'), 5242880::bigint, 'Avatars are limited to 5 MiB');
select is((select allowed_mime_types from storage.buckets where id = 'request-photos'), array['image/jpeg', 'image/png', 'image/webp'], 'Request photos accept only common image types');
select ok((select relrowsecurity from pg_class where oid = 'public.request_photos'::regclass), 'Request photos use row security');
select ok(not has_table_privilege('authenticated', 'public.request_photos', 'update')
  and not has_table_privilege('authenticated', 'public.request_photos', 'delete'), 'Clients cannot edit or delete photo rows');
select ok(not has_function_privilege('anon', 'public.set_customer_avatar(boolean)', 'execute'), 'Anonymous role cannot set an avatar');
select ok(not has_function_privilege('anon', 'public.add_request_photo(uuid,text)', 'execute'), 'Anonymous role cannot attach a photo');
select ok(not has_column_privilege('authenticated', 'public.request_photos', 'request_id', 'insert')
  and not has_column_privilege('authenticated', 'public.request_photos', 'path', 'insert'), 'Clients cannot bypass photo attachment checks with direct inserts');
select ok(has_function_privilege('authenticated', 'public.add_request_photo(uuid,text)', 'execute'), 'Authenticated clients retain the checked photo attachment operation');
select ok(exists (select 1 from pg_trigger where tgrelid = 'storage.objects'::regclass and tgname = 'storage_upload_quota_reserve'
  and (tgtype & 2) = 0 and (tgtype & 4) <> 0 and not tgisinternal)
  and exists (select 1 from pg_trigger where tgrelid = 'storage.objects'::regclass and tgname = 'storage_upload_quota_move'
    and (tgtype & 2) = 0 and (tgtype & 16) <> 0 and not tgisinternal)
  and exists (select 1 from pg_trigger where tgrelid = 'storage.objects'::regclass and tgname = 'storage_upload_quota_release'
    and (tgtype & 2) = 0 and (tgtype & 8) <> 0 and not tgisinternal),
  'Quota counters track actual inserts, key updates and deletions after the Storage row mutation');
select ok(exists (select 1 from pg_trigger where tgrelid = 'storage.objects'::regclass and tgname = 'storage_upload_quota_reserve' and not tgisinternal),
  'Raw Storage inserts reserve quota through a private trigger');
select ok(position('on conflict' in lower(pg_get_functiondef('nestscout_private.reserve_storage_upload()'::regprocedure))) > 0
  and position('object_count <' in lower(pg_get_functiondef('nestscout_private.reserve_storage_upload()'::regprocedure))) > 0,
  'Raw photo quotas use an atomic conditional counter increment');
select ok(position('pg_advisory_xact_lock' in pg_get_functiondef('nestscout_private.add_request_photo(uuid,text)'::regprocedure)) > 0,
  'Photo attachment RPC serializes the per-request row quota');

create temp table storage_release_probe (bucket_id text not null, name text not null);
create trigger storage_release_probe_delete
  after delete on storage_release_probe
  for each row execute function nestscout_private.release_storage_upload();
insert into storage_release_probe values
  ('request-photos', '00000000-0000-4000-8000-0000000000a1/not-a-uuid/legacy.jpg'),
  ('request-photos', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000098/orphan.jpg');
insert into nestscout_private.storage_upload_counters (bucket_id, owner_id, scope, object_count)
values ('request-photos', '00000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-000000000098', 1);
select lives_ok($$delete from storage_release_probe where name like '%not-a-uuid%'$$, 'A malformed legacy request-photo path can be cleaned up');
select lives_ok($$delete from storage_release_probe where name like '%10000000-0000-4000-8000-000000000098%'$$, 'A valid orphaned legacy path can be cleaned up');
select is((select object_count from nestscout_private.storage_upload_counters where bucket_id = 'request-photos' and owner_id = '00000000-0000-4000-8000-0000000000a1' and scope = '10000000-0000-4000-8000-000000000098'), 0,
  'Removing a valid orphaned legacy path releases its counter');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"00000000-0000-4000-8000-00000000a1a1","role":"authenticated"}', true);

select throws_ok($$select public.set_customer_avatar(true)$$, '22023', 'avatar not uploaded', 'An avatar cannot be set before the image exists');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000a1/avatar')$$, 'The owner uploads their avatar');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000b2/avatar')$$, '42501', null, 'The owner cannot upload into another account folder');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000a1/other')$$, '42501', null, 'Only the fixed avatar name is allowed');
select is(public.set_customer_avatar(true), '00000000-0000-4000-8000-0000000000a1'::uuid, 'The avatar is attached to the profile');
select is((select avatar_path from public.customer_profiles), '00000000-0000-4000-8000-0000000000a1/avatar', 'The profile stores the avatar path');
select lives_ok($$select public.save_customer_profile('Tú', '', '')$$, 'Saving the profile text keeps the avatar');
select is((select avatar_path from public.customer_profiles), '00000000-0000-4000-8000-0000000000a1/avatar', 'The avatar survives a text change');
select is((select count(*)::integer from storage.objects where bucket_id = 'avatars'), 1, 'The owner reads their own avatar');
reset role;
delete from auth.sessions where id = '00000000-0000-4000-8000-00000000a1a1';
set local role authenticated;
select is_empty($$select 1 from storage.objects where bucket_id = 'avatars'$$, 'A revoked session cannot read the avatar');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000a1/avatar')$$, '42501', null, 'A revoked session cannot upload');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select is_empty($$select 1 from storage.objects where bucket_id = 'avatars'$$, 'A token without a session identifier cannot read the avatar');
reset role;
insert into auth.sessions (id, user_id, created_at) values ('00000000-0000-4000-8000-00000000a1a1', '00000000-0000-4000-8000-0000000000a1', now());
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"00000000-0000-4000-8000-00000000a1a1","role":"authenticated"}', true);
select throws_ok($$delete from storage.objects where bucket_id = 'avatars' and name = '00000000-0000-4000-8000-0000000000a1/avatar'$$, '42501', null, 'Files are removed through the Storage API, never by direct SQL');
select is(public.set_customer_avatar(false), '00000000-0000-4000-8000-0000000000a1'::uuid, 'The avatar is cleared from the profile');
select is((select avatar_path from public.customer_profiles), '', 'The profile no longer points at an avatar');
select throws_ok($$select public.set_customer_avatar(null)$$, '22023', 'invalid request', 'A missing flag is rejected');

select lives_ok($$insert into storage.objects (bucket_id, name) values ('request-photos', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000001/one.jpg')$$, 'The owner uploads a photo for their request');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('request-photos', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000002/one.jpg')$$, '42501', null, 'A photo cannot be uploaded for a request the owner does not hold');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('request-photos', '00000000-0000-4000-8000-0000000000a1/loose.jpg')$$, '42501', null, 'A photo must sit under a request folder');
select isnt(public.add_request_photo('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000001/one.jpg'), null, 'The photo is attached to the request');
select lives_ok($$select public.add_request_photo('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000001/one.jpg')$$, 'Attaching twice is harmless');
select is((select count(*)::integer from public.request_photos), 1, 'A photo is attached once');
select throws_ok($$select public.add_request_photo('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000001/missing.jpg')$$, '22023', 'photo not uploaded', 'A photo that was never uploaded is rejected');
select throws_ok($$select public.add_request_photo('10000000-0000-4000-8000-000000000001', '../escape')$$, '22023', 'invalid request', 'A path outside the request folder is rejected');
select throws_ok($$select public.add_request_photo('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000002/one.jpg')$$, '42501', 'request unavailable', 'A photo cannot be attached to another request');

select lives_ok($$insert into storage.objects (bucket_id, name) select 'request-photos', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000001/p' || n || '.jpg' from generate_series(2, 7) n$$, 'More objects can be uploaded');
select lives_ok($$select public.add_request_photo('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000001/p' || n || '.jpg') from generate_series(2, 6) n$$, 'Up to six photos are attached');
select throws_ok($$select public.add_request_photo('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000001/p7.jpg')$$, '22023', 'too many photos', 'A seventh photo is rejected');
select throws_ok($$insert into public.request_photos (request_id, path) values ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000001/unattached.jpg')$$, '42501', null, 'A direct metadata insert cannot bypass the six-photo attachment limit');

select lives_ok($$insert into storage.objects (bucket_id, name) select 'request-photos', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000001/p' || n || '.jpg' from generate_series(8, 12) n$$, 'Twelve objects fit in one request folder');
select is((select count(*)::integer from storage.objects where bucket_id = 'request-photos'), 12, 'The request folder now holds twelve objects');
reset role;
select is((select object_count from nestscout_private.storage_upload_counters where bucket_id = 'request-photos' and owner_id = '00000000-0000-4000-8000-0000000000a1' and scope = '10000000-0000-4000-8000-000000000001'), 12, 'The atomic photo counter matches stored objects');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('request-photos', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000099/orphan.jpg')$$,
  'An orphaned Storage object with a valid quota scope is accounted');
select is((select object_count from nestscout_private.storage_upload_counters where bucket_id = 'request-photos' and owner_id = '00000000-0000-4000-8000-0000000000a1' and scope = '10000000-0000-4000-8000-000000000099'), 1,
  'An orphaned Storage object retains a valid cleanup counter');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"00000000-0000-4000-8000-00000000a1a1","role":"authenticated"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('request-photos', '00000000-0000-4000-8000-0000000000a1/10000000-0000-4000-8000-000000000001/p13.jpg')$$, '42501', null, 'A thirteenth raw upload for one request is refused');
reset role;
select is((select object_count from nestscout_private.storage_upload_counters where bucket_id = 'request-photos' and owner_id = '00000000-0000-4000-8000-0000000000a1' and scope = '10000000-0000-4000-8000-000000000001'), 12, 'A refused photo upload consumes no quota');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","session_id":"00000000-0000-4000-8000-00000000b2b2","role":"authenticated"}', true);
select is_empty($$select 1 from public.request_photos$$, 'Another customer does not see the photo rows');
select is_empty($$select 1 from storage.objects where bucket_id = 'request-photos'$$, 'Another customer does not see the photo files');
select throws_ok($$select public.add_request_photo('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b2/10000000-0000-4000-8000-000000000001/x.jpg')$$, '42501', 'request unavailable', 'Another customer cannot attach to the request');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"00000000-0000-4000-8000-00000000a1a1","role":"authenticated","is_anonymous":true}', true);
select throws_ok($$select public.set_customer_avatar(false)$$, '42501', 'authentication required', 'An anonymous session cannot set an avatar');
select throws_ok($$select public.add_request_photo('10000000-0000-4000-8000-000000000001', 'x')$$, '42501', 'authentication required', 'An anonymous session cannot attach a photo');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000a1/avatar')$$, '42501', null, 'An anonymous session cannot upload an avatar');
reset role;

select * from finish();
rollback;
