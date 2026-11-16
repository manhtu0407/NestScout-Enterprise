alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('quote_received', 'job_assigned', 'job_progress', 'work_submitted', 'job_completed', 'scope_proposed', 'job_offered', 'work_approved',
    'revision_requested', 'work_disputed', 'scope_approved', 'scope_rejected', 'resume_agreed', 'review_received', 'change_requested', 'change_decided',
    'job_auto_accepted', 'dispatch_exhausted', 'job_released', 'job_withdrawn', 'job_escalated', 'escalation_received', 'escalation_resolved',
    'job_en_route', 'job_arrived', 'job_working', 'job_paused', 'booking_hold_ended', 'refund_update', 'balance_due', 'case_resolved', 'payout_update'));

create table nestscout_private.worker_payout_policy (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  fee_bps integer check (fee_bps is null or fee_bps between 0 and 10000),
  hold_hours integer check (hold_hours is null or hold_hours >= 0),
  approved_by text,
  approved_reference text,
  updated_at timestamptz not null default clock_timestamp(),
  check (not enabled or (fee_bps is not null and hold_hours is not null and approved_by is not null and approved_reference is not null))
);
insert into nestscout_private.worker_payout_policy (singleton) values (true);
revoke all on table nestscout_private.worker_payout_policy from public, anon, authenticated;

create table nestscout_private.worker_payouts (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references nestscout_private.job_settlements (id),
  worker_id uuid not null references auth.users (id),
  gross_minor bigint not null check (gross_minor > 0),
  fee_minor bigint not null check (fee_minor >= 0),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'VND' check (currency = 'VND'),
  request_key uuid not null unique,
  status text not null default 'requested' check (status in ('requested', 'approved', 'processing', 'succeeded', 'failed', 'unknown')),
  requested_by uuid not null references auth.users (id),
  approved_by uuid references auth.users (id),
  approved_at timestamptz,
  provider_payout_ref text check (char_length(provider_payout_ref) between 1 and 200),
  note text check (char_length(note) <= 500),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (gross_minor = fee_minor + amount_minor),
  check ((status = 'requested') = (approved_by is null and approved_at is null)),
  check (status <> 'succeeded' or provider_payout_ref is not null)
);
create unique index worker_payouts_one_live_per_settlement on nestscout_private.worker_payouts (settlement_id) where status <> 'failed';
create unique index worker_payouts_provider_ref on nestscout_private.worker_payouts (provider_payout_ref) where provider_payout_ref is not null;
create index worker_payouts_open on nestscout_private.worker_payouts (created_at) where status in ('requested', 'approved', 'processing', 'unknown');
revoke all on table nestscout_private.worker_payouts from public, anon, authenticated;

create table nestscout_private.worker_payout_events (
  id uuid primary key default gen_random_uuid(),
  payout_id uuid not null references nestscout_private.worker_payouts (id),
  provider text not null check (char_length(provider) between 1 and 60),
  provider_event_id text not null check (char_length(provider_event_id) between 1 and 200),
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  outcome text not null check (outcome in ('succeeded', 'failed', 'unknown')),
  created_at timestamptz not null default clock_timestamp(),
  unique (provider, provider_event_id)
);
revoke all on table nestscout_private.worker_payout_events from public, anon, authenticated;

create function nestscout_private.guard_payout_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'requested' then
      raise exception using errcode = '22023', message = 'payout must start requested';
    end if;
    return new;
  end if;
  if new.settlement_id is distinct from old.settlement_id or new.worker_id is distinct from old.worker_id
    or new.gross_minor is distinct from old.gross_minor or new.fee_minor is distinct from old.fee_minor
    or new.amount_minor is distinct from old.amount_minor or new.request_key is distinct from old.request_key
    or new.requested_by is distinct from old.requested_by then
    raise exception using errcode = '22023', message = 'payout terms are immutable';
  end if;
  if new.status is distinct from old.status and not (
    (old.status = 'requested' and new.status = 'approved')
    or (old.status = 'approved' and new.status in ('processing', 'failed'))
    or (old.status = 'processing' and new.status in ('succeeded', 'failed', 'unknown'))
    or (old.status = 'unknown' and new.status in ('succeeded', 'failed'))) then
    raise exception using errcode = '22023', message = 'payout transition not allowed';
  end if;
  new.version := old.version + 1;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function nestscout_private.guard_payout_change() from public, anon, authenticated;
create trigger worker_payouts_guard before insert or update on nestscout_private.worker_payouts
  for each row execute function nestscout_private.guard_payout_change();

create function nestscout_private.operator_request_worker_payout(p_settlement_id uuid, p_key uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_finance nestscout_private.operator_finance_policy%rowtype;
  v_policy nestscout_private.worker_payout_policy%rowtype;
  v_settlement nestscout_private.job_settlements%rowtype;
  v_existing nestscout_private.worker_payouts%rowtype;
  v_payout nestscout_private.worker_payouts%rowtype;
  v_clawback bigint;
  v_gross bigint;
  v_fee bigint;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(v_actor) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  if p_settlement_id is null or p_key is null or v_note is null or char_length(v_note) > 500 then
    raise exception using errcode = '22023', message = 'invalid payout request';
  end if;
  v_finance := nestscout_private.require_finance_authority(v_actor);
  select * into v_policy from nestscout_private.worker_payout_policy;
  if not v_policy.enabled then
    raise exception using errcode = '42501', message = 'payout authority not enabled';
  end if;
  select * into v_existing from nestscout_private.worker_payouts p where p.request_key = p_key;
  if found then
    if v_existing.settlement_id = p_settlement_id and v_existing.requested_by = v_actor then
      return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'amount_minor', v_existing.amount_minor, 'duplicate', true);
    end if;
    raise exception using errcode = '22023', message = 'payout key conflict';
  end if;
  select * into v_settlement from nestscout_private.job_settlements s where s.id = p_settlement_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'settlement unavailable';
  end if;
  if v_actor in (v_settlement.owner_id, v_settlement.worker_id) then
    raise exception using errcode = '42501', message = 'operator unavailable';
  end if;
  if v_settlement.status <> 'closed' then
    raise exception using errcode = '22023', message = 'settlement not closed';
  end if;
  if v_settlement.closed_at + make_interval(hours => v_policy.hold_hours) > clock_timestamp() then
    raise exception using errcode = '22023', message = 'payout hold active';
  end if;
  if exists (select 1 from public.service_cases c
    where c.job_id = v_settlement.job_id
      and not exists (select 1 from nestscout_private.service_case_resolutions r where r.case_id = c.id)) then
    raise exception using errcode = '22023', message = 'open case blocks payout';
  end if;
  if exists (select 1 from nestscout_private.worker_payouts p where p.settlement_id = p_settlement_id and p.status <> 'failed') then
    raise exception using errcode = '40001', message = 'payout already requested';
  end if;
  select coalesce(sum(r.amount_minor), 0)::bigint into v_clawback from nestscout_private.service_refunds r
    where r.intent_id = v_settlement.intent_id and r.status <> 'failed' and r.reason in ('case_resolution', 'operator_decision')
      and r.created_at >= v_settlement.created_at;
  v_gross := v_settlement.agreed_minor - v_clawback;
  if v_gross <= 0 then
    raise exception using errcode = '22023', message = 'nothing payable';
  end if;
  v_fee := (v_gross * v_policy.fee_bps) / 10000;
  if v_gross - v_fee <= 0 then
    raise exception using errcode = '22023', message = 'nothing payable';
  end if;
  insert into nestscout_private.worker_payouts (settlement_id, worker_id, gross_minor, fee_minor, amount_minor, request_key, requested_by, note)
    values (v_settlement.id, v_settlement.worker_id, v_gross, v_fee, v_gross - v_fee, p_key, v_actor, v_note) returning * into v_payout;
  return jsonb_build_object('id', v_payout.id, 'status', v_payout.status, 'amount_minor', v_payout.amount_minor,
    'fee_minor', v_payout.fee_minor, 'duplicate', false);
end;
$$;
revoke all on function nestscout_private.operator_request_worker_payout(uuid, uuid, text) from public, anon, authenticated;
grant execute on function nestscout_private.operator_request_worker_payout(uuid, uuid, text) to authenticated;
create function public.operator_request_worker_payout(p_settlement_id uuid, p_key uuid, p_note text)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.operator_request_worker_payout(p_settlement_id, p_key, p_note); $$;
revoke all on function public.operator_request_worker_payout(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.operator_request_worker_payout(uuid, uuid, text) to authenticated;

create function nestscout_private.approve_worker_payout(p_payout_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_finance nestscout_private.operator_finance_policy%rowtype;
  v_policy nestscout_private.worker_payout_policy%rowtype;
  v_payout nestscout_private.worker_payouts%rowtype;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(v_actor) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  v_finance := nestscout_private.require_finance_authority(v_actor);
  select * into v_policy from nestscout_private.worker_payout_policy;
  if not v_policy.enabled then
    raise exception using errcode = '42501', message = 'payout authority not enabled';
  end if;
  select * into v_payout from nestscout_private.worker_payouts p where p.id = p_payout_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'payout unavailable';
  end if;
  if v_actor in (v_payout.worker_id, (select s.owner_id from nestscout_private.job_settlements s where s.id = v_payout.settlement_id)) then
    raise exception using errcode = '42501', message = 'operator unavailable';
  end if;
  if v_payout.status = 'requested' then
    if v_finance.require_second_approver and v_payout.requested_by = v_actor then
      raise exception using errcode = '42501', message = 'second approver required';
    end if;
    update nestscout_private.worker_payouts set status = 'approved', approved_by = v_actor, approved_at = clock_timestamp()
      where id = v_payout.id returning * into v_payout;
  end if;
  return jsonb_build_object('id', v_payout.id, 'status', v_payout.status, 'amount_minor', v_payout.amount_minor);
end;
$$;
revoke all on function nestscout_private.approve_worker_payout(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.approve_worker_payout(uuid) to authenticated;
create function public.approve_worker_payout(p_payout_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.approve_worker_payout(p_payout_id); $$;
revoke all on function public.approve_worker_payout(uuid) from public, anon, authenticated;
grant execute on function public.approve_worker_payout(uuid) to authenticated;

create function nestscout_private.begin_worker_payout(p_payout_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payout nestscout_private.worker_payouts%rowtype;
begin
  perform nestscout_private.require_service_role();
  select * into v_payout from nestscout_private.worker_payouts p where p.id = p_payout_id for update;
  if not found or v_payout.status not in ('approved', 'processing') then
    raise exception using errcode = '22023', message = 'payout unavailable';
  end if;
  if v_payout.status = 'approved' then
    update nestscout_private.worker_payouts set status = 'processing' where id = v_payout.id returning * into v_payout;
  end if;
  return jsonb_build_object('id', v_payout.id, 'status', v_payout.status, 'amount_minor', v_payout.amount_minor,
    'currency', v_payout.currency, 'worker_id', v_payout.worker_id);
end;
$$;
revoke all on function nestscout_private.begin_worker_payout(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.begin_worker_payout(uuid) to service_role;
create function public.begin_worker_payout(p_payout_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.begin_worker_payout(p_payout_id); $$;
revoke all on function public.begin_worker_payout(uuid) from public, anon, authenticated;
grant execute on function public.begin_worker_payout(uuid) to service_role;

create function nestscout_private.record_worker_payout_outcome(
  p_payout_id uuid, p_provider text, p_event_id text, p_payload_hash text, p_outcome text, p_provider_ref text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payout nestscout_private.worker_payouts%rowtype;
  v_event nestscout_private.worker_payout_events%rowtype;
  v_request uuid;
begin
  perform nestscout_private.require_service_role();
  if p_payout_id is null or p_provider is null or p_event_id is null or p_payload_hash is null or p_payload_hash !~ '^[0-9a-f]{64}$'
    or p_outcome not in ('succeeded', 'failed', 'unknown') or (p_outcome = 'succeeded' and nullif(btrim(coalesce(p_provider_ref, '')), '') is null)
    or char_length(p_provider) not between 1 and 60 or char_length(p_event_id) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'invalid payout evidence';
  end if;
  select * into v_payout from nestscout_private.worker_payouts p where p.id = p_payout_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'payout unavailable';
  end if;
  select * into v_event from nestscout_private.worker_payout_events e where e.provider = p_provider and e.provider_event_id = p_event_id;
  if found then
    if v_event.payload_hash <> p_payload_hash or v_event.payout_id <> p_payout_id then
      raise exception using errcode = '40001', message = 'evidence event conflict';
    end if;
    return jsonb_build_object('id', v_payout.id, 'status', v_payout.status, 'duplicate', true);
  end if;
  if v_payout.status in ('succeeded', 'failed') then
    if v_payout.status <> p_outcome then
      raise exception using errcode = '40001', message = 'payout already final';
    end if;
    insert into nestscout_private.worker_payout_events (payout_id, provider, provider_event_id, payload_hash, outcome)
      values (v_payout.id, p_provider, p_event_id, p_payload_hash, p_outcome);
    return jsonb_build_object('id', v_payout.id, 'status', v_payout.status, 'duplicate', true);
  end if;
  if v_payout.status not in ('processing', 'unknown') then
    raise exception using errcode = '22023', message = 'payout transition not allowed';
  end if;
  insert into nestscout_private.worker_payout_events (payout_id, provider, provider_event_id, payload_hash, outcome)
    values (v_payout.id, p_provider, p_event_id, p_payload_hash, p_outcome);
  if v_payout.status <> p_outcome then
    update nestscout_private.worker_payouts
      set status = p_outcome, provider_payout_ref = coalesce(nullif(btrim(p_provider_ref), ''), provider_payout_ref)
      where id = v_payout.id returning * into v_payout;
    select s.request_id into v_request from nestscout_private.job_settlements s where s.id = v_payout.settlement_id;
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      values (v_payout.worker_id, 'payout_update', v_request,
        case p_outcome when 'succeeded' then 'Khoản thanh toán công việc đã được xác nhận' when 'failed' then 'Thanh toán công việc chưa thực hiện được'
          else 'Thanh toán công việc đang được kiểm tra' end,
        case p_outcome when 'succeeded' then 'Nhà cung cấp thanh toán đã xác nhận khoản chuyển cho công việc này.'
          when 'failed' then 'Khoản chuyển chưa thực hiện được; chúng tôi sẽ xử lý lại, bạn chưa nhận được tiền.'
          else 'Chưa xác định được kết quả chuyển tiền; chúng tôi đang đối soát trước khi báo lại.' end);
  end if;
  return jsonb_build_object('id', v_payout.id, 'status', v_payout.status, 'duplicate', false);
end;
$$;
revoke all on function nestscout_private.record_worker_payout_outcome(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function nestscout_private.record_worker_payout_outcome(uuid, text, text, text, text, text) to service_role;
create function public.record_worker_payout_outcome(
  p_payout_id uuid, p_provider text, p_event_id text, p_payload_hash text, p_outcome text, p_provider_ref text)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.record_worker_payout_outcome(p_payout_id, p_provider, p_event_id, p_payload_hash, p_outcome, p_provider_ref); $$;
revoke all on function public.record_worker_payout_outcome(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_worker_payout_outcome(uuid, text, text, text, text, text) to service_role;

drop function public.worker_settlement_status();
drop function nestscout_private.worker_settlement_status();
create function nestscout_private.worker_settlement_status()
returns table (job_id uuid, request_id uuid, status text, agreed_minor bigint, currency text, customer_settled boolean,
  payout_enabled boolean, created_at timestamptz, closed_at timestamptz, payout_status text, payout_amount_minor bigint, payout_fee_minor bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select s.job_id, s.request_id, s.status, s.agreed_minor, s.currency, s.status = 'closed',
    (select p.enabled from nestscout_private.worker_payout_policy p) and (select f.enabled from nestscout_private.operator_finance_policy f),
    s.created_at, s.closed_at, w.status, w.amount_minor, w.fee_minor
  from nestscout_private.job_settlements s
  left join nestscout_private.worker_payouts w on w.settlement_id = s.id and w.status <> 'failed'
  where s.worker_id = auth.uid() and nestscout_private.current_worker_eligible()
  order by s.created_at desc, s.id
  limit 100;
$$;
revoke all on function nestscout_private.worker_settlement_status() from public, anon, authenticated;
grant execute on function nestscout_private.worker_settlement_status() to authenticated;
create function public.worker_settlement_status()
returns table (job_id uuid, request_id uuid, status text, agreed_minor bigint, currency text, customer_settled boolean,
  payout_enabled boolean, created_at timestamptz, closed_at timestamptz, payout_status text, payout_amount_minor bigint, payout_fee_minor bigint)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.worker_settlement_status(); $$;
revoke all on function public.worker_settlement_status() from public, anon, authenticated;
grant execute on function public.worker_settlement_status() to authenticated;

create function nestscout_private.operator_pending_worker_payouts()
returns table (payout_id uuid, settlement_id uuid, job_id uuid, status text, gross_minor bigint, fee_minor bigint, amount_minor bigint,
  requested_by_me boolean, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(auth.uid()) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  return query
    select p.id, p.settlement_id, s.job_id, p.status, p.gross_minor, p.fee_minor, p.amount_minor, p.requested_by = auth.uid(), p.created_at
    from nestscout_private.worker_payouts p join nestscout_private.job_settlements s on s.id = p.settlement_id
    where p.status in ('requested', 'approved', 'processing', 'unknown')
    order by p.created_at, p.id
    limit 200;
end;
$$;
revoke all on function nestscout_private.operator_pending_worker_payouts() from public, anon, authenticated;
grant execute on function nestscout_private.operator_pending_worker_payouts() to authenticated;
create function public.operator_pending_worker_payouts()
returns table (payout_id uuid, settlement_id uuid, job_id uuid, status text, gross_minor bigint, fee_minor bigint, amount_minor bigint,
  requested_by_me boolean, created_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.operator_pending_worker_payouts(); $$;
revoke all on function public.operator_pending_worker_payouts() from public, anon, authenticated;
grant execute on function public.operator_pending_worker_payouts() to authenticated;
