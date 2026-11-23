create table nestscout_private.kael_vision_canary_sessions (
  id uuid primary key,
  signing_key bytea not null check (octet_length(signing_key) = 32),
  expires_at timestamptz not null,
  calls_used smallint not null default 0 check (calls_used between 0 and 3)
);

create table nestscout_private.kael_vision_canary_calls (
  session_id uuid not null references nestscout_private.kael_vision_canary_sessions(id) on delete cascade,
  nonce uuid not null,
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  reserved_micro_usd integer not null default 333333 check (reserved_micro_usd = 333333),
  created_at timestamptz not null default clock_timestamp(),
  primary key (session_id, nonce)
);

alter table nestscout_private.kael_vision_canary_sessions enable row level security;
alter table nestscout_private.kael_vision_canary_calls enable row level security;
revoke all on nestscout_private.kael_vision_canary_sessions, nestscout_private.kael_vision_canary_calls from public, anon, authenticated, service_role;

create function nestscout_private.kael_vision_canary_reserve(p_session uuid, p_nonce uuid, p_epoch bigint, p_payload_hash text, p_mac text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  canary nestscout_private.kael_vision_canary_sessions;
  expected text;
begin
  if p_session is null or p_nonce is null or p_epoch is null or p_payload_hash is null or p_mac is null
    or p_payload_hash !~ '^[0-9a-f]{64}$' or p_mac !~ '^[0-9a-f]{64}$'
    or abs(extract(epoch from clock_timestamp()) - p_epoch) > 60 then
    return false;
  end if;
  select * into canary from nestscout_private.kael_vision_canary_sessions where id = p_session for update;
  if not found or canary.expires_at <= clock_timestamp() or canary.calls_used >= 3 then return false; end if;
  expected := encode(extensions.hmac(convert_to(concat_ws('|', 'kael-vision-canary-v1', p_session::text,
    p_nonce::text, p_epoch::text, p_payload_hash), 'UTF8'), canary.signing_key, 'sha256'), 'hex');
  if expected <> p_mac or exists (select 1 from nestscout_private.kael_vision_canary_calls where session_id = p_session and nonce = p_nonce) then
    return false;
  end if;
  insert into nestscout_private.kael_vision_canary_calls (session_id, nonce, payload_hash) values (p_session, p_nonce, p_payload_hash);
  update nestscout_private.kael_vision_canary_sessions set calls_used = calls_used + 1 where id = p_session;
  return true;
end;
$$;

revoke all on function nestscout_private.kael_vision_canary_reserve(uuid, uuid, bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.kael_vision_canary_reserve(uuid, uuid, bigint, text, text) to authenticated;

create function public.kael_vision_canary_reserve(p_session uuid, p_nonce uuid, p_epoch bigint, p_payload_hash text, p_mac text)
returns boolean language sql volatile security invoker set search_path = ''
as $$ select nestscout_private.kael_vision_canary_reserve(p_session, p_nonce, p_epoch, p_payload_hash, p_mac); $$;

revoke all on function public.kael_vision_canary_reserve(uuid, uuid, bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.kael_vision_canary_reserve(uuid, uuid, bigint, text, text) to authenticated;
