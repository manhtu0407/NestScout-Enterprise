create table nestscout_private.booking_merchant_policy (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  deposit_rate_bps integer check (deposit_rate_bps between 1 and 10000),
  processor_contract_id text check (char_length(processor_contract_id) between 1 and 120),
  verified_merchant_id text check (char_length(verified_merchant_id) between 1 and 120),
  check (not enabled or (deposit_rate_bps is not null and processor_contract_id is not null and verified_merchant_id is not null))
);
insert into nestscout_private.booking_merchant_policy default values;
revoke all on table nestscout_private.booking_merchant_policy from public, anon, authenticated;

create table public.service_deposit_intents (
  id uuid primary key default gen_random_uuid(),
  hold_id uuid not null unique references public.service_booking_holds (id),
  request_id uuid not null references public.service_requests (id),
  quote_id uuid not null references public.service_quotes (id),
  quote_version integer not null check (quote_version > 0),
  owner_id uuid not null references auth.users (id),
  worker_id uuid not null references auth.users (id),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'VND' check (currency = 'VND'),
  reference uuid not null unique default gen_random_uuid(),
  processor_contract_id text not null,
  merchant_id text not null,
  status text not null default 'awaiting_provider' check (status in ('awaiting_provider','cancelled','expired')),
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp()
);
create index service_deposit_intents_owner_status on public.service_deposit_intents (owner_id, status);
alter table public.service_deposit_intents enable row level security;
revoke all on table public.service_deposit_intents from public, anon, authenticated;
grant select (id, hold_id, request_id, quote_id, quote_version, amount_minor, currency, reference, status, expires_at, created_at)
  on public.service_deposit_intents to authenticated;
create policy service_deposit_intents_participant_read on public.service_deposit_intents
  for select to authenticated
  using (owner_id = (select auth.uid()) and coalesce((select auth.jwt()) ->> 'is_anonymous','false') = 'false');

create function nestscout_private.prepare_service_deposit(p_hold_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_customer uuid := auth.uid();
  v_request_id uuid;
  v_hold public.service_booking_holds%rowtype;
  v_quote public.service_quotes%rowtype;
  v_policy nestscout_private.booking_merchant_policy%rowtype;
  v_existing public.service_deposit_intents%rowtype;
  v_amount bigint;
begin
  if v_customer is null or coalesce(auth.jwt() ->> 'is_anonymous','false') <> 'false' or p_hold_id is null then
    raise exception using errcode='42501', message='deposit unavailable';
  end if;
  select h.request_id into v_request_id from public.service_booking_holds h
    where h.id=p_hold_id and h.owner_id=v_customer;
  if v_request_id is null then raise exception using errcode='42501', message='deposit unavailable'; end if;
  perform 1 from public.service_requests r where r.id=v_request_id and r.owner_id=v_customer and r.cancelled_at is null for update;
  if not found then raise exception using errcode='22023', message='request unavailable'; end if;
  select * into v_hold from public.service_booking_holds h where h.id=p_hold_id for update;
  if v_hold.state <> 'held' or v_hold.expires_at<=clock_timestamp() then
    raise exception using errcode='22023', message='hold unavailable';
  end if;
  select * into v_existing from public.service_deposit_intents i where i.hold_id=v_hold.id;
  if found then
    if v_existing.status='awaiting_provider' and v_existing.expires_at>clock_timestamp() then
      return jsonb_build_object('id',v_existing.id,'status',v_existing.status,'amount_minor',v_existing.amount_minor,
        'currency',v_existing.currency,'expires_at',v_existing.expires_at,'payable',false);
    end if;
    raise exception using errcode='22023', message='deposit intent unavailable';
  end if;
  if not (select enabled from nestscout_private.booking_v3_settings where singleton) then
    raise exception using errcode='22023', message='booking V3 unavailable';
  end if;
  select * into v_policy from nestscout_private.booking_merchant_policy where singleton;
  if not v_policy.enabled then
    raise exception using errcode='22023', message='deposit provider not configured';
  end if;
  select * into v_quote from public.service_quotes q where q.id=v_hold.quote_id and q.request_id=v_hold.request_id
    and q.version=v_hold.quote_version and q.accepted_at is not null and q.rejected_at is null;
  if not found then raise exception using errcode='40001', message='stale quote'; end if;
  v_amount := ceil(v_quote.amount_minor::numeric * v_policy.deposit_rate_bps / 10000)::bigint;
  if v_amount <= 0 or v_amount > v_quote.amount_minor then
    raise exception using errcode='22023', message='invalid deposit terms';
  end if;
  insert into public.service_deposit_intents (hold_id,request_id,quote_id,quote_version,owner_id,worker_id,
    amount_minor,processor_contract_id,merchant_id,expires_at)
    values (v_hold.id,v_hold.request_id,v_hold.quote_id,v_hold.quote_version,v_hold.owner_id,v_hold.worker_id,
      v_amount,v_policy.processor_contract_id,v_policy.verified_merchant_id,v_hold.expires_at)
    returning * into v_existing;
  return jsonb_build_object('id',v_existing.id,'status',v_existing.status,'amount_minor',v_existing.amount_minor,
    'currency',v_existing.currency,'expires_at',v_existing.expires_at,'payable',false);
end;
$$;
revoke all on function nestscout_private.prepare_service_deposit(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.prepare_service_deposit(uuid) to authenticated;
create function public.prepare_service_deposit(p_hold_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.prepare_service_deposit(p_hold_id); $$;
revoke all on function public.prepare_service_deposit(uuid) from public, anon, authenticated;
grant execute on function public.prepare_service_deposit(uuid) to authenticated;

create function nestscout_private.close_open_deposit_for_hold()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.state='held' and new.state in ('released','expired') then
    update public.service_deposit_intents set status=case when new.state='expired' then 'expired' else 'cancelled' end
      where hold_id=new.id and status='awaiting_provider';
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.close_open_deposit_for_hold() from public, anon, authenticated;
create trigger service_booking_holds_close_unpaid_intents after update of state on public.service_booking_holds
  for each row execute function nestscout_private.close_open_deposit_for_hold();

create function nestscout_private.sweep_expired_booking_holds(p_batch integer default 25)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_request uuid;
  v_count integer;
  v_total integer := 0;
begin
  if p_batch is null or p_batch not between 1 and 500 then
    raise exception using errcode = '22023', message = 'invalid batch';
  end if;
  for v_request in
    select h.request_id from public.service_booking_holds h
    where h.state = 'held' and h.expires_at <= clock_timestamp()
    order by h.expires_at, h.id limit p_batch
  loop
    perform 1 from public.service_requests r where r.id = v_request for update skip locked;
    if not found then continue; end if;
    update public.service_booking_holds set state = 'expired', resolved_at = clock_timestamp()
      where request_id = v_request and state = 'held' and expires_at <= clock_timestamp();
    get diagnostics v_count = row_count;
    v_total := v_total + v_count;
  end loop;
  return v_total;
end;
$$;
revoke all on function nestscout_private.sweep_expired_booking_holds(integer) from public, anon, authenticated;

create function nestscout_private.schedule_booking_hold_sweeper()
returns text language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    return 'pg_cron not installed';
  end if;
  execute 'select cron.unschedule(j.jobid) from cron.job j where j.jobname = ''nestscout-booking-hold-sweeper''';
  execute 'select cron.schedule(''nestscout-booking-hold-sweeper'', ''* * * * *'', ''select nestscout_private.sweep_expired_booking_holds()'')';
  return 'scheduled';
end;
$$;
revoke all on function nestscout_private.schedule_booking_hold_sweeper() from public, anon, authenticated;
select nestscout_private.schedule_booking_hold_sweeper();
