create table nestscout_private.kael_vision_policy (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  price_checked_at timestamptz
);

insert into nestscout_private.kael_vision_policy(singleton) values (true);

create table nestscout_private.kael_vision_allowances (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  valid_until timestamptz not null,
  max_attempts integer not null check (max_attempts between 1 and 3),
  max_micro_usd integer not null check (max_micro_usd between 1 and 1000000),
  price_checked_at timestamptz not null,
  reference text not null check (char_length(reference) between 1 and 160)
);

create table nestscout_private.kael_vision_reservations (
  run_id uuid not null references public.kael_runs(id),
  allowance_id uuid references nestscout_private.kael_vision_allowances(id),
  owner_id uuid not null references auth.users(id),
  media_id uuid references public.kael_media(id) on delete set null,
  payload_hash text not null check (payload_hash ~ '^[a-f0-9]{64}$'),
  provider text not null default 'anthropic' check (provider = 'anthropic'),
  model text not null default 'claude-haiku-5-5' check (model = 'claude-haiku-5-5'),
  reserved_micro_usd integer not null default 333333 check (reserved_micro_usd = 333333),
  reserved_at timestamptz not null default clock_timestamp(),
  outcome_resolved boolean not null default false,
  primary key (run_id, payload_hash)
);

alter table nestscout_private.kael_vision_allowances enable row level security;
alter table nestscout_private.kael_vision_reservations enable row level security;
alter table nestscout_private.kael_vision_policy enable row level security;
revoke all on nestscout_private.kael_vision_policy, nestscout_private.kael_vision_allowances, nestscout_private.kael_vision_reservations from public, anon, authenticated, service_role;

create function nestscout_private.kael_vision_authorize(p_actor uuid, p_run_id uuid, p_media_id uuid, p_payload_hash text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_allowance nestscout_private.kael_vision_allowances;
  v_attempts integer;
  v_spend bigint;
  v_checked_at timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael:' || v_actor::text, 0));
  if not nestscout_private.has_consent(v_actor, 'ai_sharing')
    or nestscout_private.kael_media_for_run(v_actor, p_run_id, p_media_id) is null
    or exists (select 1 from nestscout_private.kael_durable_runs where run_id = p_run_id)
    or exists (select 1 from nestscout_private.kael_vision_reservations
      where run_id = p_run_id and (p_payload_hash is null or payload_hash = p_payload_hash))
    or exists (select 1 from nestscout_private.kael_vision_reservations
      where owner_id = v_actor and run_id <> p_run_id and not outcome_resolved) then
    return null;
  end if;
  if (select count(*) from nestscout_private.kael_vision_reservations where run_id=p_run_id) >= 3 then return null; end if;
  if exists (select 1 from nestscout_private.kael_vision_allowances where owner_id=v_actor) then
    select a.* into v_allowance from nestscout_private.kael_vision_allowances a
    where a.owner_id = v_actor and a.valid_until > clock_timestamp()
      and a.price_checked_at <= clock_timestamp() and a.price_checked_at > clock_timestamp() - interval '24 hours'
    order by a.valid_until, a.id limit 1 for update;
    if not found then return null; end if;
    select count(*), coalesce(sum(r.reserved_micro_usd), 0) into v_attempts, v_spend
      from nestscout_private.kael_vision_reservations r where r.allowance_id = v_allowance.id;
    if v_attempts >= v_allowance.max_attempts or v_spend + 333333 > v_allowance.max_micro_usd then return null; end if;
    v_checked_at := v_allowance.price_checked_at;
  else
    select price_checked_at into v_checked_at from nestscout_private.kael_vision_policy
      where singleton and enabled and price_checked_at <= clock_timestamp()
        and price_checked_at > clock_timestamp() - interval '24 hours';
    if not found then return null; end if;
  end if;
  if p_payload_hash is not null then
    if p_payload_hash !~ '^[a-f0-9]{64}$' then return null; end if;
    insert into nestscout_private.kael_vision_reservations(run_id, allowance_id, owner_id, media_id, payload_hash)
      values(p_run_id, v_allowance.id, v_actor, p_media_id, p_payload_hash);
  end if;
  return jsonb_build_object('price_checked_at', floor(extract(epoch from v_checked_at))::bigint);
end;
$$;

create function public.kael_vision_authorize(p_actor uuid, p_run_id uuid, p_media_id uuid, p_payload_hash text default null)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_vision_authorize(p_actor, p_run_id, p_media_id, p_payload_hash); $$;

revoke all on function nestscout_private.kael_vision_authorize(uuid, uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.kael_vision_authorize(uuid, uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.kael_vision_authorize(uuid, uuid, uuid, text) to service_role;
grant execute on function public.kael_vision_authorize(uuid, uuid, uuid, text) to service_role;

create function nestscout_private.kael_vision_resolve_completed()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'completed' then
    update nestscout_private.kael_vision_reservations set outcome_resolved = true where run_id = new.id;
  end if;
  return new;
end;
$$;

revoke all on function nestscout_private.kael_vision_resolve_completed() from public, anon, authenticated, service_role;
create trigger kael_vision_resolve_completed after update of status on public.kael_runs
  for each row execute function nestscout_private.kael_vision_resolve_completed();

create function nestscout_private.kael_vision_guard_media_delete()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.bucket_id = 'kael-media' and (exists (
    select 1 from nestscout_private.kael_vision_reservations r join public.kael_media m on m.id = r.media_id
    where m.path = old.name and not r.outcome_resolved
  ) or exists (
    select 1 from public.kael_media m join public.kael_messages message on message.id=m.message_id
    join public.kael_runs r on r.id=message.run_id
    where m.path=old.name and r.status='running'
  )) then
    raise exception using errcode = '55000', message = 'Vision provider outcome requires reconciliation';
  end if;
  return old;
end;
$$;

revoke all on function nestscout_private.kael_vision_guard_media_delete() from public, anon, authenticated, service_role;
create trigger kael_vision_guard_media_delete before delete on storage.objects
  for each row execute function nestscout_private.kael_vision_guard_media_delete();

create function nestscout_private.kael_vision_guard_active_media()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.state = 'deleting' and old.state <> 'deleting' and exists (
    select 1 from public.kael_messages m join public.kael_runs r on r.id = m.run_id
    where m.id = old.message_id and r.status = 'running'
  ) then
    raise exception using errcode = '55000', message = 'Active Vision media cannot be erased';
  end if;
  return new;
end;
$$;

revoke all on function nestscout_private.kael_vision_guard_active_media() from public, anon, authenticated, service_role;
create trigger kael_vision_guard_active_media before update of state on public.kael_media
  for each row execute function nestscout_private.kael_vision_guard_active_media();
