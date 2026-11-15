create table nestscout_private.booking_v3_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  hold_minutes integer not null default 15 check (hold_minutes between 5 and 60)
);

insert into nestscout_private.booking_v3_settings default values;
revoke all on table nestscout_private.booking_v3_settings from public, anon, authenticated;

create table public.service_booking_holds (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.service_requests (id) on delete cascade,
  invitation_id uuid not null references public.service_invitations (id) on delete cascade,
  quote_id uuid not null references public.service_quotes (id) on delete cascade,
  quote_version integer not null check (quote_version > 0),
  owner_id uuid not null references auth.users (id) on delete cascade,
  worker_id uuid not null references auth.users (id) on delete cascade,
  hold_key uuid not null,
  state text not null default 'held' check (state in ('held', 'confirmed', 'expired', 'released')),
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  unique (worker_id, hold_key),
  check ((state = 'held') = (resolved_at is null))
);

create unique index service_booking_holds_one_live_request
  on public.service_booking_holds (request_id) where state in ('held', 'confirmed');
create index service_booking_holds_worker_live
  on public.service_booking_holds (worker_id, expires_at) where state = 'held';

alter table public.service_booking_holds enable row level security;
revoke all on table public.service_booking_holds from public, anon, authenticated;
grant select (id, request_id, invitation_id, quote_id, quote_version, worker_id, state, expires_at, created_at, resolved_at)
  on public.service_booking_holds to authenticated;

create policy service_booking_holds_select_participant on public.service_booking_holds
  for select to authenticated
  using (coalesce((select auth.jwt()) ->> 'is_anonymous', 'false') = 'false'
    and (owner_id = (select auth.uid())
      or (worker_id = (select auth.uid()) and (select nestscout_private.current_worker_eligible()))));

create function nestscout_private.create_booking_hold(p_invitation_id uuid, p_quote_id uuid, p_quote_version integer, p_key uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_worker uuid := nestscout_private.lock_current_worker();
  v_invite public.service_invitations%rowtype;
  v_owner uuid;
  v_settings nestscout_private.booking_v3_settings%rowtype;
  v_existing public.service_booking_holds%rowtype;
  v_id uuid;
  v_active_jobs integer;
  v_active_holds integer;
  v_max_active integer;
  v_hold_expiry timestamptz;
  v_visit timestamptz;
  v_window integer;
begin
  if p_invitation_id is null or p_quote_id is null or p_quote_version is null or p_key is null then
    raise exception using errcode = '22023', message = 'invalid hold request';
  end if;
  select * into v_existing from public.service_booking_holds h where h.worker_id = v_worker and h.hold_key = p_key;
  if found then
    if v_existing.invitation_id = p_invitation_id and v_existing.quote_id = p_quote_id
      and v_existing.quote_version = p_quote_version and v_existing.state = 'held'
      and v_existing.expires_at > clock_timestamp() then
      return v_existing.id;
    end if;
    raise exception using errcode = '22023', message = 'hold key conflict';
  end if;
  select * into v_settings from nestscout_private.booking_v3_settings;
  if not v_settings.enabled then
    raise exception using errcode = '22023', message = 'booking V3 unavailable';
  end if;
  select * into v_invite from public.service_invitations i where i.id = p_invitation_id and i.worker_id = v_worker;
  if not found then raise exception using errcode = '42501', message = 'invitation unavailable'; end if;
  select r.owner_id, r.preferred_visit_at into v_owner, v_visit
    from public.service_requests r where r.id = v_invite.request_id and r.cancelled_at is null for update;
  if v_owner is null then raise exception using errcode = '22023', message = 'request unavailable'; end if;
  select * into v_invite from public.service_invitations i
    where i.id = p_invitation_id and i.worker_id = v_worker and i.request_id = v_invite.request_id for update;
  if not found or v_invite.state <> 'open' or v_invite.expires_at <= clock_timestamp()
    or v_invite.quote_id is distinct from p_quote_id then
    raise exception using errcode = '22023', message = 'invitation unavailable';
  end if;
  if not exists (
    select 1 from public.service_quotes q where q.id = v_invite.quote_id
      and q.request_id = v_invite.request_id and q.version = p_quote_version
      and q.accepted_at is not null and q.rejected_at is null
  ) then raise exception using errcode = '40001', message = 'stale terms'; end if;
  if not nestscout_private.fixture_worker_dispatchable(v_worker) then
    raise exception using errcode = '42501', message = 'worker unavailable';
  end if;
  if exists (select 1 from public.service_jobs j where j.request_id = v_invite.request_id) then
    raise exception using errcode = '40001', message = 'already assigned';
  end if;
  update public.service_booking_holds set state = 'expired', resolved_at = clock_timestamp()
    where request_id = v_invite.request_id and state = 'held' and expires_at <= clock_timestamp();
  select * into v_existing from public.service_booking_holds h
    where h.request_id = v_invite.request_id and h.state in ('held', 'confirmed')
    for update;
  if found then
    if v_existing.state = 'held' and v_existing.worker_id = v_worker
      and v_existing.invitation_id = v_invite.id and v_existing.quote_id = p_quote_id
      and v_existing.quote_version = p_quote_version
      and v_existing.expires_at > clock_timestamp() then
      return v_existing.id;
    end if;
    raise exception using errcode = '40001', message = 'request already reserved';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('worker_capacity:' || v_worker::text, 0));
  select s.max_active_jobs_per_worker, s.visit_conflict_minutes into v_max_active, v_window
    from nestscout_private.auto_dispatch_settings s;
  select count(*) into v_active_jobs from public.service_jobs j
    where j.worker_id = v_worker and j.stage not in ('submitted', 'completed');
  select count(*) into v_active_holds from public.service_booking_holds h
    where h.worker_id = v_worker and h.state = 'held' and h.expires_at > clock_timestamp();
  if v_active_jobs + v_active_holds >= v_max_active then
    raise exception using errcode = '40001', message = 'worker at capacity';
  end if;
  if nestscout_private.worker_unavailable_reason(v_worker, v_invite.request_id) = 'schedule_conflict' then
    raise exception using errcode = '40001', message = 'schedule conflict';
  end if;
  if v_visit is not null and exists (
    select 1 from public.service_booking_holds h
      join public.service_requests r on r.id = h.request_id
      where h.worker_id = v_worker and h.state = 'held' and h.expires_at > clock_timestamp()
        and r.preferred_visit_at is not null
        and abs(extract(epoch from (r.preferred_visit_at - v_visit))) < v_window * 60
  ) then
    raise exception using errcode = '40001', message = 'schedule conflict';
  end if;
  v_hold_expiry := least(v_invite.expires_at, clock_timestamp() + make_interval(mins => v_settings.hold_minutes));
  insert into public.service_booking_holds
    (request_id, invitation_id, quote_id, quote_version, owner_id, worker_id, hold_key, expires_at)
    values (v_invite.request_id, v_invite.id, v_invite.quote_id, p_quote_version, v_owner, v_worker, p_key, v_hold_expiry)
    returning id into v_id;
  return v_id;
end;
$$;
revoke all on function nestscout_private.create_booking_hold(uuid, uuid, integer, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.create_booking_hold(uuid, uuid, integer, uuid) to authenticated;

create function public.create_booking_hold(p_invitation_id uuid, p_quote_id uuid, p_quote_version integer, p_key uuid)
returns uuid
language sql security invoker set search_path = ''
as $$ select nestscout_private.create_booking_hold(p_invitation_id, p_quote_id, p_quote_version, p_key); $$;
revoke all on function public.create_booking_hold(uuid, uuid, integer, uuid) from public, anon, authenticated;
grant execute on function public.create_booking_hold(uuid, uuid, integer, uuid) to authenticated;

create function nestscout_private.release_booking_hold(p_hold_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_hold public.service_booking_holds%rowtype;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' or p_hold_id is null then
    raise exception using errcode = '42501', message = 'hold unavailable';
  end if;
  select * into v_hold from public.service_booking_holds h where h.id = p_hold_id;
  if not found or v_actor not in (v_hold.owner_id, v_hold.worker_id) then
    raise exception using errcode = '42501', message = 'hold unavailable';
  end if;
  perform 1 from public.service_requests r where r.id = v_hold.request_id for update;
  select * into v_hold from public.service_booking_holds h where h.id = p_hold_id for update;
  if v_hold.state = 'confirmed' then
    raise exception using errcode = '22023', message = 'confirmed hold cannot be released';
  end if;
  if v_hold.state <> 'held' then return false; end if;
  update public.service_booking_holds set state = 'released', resolved_at = clock_timestamp() where id = v_hold.id;
  update public.service_invitations set state = case when v_actor = v_hold.worker_id then 'declined' else 'cancelled' end
    where id = v_hold.invitation_id and state = 'open';
  return true;
end;
$$;
revoke all on function nestscout_private.release_booking_hold(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.release_booking_hold(uuid) to authenticated;

create function public.release_booking_hold(p_hold_id uuid)
returns boolean
language sql security invoker set search_path = ''
as $$ select nestscout_private.release_booking_hold(p_hold_id); $$;
revoke all on function public.release_booking_hold(uuid) from public, anon, authenticated;
grant execute on function public.release_booking_hold(uuid) to authenticated;

create function nestscout_private.release_cancelled_booking_holds()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.cancelled_at is null and new.cancelled_at is not null then
    update public.service_booking_holds set state = 'released', resolved_at = clock_timestamp()
      where request_id = new.id and state = 'held';
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.release_cancelled_booking_holds() from public, anon, authenticated;
create trigger service_requests_release_booking_holds after update of cancelled_at on public.service_requests
  for each row execute function nestscout_private.release_cancelled_booking_holds();

create function nestscout_private.require_confirmed_booking_hold()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if ((select enabled from nestscout_private.booking_v3_settings)
    or exists (select 1 from public.service_booking_holds h
      where h.request_id = new.request_id and (h.state = 'confirmed'
        or (h.state = 'held' and h.expires_at > clock_timestamp()))))
    and not exists (
    select 1 from public.service_booking_holds h where h.request_id = new.request_id
      and h.invitation_id = new.invitation_id and h.quote_id = new.quote_id
      and h.worker_id = new.worker_id and h.state = 'confirmed'
  ) then
    raise exception using errcode = '22023', message = 'booking deposit not verified';
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.require_confirmed_booking_hold() from public, anon, authenticated;
create trigger service_jobs_require_confirmed_booking_hold before insert on public.service_jobs
  for each row execute function nestscout_private.require_confirmed_booking_hold();
