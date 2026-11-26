begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into nestscout_private.kael_vision_canary_sessions (id, signing_key, expires_at) values
  ('00000000-0000-4000-8000-0000000000a1', decode(repeat('ab', 32), 'hex'), clock_timestamp() + interval '10 minutes'),
  ('00000000-0000-4000-8000-0000000000a2', decode(repeat('ab', 32), 'hex'), clock_timestamp() - interval '1 second');

create function pg_temp.canary_mac(p_session uuid, p_nonce uuid, p_epoch bigint, p_hash text)
returns text language sql stable set search_path = ''
as $$ select encode(extensions.hmac(convert_to(concat_ws('|', 'kael-vision-canary-v1', p_session::text,
  p_nonce::text, p_epoch::text, p_hash), 'UTF8'), decode(repeat('ab', 32), 'hex'), 'sha256'), 'hex'); $$;

select set_config('test.canary_epoch', floor(extract(epoch from clock_timestamp()))::bigint::text, true);
set local role authenticated;
select ok(not has_table_privilege('authenticated', 'nestscout_private.kael_vision_canary_sessions', 'select'), 'Authenticated callers cannot read signing keys');
select ok(not has_function_privilege('anon', 'public.kael_vision_canary_reserve(uuid,uuid,bigint,text,text)', 'execute'), 'Anonymous callers cannot reserve');
select is(public.kael_vision_canary_reserve('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001',
  current_setting('test.canary_epoch')::bigint, repeat('a', 64), repeat('0', 64)), false, 'A forged signature is rejected');
select is(public.kael_vision_canary_reserve('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001',
  current_setting('test.canary_epoch')::bigint, repeat('a', 64), pg_temp.canary_mac('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', current_setting('test.canary_epoch')::bigint, repeat('b', 64))), false, 'The signature binds the request hash');
select is(public.kael_vision_canary_reserve('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001',
  current_setting('test.canary_epoch')::bigint - 120, repeat('a', 64), pg_temp.canary_mac('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', current_setting('test.canary_epoch')::bigint - 120, repeat('a', 64))), false, 'Expired signatures are rejected');
select is(public.kael_vision_canary_reserve('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000001',
  current_setting('test.canary_epoch')::bigint, repeat('a', 64), pg_temp.canary_mac('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-000000000001', current_setting('test.canary_epoch')::bigint, repeat('a', 64))), false, 'Expired sessions cannot reserve');
select is(public.kael_vision_canary_reserve('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001',
  current_setting('test.canary_epoch')::bigint, repeat('a', 64), pg_temp.canary_mac('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', current_setting('test.canary_epoch')::bigint, repeat('a', 64))), true, 'The first authorized request reserves');
select is(public.kael_vision_canary_reserve('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001',
  current_setting('test.canary_epoch')::bigint, repeat('a', 64), pg_temp.canary_mac('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000001', current_setting('test.canary_epoch')::bigint, repeat('a', 64))), false, 'A signed nonce cannot be replayed');
select is(public.kael_vision_canary_reserve('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000002',
  current_setting('test.canary_epoch')::bigint, repeat('a', 64), pg_temp.canary_mac('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000002', current_setting('test.canary_epoch')::bigint, repeat('a', 64))), true, 'The second authorized request reserves');
select is(public.kael_vision_canary_reserve('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000003',
  current_setting('test.canary_epoch')::bigint, repeat('a', 64), pg_temp.canary_mac('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000003', current_setting('test.canary_epoch')::bigint, repeat('a', 64))), true, 'The third authorized request reserves');
select is(public.kael_vision_canary_reserve('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000004',
  current_setting('test.canary_epoch')::bigint, repeat('a', 64), pg_temp.canary_mac('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000004', current_setting('test.canary_epoch')::bigint, repeat('a', 64))), false, 'A fourth request is rejected');
reset role;
select is((select sum(reserved_micro_usd) from nestscout_private.kael_vision_canary_calls where session_id = '00000000-0000-4000-8000-0000000000a1'), 999999::bigint, 'All three attempts reserve less than one dollar');
select * from finish();
rollback;
