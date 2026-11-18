alter table nestscout_private.service_refunds drop constraint service_refunds_reason_check;
alter table nestscout_private.service_refunds add constraint service_refunds_reason_check check (reason in
  ('late_payment', 'unconsented_payment', 'excess_payment', 'hold_ended_after_payment', 'booking_released', 'operator_decision',
   'deposit_credit_excess', 'balance_overpayment'));

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('quote_received', 'job_assigned', 'job_progress', 'work_submitted', 'job_completed', 'scope_proposed', 'job_offered', 'work_approved',
    'revision_requested', 'work_disputed', 'scope_approved', 'scope_rejected', 'resume_agreed', 'review_received', 'change_requested', 'change_decided',
    'job_auto_accepted', 'dispatch_exhausted', 'job_released', 'job_withdrawn', 'job_escalated', 'escalation_received', 'escalation_resolved',
    'job_en_route', 'job_arrived', 'job_working', 'job_paused', 'booking_hold_ended', 'refund_update', 'balance_due'));

create table nestscout_private.job_settlements (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null unique references public.service_jobs (id),
  request_id uuid not null references public.service_requests (id),
  intent_id uuid not null references public.service_deposit_intents (id),
  owner_id uuid not null references auth.users (id),
  worker_id uuid not null references auth.users (id),
  reference uuid not null unique default gen_random_uuid(),
  agreed_minor bigint not null check (agreed_minor > 0),
  deposit_credit_minor bigint not null check (deposit_credit_minor >= 0),
  balance_due_minor bigint not null check (balance_due_minor >= 0),
  currency text not null default 'VND' check (currency = 'VND'),
  processor_contract_id text not null,
  merchant_id text not null,
  sandbox boolean not null,
  status text not null default 'awaiting_balance' check (status in ('awaiting_balance', 'balance_failed', 'closed')),
  last_failure_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (deposit_credit_minor + balance_due_minor = agreed_minor),
  check ((status = 'closed') = (closed_at is not null))
);
create index job_settlements_owner on nestscout_private.job_settlements (owner_id, created_at desc);
create index job_settlements_worker on nestscout_private.job_settlements (worker_id, created_at desc);
create index job_settlements_open on nestscout_private.job_settlements (created_at) where status <> 'closed';
create index job_settlements_intent on nestscout_private.job_settlements (intent_id);
revoke all on table nestscout_private.job_settlements from public, anon, authenticated;

alter table nestscout_private.payment_evidence
  add column settlement_id uuid references nestscout_private.job_settlements (id),
  add constraint payment_evidence_settlement_purpose check (settlement_id is null or purpose = 'balance'),
  add constraint payment_evidence_balance_linked check (purpose <> 'balance' or disposition = 'unmatched' or settlement_id is not null);
create index payment_evidence_settlement on nestscout_private.payment_evidence (settlement_id) where settlement_id is not null;

create function nestscout_private.settlement_collected_minor(p_settlement_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.amount_minor), 0)::bigint from nestscout_private.payment_evidence e
  where e.settlement_id = p_settlement_id and e.kind = 'payment_received' and e.purpose = 'balance'
    and e.disposition in ('applied', 'excess');
$$;
revoke all on function nestscout_private.settlement_collected_minor(uuid) from public, anon, authenticated;

create function nestscout_private.intent_total_collected_minor(p_intent_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.amount_minor), 0)::bigint from nestscout_private.payment_evidence e
  where e.intent_id = p_intent_id and e.kind = 'payment_received'
    and e.disposition in ('applied', 'excess', 'late', 'unconsented');
$$;
revoke all on function nestscout_private.intent_total_collected_minor(uuid) from public, anon, authenticated;

create or replace function nestscout_private.guard_refund_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_collected bigint;
  v_committed bigint;
begin
  if tg_op = 'INSERT' then
    perform 1 from public.service_deposit_intents i where i.id = new.intent_id for update;
    v_collected := nestscout_private.intent_total_collected_minor(new.intent_id);
    v_committed := nestscout_private.intent_committed_refund_minor(new.intent_id);
    if new.status <> 'requested' or v_committed + new.amount_minor > v_collected then
      raise exception using errcode = '22023', message = 'refund exceeds collected funds';
    end if;
    return new;
  end if;
  if new.intent_id is distinct from old.intent_id or new.amount_minor is distinct from old.amount_minor
    or new.owner_id is distinct from old.owner_id or new.cause_key is distinct from old.cause_key
    or new.reason is distinct from old.reason or new.evidence_id is distinct from old.evidence_id then
    raise exception using errcode = '22023', message = 'refund terms are immutable';
  end if;
  if new.status is distinct from old.status and not (
    (old.status = 'requested' and new.status = 'approved')
    or (old.status = 'approved' and new.status in ('processing', 'failed'))
    or (old.status = 'processing' and new.status in ('succeeded', 'failed', 'unknown'))
    or (old.status = 'unknown' and new.status in ('succeeded', 'failed'))) then
    raise exception using errcode = '22023', message = 'refund transition not allowed';
  end if;
  new.version := old.version + 1;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create or replace function nestscout_private.payment_evidence_result(p_evidence_id uuid, p_duplicate boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('evidence_id', e.id, 'disposition', e.disposition, 'duplicate', p_duplicate,
    'intent_status', i.status, 'booking_confirmed', coalesce(i.confirmed_at is not null, false),
    'settlement_status', (select s.status from nestscout_private.job_settlements s where s.id = e.settlement_id),
    'refund_id', (select r.id from nestscout_private.service_refunds r where r.evidence_id = e.id order by r.created_at limit 1))
  from nestscout_private.payment_evidence e left join public.service_deposit_intents i on i.id = e.intent_id
  where e.id = p_evidence_id;
$$;

create function nestscout_private.open_job_settlement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_intent public.service_deposit_intents%rowtype;
  v_agreed bigint;
  v_net bigint;
  v_credit bigint;
  v_settlement nestscout_private.job_settlements%rowtype;
begin
  select * into v_intent from public.service_deposit_intents i
    where i.request_id = new.request_id and i.confirmed_at is not null and i.status = 'paid'
    order by i.confirmed_at desc limit 1;
  if not found then
    return new;
  end if;
  v_agreed := coalesce(
    (select c.new_amount_minor from public.service_scope_changes c where c.job_id = new.id and c.decision = 'approved' order by c.sequence desc limit 1),
    (select q.amount_minor from public.service_quotes q where q.id = new.quote_id and q.request_id = new.request_id));
  v_net := greatest(0, nestscout_private.intent_total_collected_minor(v_intent.id) - nestscout_private.intent_committed_refund_minor(v_intent.id));
  v_credit := least(v_net, v_agreed);
  insert into nestscout_private.job_settlements (job_id, request_id, intent_id, owner_id, worker_id, agreed_minor, deposit_credit_minor,
    balance_due_minor, processor_contract_id, merchant_id, sandbox, status, closed_at)
    values (new.id, new.request_id, v_intent.id, v_intent.owner_id, new.worker_id, v_agreed, v_credit, v_agreed - v_credit,
      v_intent.processor_contract_id, v_intent.merchant_id, v_intent.sandbox,
      case when v_agreed - v_credit = 0 then 'closed' else 'awaiting_balance' end,
      case when v_agreed - v_credit = 0 then clock_timestamp() end)
    on conflict (job_id) do nothing returning * into v_settlement;
  if v_settlement.id is null then
    return new;
  end if;
  if v_net > v_credit then
    perform nestscout_private.request_booking_refund(v_intent.id, null, v_net - v_credit, 'deposit_credit_excess', 'settlement:' || v_settlement.id::text);
  end if;
  if v_settlement.balance_due_minor > 0 then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      select v_intent.owner_id, 'balance_due', new.request_id, 'Công việc đã được nghiệm thu',
        'Phần còn lại theo báo giá đang chờ thanh toán. Hệ thống chỉ ghi nhận đã nhận tiền khi có xác nhận từ nhà cung cấp thanh toán.';
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.open_job_settlement() from public, anon, authenticated;
create trigger service_jobs_open_settlement after update of stage on public.service_jobs
  for each row when (new.stage = 'completed' and old.stage is distinct from 'completed')
  execute function nestscout_private.open_job_settlement();

alter function nestscout_private.record_payment_evidence(text, text, text, text, text, text, text, uuid, bigint, text, timestamptz, boolean)
  rename to record_deposit_payment_evidence;
revoke all on function nestscout_private.record_deposit_payment_evidence(text, text, text, text, text, text, text, uuid, bigint, text, timestamptz, boolean)
  from public, anon, authenticated, service_role;

create function nestscout_private.record_balance_payment_evidence(
  p_provider text, p_event_id text, p_payload_hash text, p_kind text, p_purpose text, p_contract_id text, p_merchant_id text,
  p_reference uuid, p_amount_minor bigint, p_currency text, p_occurred_at timestamptz, p_sandbox boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing nestscout_private.payment_evidence%rowtype;
  v_settlement nestscout_private.job_settlements%rowtype;
  v_evidence uuid;
  v_disposition text;
  v_before bigint;
  v_total bigint;
  v_excess bigint;
begin
  perform nestscout_private.require_service_role();
  if p_provider is null or p_event_id is null or p_payload_hash is null or p_payload_hash !~ '^[0-9a-f]{64}$'
    or p_kind not in ('payment_received', 'payment_failed') or p_purpose is distinct from 'balance'
    or p_contract_id is null or p_merchant_id is null or p_reference is null or p_amount_minor is null or p_amount_minor <= 0
    or p_currency is distinct from 'VND' or p_occurred_at is null or p_sandbox is null
    or char_length(p_provider) not between 1 and 60 or char_length(p_event_id) not between 1 and 200
    or char_length(p_contract_id) not between 1 and 120 or char_length(p_merchant_id) not between 1 and 120 then
    raise exception using errcode = '22023', message = 'invalid payment evidence';
  end if;
  select * into v_settlement from nestscout_private.job_settlements s where s.reference = p_reference;
  if found then
    perform 1 from public.service_requests r where r.id = v_settlement.request_id for update;
    perform 1 from public.service_deposit_intents i where i.id = v_settlement.intent_id for update;
  end if;
  select * into v_existing from nestscout_private.payment_evidence e where e.provider = p_provider and e.provider_event_id = p_event_id;
  if found then
    if v_existing.payload_hash <> p_payload_hash then
      raise exception using errcode = '40001', message = 'evidence event conflict';
    end if;
    return nestscout_private.payment_evidence_result(v_existing.id, true);
  end if;
  if v_settlement.id is null then
    insert into nestscout_private.payment_evidence (provider, provider_event_id, payload_hash, kind, purpose, processor_contract_id,
      merchant_id, reference, amount_minor, currency, occurred_at, sandbox, intent_id, disposition)
      values (p_provider, p_event_id, p_payload_hash, p_kind, p_purpose, p_contract_id, p_merchant_id, p_reference, p_amount_minor,
        p_currency, p_occurred_at, p_sandbox, null, 'unmatched')
      on conflict (provider, provider_event_id) do nothing returning id into v_evidence;
    if v_evidence is null then
      select * into v_existing from nestscout_private.payment_evidence e where e.provider = p_provider and e.provider_event_id = p_event_id;
      if v_existing.payload_hash <> p_payload_hash then
        raise exception using errcode = '40001', message = 'evidence event conflict';
      end if;
      return nestscout_private.payment_evidence_result(v_existing.id, true);
    end if;
    return nestscout_private.payment_evidence_result(v_evidence, false);
  end if;
  select * into v_settlement from nestscout_private.job_settlements s where s.id = v_settlement.id for update;
  v_before := nestscout_private.settlement_collected_minor(v_settlement.id);
  if p_contract_id <> v_settlement.processor_contract_id or p_merchant_id <> v_settlement.merchant_id
    or p_currency <> v_settlement.currency or p_sandbox <> v_settlement.sandbox then
    v_disposition := 'mismatch';
  elsif p_kind = 'payment_failed' then
    v_disposition := 'failure_recorded';
  elsif v_settlement.status = 'closed' or v_before >= v_settlement.balance_due_minor then
    v_disposition := 'excess';
  else
    v_disposition := 'applied';
  end if;
  insert into nestscout_private.payment_evidence (provider, provider_event_id, payload_hash, kind, purpose, processor_contract_id,
    merchant_id, reference, amount_minor, currency, occurred_at, sandbox, intent_id, settlement_id, disposition)
    values (p_provider, p_event_id, p_payload_hash, p_kind, p_purpose, p_contract_id, p_merchant_id, p_reference, p_amount_minor,
      p_currency, p_occurred_at, p_sandbox, v_settlement.intent_id, v_settlement.id, v_disposition)
    returning id into v_evidence;
  if v_disposition = 'applied' then
    v_total := v_before + p_amount_minor;
    if v_total >= v_settlement.balance_due_minor then
      update nestscout_private.job_settlements set status = 'closed', closed_at = clock_timestamp() where id = v_settlement.id;
      v_excess := v_total - v_settlement.balance_due_minor;
      if v_excess > 0 then
        perform nestscout_private.request_booking_refund(v_settlement.intent_id, v_evidence, v_excess, 'balance_overpayment', 'evidence:' || v_evidence::text);
      end if;
    else
      update nestscout_private.job_settlements set status = 'awaiting_balance' where id = v_settlement.id and status = 'balance_failed';
    end if;
  elsif v_disposition = 'excess' then
    perform nestscout_private.request_booking_refund(v_settlement.intent_id, v_evidence, p_amount_minor, 'balance_overpayment', 'evidence:' || v_evidence::text);
  elsif v_disposition = 'failure_recorded' and v_settlement.status <> 'closed' then
    update nestscout_private.job_settlements set status = 'balance_failed', last_failure_at = clock_timestamp() where id = v_settlement.id;
  end if;
  return nestscout_private.payment_evidence_result(v_evidence, false);
end;
$$;
revoke all on function nestscout_private.record_balance_payment_evidence(text, text, text, text, text, text, text, uuid, bigint, text, timestamptz, boolean)
  from public, anon, authenticated, service_role;

create function nestscout_private.record_payment_evidence(
  p_provider text, p_event_id text, p_payload_hash text, p_kind text, p_purpose text, p_contract_id text, p_merchant_id text,
  p_reference uuid, p_amount_minor bigint, p_currency text, p_occurred_at timestamptz, p_sandbox boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform nestscout_private.require_service_role();
  if p_purpose = 'balance' then
    return nestscout_private.record_balance_payment_evidence(p_provider, p_event_id, p_payload_hash, p_kind, p_purpose, p_contract_id,
      p_merchant_id, p_reference, p_amount_minor, p_currency, p_occurred_at, p_sandbox);
  end if;
  return nestscout_private.record_deposit_payment_evidence(p_provider, p_event_id, p_payload_hash, p_kind, p_purpose, p_contract_id,
    p_merchant_id, p_reference, p_amount_minor, p_currency, p_occurred_at, p_sandbox);
end;
$$;
revoke all on function nestscout_private.record_payment_evidence(text, text, text, text, text, text, text, uuid, bigint, text, timestamptz, boolean)
  from public, anon, authenticated;
grant execute on function nestscout_private.record_payment_evidence(text, text, text, text, text, text, text, uuid, bigint, text, timestamptz, boolean)
  to service_role;

create function nestscout_private.reconcile_job_settlement(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settlement nestscout_private.job_settlements%rowtype;
  v_collected bigint;
begin
  perform nestscout_private.require_service_role();
  select s.request_id into v_settlement.request_id from nestscout_private.job_settlements s where s.job_id = p_job_id;
  if v_settlement.request_id is null then
    raise exception using errcode = '22023', message = 'settlement unavailable';
  end if;
  perform 1 from public.service_requests r where r.id = v_settlement.request_id for update;
  select * into v_settlement from nestscout_private.job_settlements s where s.job_id = p_job_id for update;
  v_collected := nestscout_private.settlement_collected_minor(v_settlement.id);
  if v_settlement.status <> 'closed' and v_collected >= v_settlement.balance_due_minor then
    update nestscout_private.job_settlements set status = 'closed', closed_at = clock_timestamp() where id = v_settlement.id
      returning * into v_settlement;
  end if;
  return jsonb_build_object('settlement_id', v_settlement.id, 'status', v_settlement.status, 'agreed_minor', v_settlement.agreed_minor,
    'deposit_credit_minor', v_settlement.deposit_credit_minor, 'balance_due_minor', v_settlement.balance_due_minor,
    'balance_collected_minor', v_collected, 'closed', v_settlement.status = 'closed');
end;
$$;
revoke all on function nestscout_private.reconcile_job_settlement(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.reconcile_job_settlement(uuid) to service_role;
create function public.reconcile_job_settlement(p_job_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.reconcile_job_settlement(p_job_id); $$;
revoke all on function public.reconcile_job_settlement(uuid) from public, anon, authenticated;
grant execute on function public.reconcile_job_settlement(uuid) to service_role;

create function nestscout_private.customer_settlement_status()
returns table (job_id uuid, request_id uuid, settlement_id uuid, status text, agreed_minor bigint, deposit_credit_minor bigint,
  balance_due_minor bigint, balance_collected_minor bigint, currency text, refund_requested_minor bigint, refund_succeeded_minor bigint,
  payable boolean, created_at timestamptz, closed_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select s.job_id, s.request_id, s.id, s.status, s.agreed_minor, s.deposit_credit_minor, s.balance_due_minor,
    nestscout_private.settlement_collected_minor(s.id), s.currency,
    coalesce((select sum(r.amount_minor) from nestscout_private.service_refunds r where r.intent_id = s.intent_id and r.status <> 'failed'), 0)::bigint,
    coalesce((select sum(r.amount_minor) from nestscout_private.service_refunds r where r.intent_id = s.intent_id and r.status = 'succeeded'), 0)::bigint,
    false, s.created_at, s.closed_at
  from nestscout_private.job_settlements s
  where s.owner_id = auth.uid() and coalesce(auth.jwt() ->> 'is_anonymous', 'false') = 'false'
  order by s.created_at desc, s.id
  limit 100;
$$;
revoke all on function nestscout_private.customer_settlement_status() from public, anon, authenticated;
grant execute on function nestscout_private.customer_settlement_status() to authenticated;
create function public.customer_settlement_status()
returns table (job_id uuid, request_id uuid, settlement_id uuid, status text, agreed_minor bigint, deposit_credit_minor bigint,
  balance_due_minor bigint, balance_collected_minor bigint, currency text, refund_requested_minor bigint, refund_succeeded_minor bigint,
  payable boolean, created_at timestamptz, closed_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.customer_settlement_status(); $$;
revoke all on function public.customer_settlement_status() from public, anon, authenticated;
grant execute on function public.customer_settlement_status() to authenticated;

create function nestscout_private.worker_settlement_status()
returns table (job_id uuid, request_id uuid, status text, agreed_minor bigint, currency text, customer_settled boolean,
  payout_enabled boolean, created_at timestamptz, closed_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select s.job_id, s.request_id, s.status, s.agreed_minor, s.currency, s.status = 'closed', false, s.created_at, s.closed_at
  from nestscout_private.job_settlements s
  where s.worker_id = auth.uid() and nestscout_private.current_worker_eligible()
  order by s.created_at desc, s.id
  limit 100;
$$;
revoke all on function nestscout_private.worker_settlement_status() from public, anon, authenticated;
grant execute on function nestscout_private.worker_settlement_status() to authenticated;
create function public.worker_settlement_status()
returns table (job_id uuid, request_id uuid, status text, agreed_minor bigint, currency text, customer_settled boolean,
  payout_enabled boolean, created_at timestamptz, closed_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.worker_settlement_status(); $$;
revoke all on function public.worker_settlement_status() from public, anon, authenticated;
grant execute on function public.worker_settlement_status() to authenticated;

create or replace function nestscout_private.operator_finance_exceptions()
returns table (kind text, subject_id uuid, intent_id uuid, amount_minor bigint, status text, created_at timestamptz)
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
    select 'unmatched_payment'::text, e.id, null::uuid, e.amount_minor, e.disposition, e.received_at
      from nestscout_private.payment_evidence e where e.disposition in ('unmatched', 'mismatch')
    union all
    select 'refund_' || r.status, r.id, r.intent_id, r.amount_minor, r.status, r.created_at
      from nestscout_private.service_refunds r where r.status in ('requested', 'approved', 'processing', 'unknown', 'failed')
    union all
    select 'paid_unconfirmed', i.id, i.id, i.amount_minor, i.status, i.created_at
      from public.service_deposit_intents i where i.status = 'paid' and i.confirmed_at is null
    union all
    select 'balance_failed', s.id, s.intent_id, s.balance_due_minor, s.status, coalesce(s.last_failure_at, s.created_at)
      from nestscout_private.job_settlements s where s.status = 'balance_failed'
    order by 6, 1, 2
    limit 500;
end;
$$;
