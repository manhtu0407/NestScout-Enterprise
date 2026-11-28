begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
insert into auth.users(id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a9', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b9', 'authenticated', 'authenticated');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a9","role":"authenticated"}', true);
select isnt(public.set_consent('ai_sharing', true, '2026-11-09'), null, 'Customer grants consent');
select throws_ok($q$select public.kael_vision_authorize('00000000-0000-4000-8000-0000000000a9', gen_random_uuid(), gen_random_uuid())$q$,
  '42501', null, 'Clients cannot authorize provider expenditure');
reset role;
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select set_config('test.media', public.kael_media_reserve('00000000-0000-4000-8000-0000000000a9',
  '20000000-0000-4000-8000-000000000009', null, 'client', repeat('a', 64), 100)::text, true);
reset role;
insert into storage.objects(bucket_id, name, metadata) values
  ('kael-media', current_setting('test.media')::jsonb ->> 'path', '{"mimetype":"image/png","size":100}');
set local role service_role;
select is(public.kael_media_uploaded('00000000-0000-4000-8000-0000000000a9',
  (current_setting('test.media')::jsonb ->> 'id')::uuid), true, 'Image is admitted');
select set_config('test.run', public.kael_edge_start_media_run('00000000-0000-4000-8000-0000000000a9',
  '20000000-0000-4000-8000-000000000009', null, 'client', 'Ảnh này có gì?',
  (current_setting('test.media')::jsonb ->> 'id')::uuid)::text, true);
select is(public.kael_vision_authorize('00000000-0000-4000-8000-0000000000a9',
  (current_setting('test.run')::jsonb ->> 'run_id')::uuid, (current_setting('test.media')::jsonb ->> 'id')::uuid),
  null::jsonb, 'No allowance means no paid inference');
reset role;
insert into public.consent_events(user_id, purpose, granted, policy_version)
values ('00000000-0000-4000-8000-0000000000b9', 'ai_sharing', true, '2026-11-09');
insert into nestscout_private.kael_vision_allowances(owner_id, valid_until, max_attempts, max_micro_usd, price_checked_at, reference)
values ('00000000-0000-4000-8000-0000000000a9', clock_timestamp() + interval '1 hour', 3, 1000000, clock_timestamp(), 'sql-rollback-fixture');
set local role service_role;
select is(public.kael_vision_authorize('00000000-0000-4000-8000-0000000000b9',
  (current_setting('test.run')::jsonb ->> 'run_id')::uuid, (current_setting('test.media')::jsonb ->> 'id')::uuid),
  null::jsonb, 'Another Customer cannot authorize the owner image');
select isnt(public.kael_vision_authorize('00000000-0000-4000-8000-0000000000a9',
  (current_setting('test.run')::jsonb ->> 'run_id')::uuid, (current_setting('test.media')::jsonb ->> 'id')::uuid),
  null::jsonb, 'An owner-bound allowance authorizes pricing');
select isnt(public.kael_vision_authorize('00000000-0000-4000-8000-0000000000a9',
  (current_setting('test.run')::jsonb ->> 'run_id')::uuid, (current_setting('test.media')::jsonb ->> 'id')::uuid, repeat('b', 64)),
  null::jsonb, 'The first provider submission reserves its budget');
select is(public.kael_vision_authorize('00000000-0000-4000-8000-0000000000a9',
  (current_setting('test.run')::jsonb ->> 'run_id')::uuid, (current_setting('test.media')::jsonb ->> 'id')::uuid, repeat('b', 64)),
  null::jsonb, 'A duplicate submission cannot authorize another paid call');
reset role;
select is((select count(*)::integer from nestscout_private.kael_vision_reservations), 1, 'A replay creates no duplicate reservation');
select is((select sum(reserved_micro_usd)::bigint from nestscout_private.kael_vision_reservations), 333333::bigint, 'The conservative debit remains committed');
select throws_ok($q$update public.kael_media set state='deleting', deleting_at=clock_timestamp(), message_id=null
  where id=(current_setting('test.media')::jsonb ->> 'id')::uuid$q$, '55000', 'Active Vision media cannot be erased', 'Active media is retained');
update public.kael_runs set started_at = clock_timestamp() - interval '4 minutes'
  where id = (current_setting('test.run')::jsonb ->> 'run_id')::uuid;
set local role service_role;
select is(public.kael_edge_start_media_run('00000000-0000-4000-8000-0000000000a9',
  '20000000-0000-4000-8000-000000000009', null, 'client', 'Ảnh này có gì?',
  (current_setting('test.media')::jsonb ->> 'id')::uuid) ->> 'run_status', 'interrupted', 'An abandoned run deterministically becomes interrupted');
reset role;
select is((select outcome_resolved from nestscout_private.kael_vision_reservations), false, 'An interrupted provider outcome remains unresolved');
set local storage.allow_delete_query = 'true';
select throws_ok($q$delete from storage.objects where bucket_id='kael-media' and name=current_setting('test.media')::jsonb ->> 'path'$q$,
  '55000', 'Vision provider outcome requires reconciliation', 'Unresolved provider media cannot be physically deleted');
update nestscout_private.kael_vision_allowances set max_attempts=1, max_micro_usd=333333
  where owner_id='00000000-0000-4000-8000-0000000000a9';
update nestscout_private.kael_vision_reservations set outcome_resolved=true
  where owner_id='00000000-0000-4000-8000-0000000000a9';
set local role service_role;
select set_config('test.second_media', public.kael_media_reserve('00000000-0000-4000-8000-0000000000a9',
  '20000000-0000-4000-8000-000000000019', null, 'client', repeat('a',64),100)::text,true);
reset role;
insert into storage.objects(bucket_id,name,metadata) values
  ('kael-media',current_setting('test.second_media')::jsonb ->> 'path','{"mimetype":"image/png","size":100}');
set local role service_role;
select is(public.kael_media_uploaded('00000000-0000-4000-8000-0000000000a9',
  (current_setting('test.second_media')::jsonb ->> 'id')::uuid),true,'A subsequent image is admitted');
select set_config('test.second_run',public.kael_edge_start_media_run('00000000-0000-4000-8000-0000000000a9',
  '20000000-0000-4000-8000-000000000019',null,'client','Ảnh tiếp theo',
  (current_setting('test.second_media')::jsonb ->> 'id')::uuid)::text,true);
select is(public.kael_vision_authorize('00000000-0000-4000-8000-0000000000a9',
  (current_setting('test.second_run')::jsonb ->> 'run_id')::uuid,(current_setting('test.second_media')::jsonb ->> 'id')::uuid,repeat('c',64)),
  null::jsonb,'An exhausted allowance refuses a new run');
reset role;
update nestscout_private.kael_vision_policy set enabled=true, price_checked_at=clock_timestamp() where singleton;
set local role service_role;
select is(public.kael_vision_authorize('00000000-0000-4000-8000-0000000000a9',
  (current_setting('test.second_run')::jsonb ->> 'run_id')::uuid,(current_setting('test.second_media')::jsonb ->> 'id')::uuid,repeat('c',64)),
  null::jsonb,'An exhausted controlled test cannot use the unrestricted Production policy');
reset role;
do $$
declare
  v_media jsonb;
  v_run jsonb;
  v_request uuid;
  v_index integer;
begin
  for v_index in 1..4 loop
    v_request := gen_random_uuid();
    v_media := public.kael_media_reserve('00000000-0000-4000-8000-0000000000b9',v_request,null,'client',repeat('a',64),100);
    insert into storage.objects(bucket_id,name,metadata) values ('kael-media',v_media->>'path','{"mimetype":"image/png","size":100}');
    perform public.kael_media_uploaded('00000000-0000-4000-8000-0000000000b9',(v_media->>'id')::uuid);
    v_run := public.kael_edge_start_media_run('00000000-0000-4000-8000-0000000000b9',v_request,null,'client','Ảnh Production',(v_media->>'id')::uuid);
    if public.kael_vision_authorize('00000000-0000-4000-8000-0000000000b9',(v_run->>'run_id')::uuid,(v_media->>'id')::uuid,repeat('d',64)) is null then
      raise exception 'Production request % was incorrectly limited',v_index;
    end if;
    if v_index=1 then
      if public.kael_vision_authorize('00000000-0000-4000-8000-0000000000b9',(v_run->>'run_id')::uuid,(v_media->>'id')::uuid,repeat('e',64)) is null
        or public.kael_vision_authorize('00000000-0000-4000-8000-0000000000b9',(v_run->>'run_id')::uuid,(v_media->>'id')::uuid,repeat('f',64)) is null
        or public.kael_vision_authorize('00000000-0000-4000-8000-0000000000b9',(v_run->>'run_id')::uuid,(v_media->>'id')::uuid,repeat('0',64)) is not null then
        raise exception 'Per-request model-call bound failed';
      end if;
    end if;
    perform public.kael_finish_run('00000000-0000-4000-8000-0000000000b9',(v_run->>'run_id')::uuid,
      'completed','Phản hồi fixture',true,'anthropic','claude-haiku-5-5',10,10,1,null);
  end loop;
end;
$$;
select is((select count(distinct run_id)::integer from nestscout_private.kael_vision_reservations where owner_id='00000000-0000-4000-8000-0000000000b9'),4,
  'Production has no per-Customer three-attempt quota');
select is((select count(*)::integer from nestscout_private.kael_vision_reservations where owner_id='00000000-0000-4000-8000-0000000000b9' and allowance_id is not null),0,
  'Production does not depend on a controlled test allowance');
select is((select count(*)::integer from nestscout_private.kael_vision_reservations where owner_id='00000000-0000-4000-8000-0000000000b9' and not outcome_resolved),0,
  'Persisted successful outcomes resolve their reservations');
select is((select max(calls)::integer from (select count(*) as calls from nestscout_private.kael_vision_reservations
  where owner_id='00000000-0000-4000-8000-0000000000b9' group by run_id) requests),3,'Per-request model-call safety remains bounded');
select * from finish();
rollback;
