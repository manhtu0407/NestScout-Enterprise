create table nestscout_private.finance_debt_repayment_intents (
  reference uuid primary key default gen_random_uuid(),
  worker_id uuid not null references nestscout_private.finance_worker_accounts (worker_id),
  policy_version bigint not null references nestscout_private.finance_policy_versions (version),
  amount_minor bigint not null check (amount_minor between 1 and 9007199254740991),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  check (expires_at > created_at),
  unique (reference, worker_id, amount_minor)
);
create index finance_debt_repayment_worker on nestscout_private.finance_debt_repayment_intents (worker_id, created_at desc);

create table nestscout_private.finance_debt_repayment_evidence (
  event_id uuid primary key,
  reference uuid not null references nestscout_private.finance_debt_repayment_intents (reference),
  observed_scope text not null,
  observed_amount bigint not null check (observed_amount >= 0),
  observed_currency text not null,
  observed_final boolean not null,
  disposition text not null check (disposition in ('matched', 'mismatch', 'partial', 'uncertain', 'late', 'already_closed', 'balance_changed')),
  received_at timestamptz not null default clock_timestamp(),
  unique (event_id, reference, disposition)
);
create index finance_debt_repayment_evidence_reference on nestscout_private.finance_debt_repayment_evidence (reference);

create table nestscout_private.finance_debt_repayment_journal (
  reference uuid primary key,
  worker_id uuid not null,
  amount_minor bigint not null,
  event_id uuid not null unique,
  disposition text generated always as ('matched'::text) stored,
  posted_at timestamptz not null default clock_timestamp(),
  foreign key (reference, worker_id, amount_minor) references nestscout_private.finance_debt_repayment_intents (reference, worker_id, amount_minor),
  foreign key (event_id, reference, disposition) references nestscout_private.finance_debt_repayment_evidence (event_id, reference, disposition)
);
create index finance_debt_repayment_journal_worker on nestscout_private.finance_debt_repayment_journal (worker_id, posted_at desc);

create table nestscout_private.finance_debt_repayment_allocations (
  debt_job uuid not null references nestscout_private.finance_debt_obligations (job_id),
  reference uuid not null references nestscout_private.finance_debt_repayment_journal (reference),
  amount_minor bigint not null check (amount_minor > 0),
  primary key (debt_job, reference)
);

alter table nestscout_private.finance_debt_repayment_intents enable row level security;
alter table nestscout_private.finance_debt_repayment_evidence enable row level security;
alter table nestscout_private.finance_debt_repayment_journal enable row level security;
alter table nestscout_private.finance_debt_repayment_allocations enable row level security;
revoke all on table nestscout_private.finance_debt_repayment_intents, nestscout_private.finance_debt_repayment_evidence,
  nestscout_private.finance_debt_repayment_journal, nestscout_private.finance_debt_repayment_allocations
  from public, anon, authenticated, service_role;

create view nestscout_private.finance_debt_recoveries with (security_invoker = true) as
  select debt_job, amount_minor from nestscout_private.finance_debt_allocations
  union all select debt_job, amount_minor from nestscout_private.finance_debt_repayment_allocations;
revoke all on table nestscout_private.finance_debt_recoveries from public, anon, authenticated, service_role;

create or replace function nestscout_private.finance_open_debts(p_worker uuid)
returns table (job_id uuid, incurred_at timestamptz, due_on date, outstanding bigint)
language sql stable set search_path = ''
as $$
  select d.job_id, d.incurred_at, d.due_on, (d.amount_minor - coalesce(sum(a.amount_minor), 0))::bigint
  from nestscout_private.finance_debt_obligations d
  left join nestscout_private.finance_debt_recoveries a on a.debt_job = d.job_id
  where d.worker_id = p_worker
  group by d.job_id
  having d.amount_minor > coalesce(sum(a.amount_minor), 0)
  order by d.due_on, d.incurred_at, d.job_id;
$$;

create function nestscout_private.finance_debt_repayment_basis(p_worker uuid)
returns table (policy_version bigint, run_scope text, expires_at timestamptz, outstanding bigint)
language sql stable set search_path = ''
as $$
  select p.version, p.test_run, p.test_expires_at, sum(d.outstanding)::bigint
  from nestscout_private.finance_policy_for_actor(p_worker, null) p
  join public.worker_access_grants g on g.user_id = p_worker and g.status = 'active'
  join nestscout_private.worker_dispatch_eligibility e on e.user_id = p_worker and e.active and e.basis = 'local_fixture'
  cross join lateral nestscout_private.finance_open_debts(p_worker) d
  join nestscout_private.finance_orders o on o.job_id = d.job_id
  join nestscout_private.finance_policy_versions debt_policy on debt_policy.version = o.policy_version
    and debt_policy.test_run = p.test_run
  where p.policy_revision = 2 and p.test_run is not null
  group by p.version, p.test_run, p.test_expires_at;
$$;

create function nestscout_private.finance_debt_repayment_json(p_reference uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('reference', i.reference, 'amount', i.amount_minor::text, 'state',
    case when exists (select 1 from nestscout_private.finance_debt_repayment_journal j where j.reference = i.reference) then 'settled'
      when exists (select 1 from nestscout_private.finance_debt_repayment_evidence e where e.reference = i.reference) then 'review'
      else 'awaiting_payment' end)
  from nestscout_private.finance_debt_repayment_intents i where i.reference = p_reference;
$$;

create function nestscout_private.finance_open_debt_repayment(p_worker uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_basis record;
  v_reference uuid;
begin
  perform 1 from nestscout_private.finance_worker_accounts where worker_id = p_worker for update;
  select * into v_basis from nestscout_private.finance_debt_repayment_basis(p_worker);
  if not found then return null; end if;
  select i.reference into v_reference from nestscout_private.finance_debt_repayment_intents i
    join nestscout_private.finance_policy_versions p on p.version = i.policy_version and p.test_run = v_basis.run_scope
    where i.worker_id = p_worker
      and (i.expires_at > clock_timestamp() or exists (select 1 from nestscout_private.finance_debt_repayment_evidence e where e.reference = i.reference))
      and not exists (select 1 from nestscout_private.finance_debt_repayment_journal j where j.reference = i.reference)
    order by i.created_at desc, i.reference limit 1;
  if v_reference is null then
    insert into nestscout_private.finance_debt_repayment_intents (worker_id, policy_version, amount_minor, expires_at)
    values (p_worker, v_basis.policy_version, v_basis.outstanding, v_basis.expires_at) returning reference into v_reference;
  end if;
  return nestscout_private.finance_debt_repayment_json(v_reference);
end;
$$;

create function public.finance_open_debt_repayment(p_worker uuid)
returns jsonb language sql set search_path = ''
as $$ select nestscout_private.finance_open_debt_repayment(p_worker); $$;

create function nestscout_private.finance_debt_repayment_context(p_worker uuid, p_reference uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('scope', p.test_run, 'amount', i.amount_minor::text)
  from nestscout_private.finance_debt_repayment_intents i
  join nestscout_private.finance_policy_versions pinned on pinned.version = i.policy_version
  join nestscout_private.finance_policy_for_actor(p_worker, null) p on p.test_run = pinned.test_run and p.policy_revision = 2
  join public.worker_access_grants g on g.user_id = p_worker and g.status = 'active'
  join nestscout_private.worker_dispatch_eligibility e on e.user_id = p_worker and e.active and e.basis = 'local_fixture'
  where i.worker_id = p_worker and i.reference = p_reference;
$$;

create function public.finance_debt_repayment_context(p_worker uuid, p_reference uuid)
returns jsonb language sql stable set search_path = ''
as $$ select nestscout_private.finance_debt_repayment_context(p_worker, p_reference); $$;

create function nestscout_private.finance_record_debt_repayment(p_worker uuid, p_reference uuid, p_event uuid,
  p_scope text, p_amount bigint, p_currency text, p_final boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_intent nestscout_private.finance_debt_repayment_intents%rowtype;
  v_existing nestscout_private.finance_debt_repayment_evidence%rowtype;
  v_basis record;
  v_context jsonb;
  v_disposition text;
  v_allocated bigint;
begin
  perform 1 from nestscout_private.finance_worker_accounts where worker_id = p_worker for update;
  v_context := nestscout_private.finance_debt_repayment_context(p_worker, p_reference);
  if v_context is null then raise exception using errcode = '42501', message = 'synthetic repayment unavailable'; end if;
  select * into strict v_intent from nestscout_private.finance_debt_repayment_intents where reference = p_reference;
  select * into v_existing from nestscout_private.finance_debt_repayment_evidence where event_id = p_event;
  if found then
    if (v_existing.reference, v_existing.observed_scope, v_existing.observed_amount, v_existing.observed_currency, v_existing.observed_final)
      is distinct from (p_reference, p_scope, p_amount, p_currency, coalesce(p_final, false)) then
      raise exception using errcode = '22023', message = 'repayment evidence conflict';
    end if;
    return nestscout_private.finance_debt_repayment_json(p_reference);
  end if;
  select * into v_basis from nestscout_private.finance_debt_repayment_basis(p_worker);
  v_disposition := case
    when exists (select 1 from nestscout_private.finance_debt_repayment_journal j where j.reference = p_reference) then 'already_closed'
    when v_intent.expires_at <= clock_timestamp() then 'late'
    when p_scope is distinct from v_context->>'scope' or p_currency is distinct from 'VND' or p_amount > v_intent.amount_minor then 'mismatch'
    when p_final is distinct from true or exists (select 1 from nestscout_private.finance_debt_repayment_evidence e where e.reference = p_reference) then 'uncertain'
    when p_amount < v_intent.amount_minor then 'partial'
    when v_basis.outstanding is distinct from v_intent.amount_minor then 'balance_changed'
    else 'matched' end;
  insert into nestscout_private.finance_debt_repayment_evidence
    (event_id, reference, observed_scope, observed_amount, observed_currency, observed_final, disposition)
    values (p_event, p_reference, p_scope, p_amount, p_currency, coalesce(p_final, false), v_disposition);
  if v_disposition = 'matched' then
    insert into nestscout_private.finance_debt_repayment_journal (reference, worker_id, amount_minor, event_id)
    values (p_reference, p_worker, p_amount, p_event);
    with allocated as (
      insert into nestscout_private.finance_debt_repayment_allocations (debt_job, reference, amount_minor)
      select d.job_id, p_reference, d.outstanding
      from nestscout_private.finance_open_debts(p_worker) d
      join nestscout_private.finance_orders o on o.job_id = d.job_id
      join nestscout_private.finance_policy_versions p on p.version = o.policy_version and p.test_run = v_basis.run_scope
      returning amount_minor
    ) select sum(amount_minor) into v_allocated from allocated;
    if v_allocated is distinct from p_amount then raise exception using errcode = '40001', message = 'repayment basis changed'; end if;
  end if;
  return nestscout_private.finance_debt_repayment_json(p_reference);
end;
$$;

create function public.finance_record_debt_repayment(p_worker uuid, p_reference uuid, p_event uuid,
  p_scope text, p_amount bigint, p_currency text, p_final boolean)
returns jsonb language sql set search_path = ''
as $$ select nestscout_private.finance_record_debt_repayment(p_worker, p_reference, p_event, p_scope, p_amount, p_currency, p_final); $$;

revoke all on function nestscout_private.finance_debt_repayment_basis(uuid), nestscout_private.finance_debt_repayment_json(uuid),
  nestscout_private.finance_open_debt_repayment(uuid), public.finance_open_debt_repayment(uuid),
  nestscout_private.finance_debt_repayment_context(uuid, uuid), public.finance_debt_repayment_context(uuid, uuid),
  nestscout_private.finance_record_debt_repayment(uuid, uuid, uuid, text, bigint, text, boolean),
  public.finance_record_debt_repayment(uuid, uuid, uuid, text, bigint, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function nestscout_private.finance_open_debt_repayment(uuid), public.finance_open_debt_repayment(uuid),
  nestscout_private.finance_debt_repayment_context(uuid, uuid), public.finance_debt_repayment_context(uuid, uuid),
  nestscout_private.finance_record_debt_repayment(uuid, uuid, uuid, text, bigint, text, boolean),
  public.finance_record_debt_repayment(uuid, uuid, uuid, text, bigint, text, boolean) to service_role;

create or replace function nestscout_private.finance_worker_position(p_worker uuid)
returns table (balance bigint, reserved bigint, held bigint)
language sql stable set search_path = ''
as $$
  with posted as (
    select coalesce(sum(j.worker_delta_minor), 0) as balance,
      coalesce(sum(case when v.policy_revision = 2 then o.commission_minor - o.discount_minor else o.commission_minor end)
        filter (where o.method = 'direct' and o.status <> 'settled'), 0) as reserved
    from nestscout_private.finance_orders o
    join nestscout_private.finance_policy_versions v on v.version = o.policy_version
    left join nestscout_private.finance_order_journal j on j.job_id = o.job_id
    where o.worker_id = p_worker
  ), withdrawals as (
    select coalesce(sum(w.amount_minor) filter (where w.state = 'paid'), 0) as paid,
      coalesce(sum(w.amount_minor) filter (where w.state in ('requested', 'processing', 'uncertain')), 0) as held
    from nestscout_private.finance_withdrawal_requests w where w.worker_id = p_worker
  ), rewards as (
    select coalesce(sum(a.amount_minor), 0) as earned from (
      select x.amount_minor from nestscout_private.finance_reward_awards x where x.worker_id = p_worker
      union all
      select x.amount_minor from nestscout_private.finance_monthly_awards x where x.worker_id = p_worker
    ) a
  )
  select (p.balance + r.earned - w.paid + (select coalesce(sum(j.amount_minor), 0)
    from nestscout_private.finance_debt_repayment_journal j where j.worker_id = p_worker))::bigint,
    (p.reserved + (select coalesce(sum(c.commission_minor), 0) from nestscout_private.finance_active_commitments(p_worker) c))::bigint,
    w.held::bigint
  from posted p cross join withdrawals w cross join rewards r;
$$;

create or replace function nestscout_private.finance_worker_account()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_position record;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.current_worker_eligible() then
    raise exception using errcode = '42501', message = 'worker access required';
  end if;
  select * into v_position from nestscout_private.finance_worker_position(v_actor);
  return jsonb_build_object(
    'earned', (select coalesce(sum(o.worker_earnings_minor), 0)::text from nestscout_private.finance_orders o
      join nestscout_private.finance_order_journal j on j.job_id = o.job_id where o.worker_id = v_actor),
    'debt_obligations', (select coalesce(jsonb_agg(jsonb_build_object('job', d.job_id, 'incurred', d.incurred_at,
      'due_on', d.due_on, 'outstanding', d.outstanding::text) order by d.due_on, d.incurred_at, d.job_id), '[]'::jsonb)
      from nestscout_private.finance_open_debts(v_actor) d),
    'debt_repayment_available', exists (select 1 from nestscout_private.finance_debt_repayment_basis(v_actor)),
    'debt_warning', coalesce((select greatest(0, v_position.reserved + v_position.held - v_position.balance::numeric)
      >= p.direct_debt_warning_minor from nestscout_private.finance_policy_for_actor(v_actor, null) p where p.policy_revision = 2), false),
    'balance', v_position.balance::text, 'reserved', v_position.reserved::text, 'held', v_position.held::text,
    'available', greatest(0, v_position.balance - v_position.reserved - v_position.held)::text,
    'debt', greatest(0::numeric, -v_position.balance::numeric)::text,
    'entries', (
      select coalesce(jsonb_agg(row_item order by posted_at desc, job_id), '[]'::jsonb)
      from (
        select o.job_id, j.posted_at, jsonb_build_object('job', o.job_id, 'at', j.posted_at,
          'commission', j.commission_minor::text, 'promotion', j.promotion_minor::text,
          'delta', j.worker_delta_minor::text, 'earnings', o.worker_earnings_minor::text) as row_item
        from nestscout_private.finance_order_journal j join nestscout_private.finance_orders o on o.job_id = j.job_id
        where o.worker_id = v_actor
        union all
        select j.reference, j.posted_at, jsonb_build_object('job', j.reference, 'at', j.posted_at,
          'commission', '0', 'promotion', '0', 'delta', j.amount_minor::text, 'kind', 'debt_repayment')
        from nestscout_private.finance_debt_repayment_journal j where j.worker_id = v_actor
        order by posted_at desc, job_id limit 25
      ) recent
    )
  );
end;
$$;

create or replace function nestscout_private.admin_finance_summary(p_sandbox boolean)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
begin
  if v_run is null or p_sandbox is distinct from true then perform nestscout_private.require_admin_read(); end if;
  return (
    with scoped as (
      select o.*, p.policy_revision from nestscout_private.finance_orders o join nestscout_private.finance_policy_versions p on p.version = o.policy_version
      where (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
    ), payouts as (
      select w.* from nestscout_private.finance_withdrawal_requests w
      join nestscout_private.finance_policy_versions p on p.version = w.policy_version where (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
    ), awards as (
      select a.worker_id, a.amount_minor from nestscout_private.finance_reward_awards a
      join nestscout_private.finance_policy_versions p on p.version = a.policy_version where (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
      union all
      select a.worker_id, a.amount_minor from nestscout_private.finance_monthly_awards a
      join nestscout_private.finance_policy_versions p on p.version = a.policy_version where (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
    ), repayments as (
      select j.* from nestscout_private.finance_debt_repayment_journal j
      join nestscout_private.finance_debt_repayment_intents i using (reference)
      join nestscout_private.finance_policy_versions p on p.version = i.policy_version
      where p_sandbox and (v_run is null or p.test_run = v_run)
    ), movements as (
      select o.worker_id, j.worker_delta_minor as delta from scoped o join nestscout_private.finance_order_journal j using (job_id)
      union all select worker_id, amount_minor from awards
      union all select worker_id, -amount_minor from payouts where state = 'paid'
      union all select worker_id, amount_minor from repayments
    ), positions as (
      select worker_id, sum(delta) as balance from movements group by worker_id
    ), legacy_movements as (
      select o.worker_id, j.worker_delta_minor as delta from scoped o join nestscout_private.finance_order_journal j using (job_id)
      where o.policy_revision = 1
      union all
      select a.worker_id, a.amount_minor from nestscout_private.finance_reward_awards a
      join nestscout_private.finance_policy_versions p on p.version = a.policy_version
      where (p.test_run is not null) = p_sandbox and (v_run is null or p.test_run = v_run)
      union all
      select w.worker_id, -w.amount_minor from payouts w
      join nestscout_private.finance_policy_versions p on p.version = w.policy_version and p.policy_revision = 1
      where w.state = 'paid'
    ), posted as (
      select coalesce(sum(o.gross_minor), 0) as gmv, coalesce(sum(j.commission_minor), 0) as fee,
        coalesce(sum(j.promotion_minor), 0) as promo, coalesce(sum(j.enterprise_cash_minor), 0) as enterprise_cash,
        coalesce(sum(case when o.policy_revision = 2 then j.enterprise_cash_minor - j.worker_delta_minor else j.commission_minor end)
          filter (where j.enterprise_cash_minor > 0), 0)
          + coalesce(sum(-j.worker_delta_minor - coalesce(d.amount_minor, 0))
            filter (where o.policy_revision = 2 and o.method = 'direct' and j.worker_delta_minor < 0), 0)
          + (select coalesce(sum(a.amount_minor), 0) from nestscout_private.finance_debt_recoveries a
            join scoped debt on debt.job_id = a.debt_job) as collected
      from nestscout_private.finance_order_journal j join scoped o using (job_id)
      left join nestscout_private.finance_debt_obligations d on d.job_id = j.job_id
    ), open_debts as (
      select d.due_on, d.amount_minor - coalesce(sum(a.amount_minor), 0) as remaining
      from nestscout_private.finance_debt_obligations d join scoped o on o.job_id = d.job_id
      left join nestscout_private.finance_debt_recoveries a on a.debt_job = d.job_id group by d.job_id
    ), exceptions as (
      select coalesce(i.reference, o.reference) as reference, o.method as kind, o.payable_minor as expected,
        e.observed_amount as observed, coalesce(e.disposition, 'confirmation_mismatch') as reason,
        coalesce(e.received_at, o.created_at) as reported_at
      from scoped o
      left join nestscout_private.finance_collection_intents i using (job_id)
      left join lateral (
        select x.observed_amount, x.disposition, x.received_at from nestscout_private.finance_collection_evidence x
        where x.reference = i.reference order by x.received_at desc, x.event_id limit 1
      ) e on true where o.status = 'review'
      union all
      select i.reference, 'debt_repayment', i.amount_minor, e.observed_amount, e.disposition, e.received_at
      from nestscout_private.finance_debt_repayment_intents i
      join nestscout_private.finance_policy_versions p on p.version = i.policy_version
      cross join lateral (
        select x.observed_amount, x.disposition, x.received_at from nestscout_private.finance_debt_repayment_evidence x
        where x.reference = i.reference order by x.received_at desc, x.event_id limit 1
      ) e
      where p_sandbox and (v_run is null or p.test_run = v_run)
        and not exists (select 1 from nestscout_private.finance_debt_repayment_journal j where j.reference = i.reference)
    )
    select jsonb_build_object(
      'sandbox', p_sandbox, 'gmv', p.gmv::text, 'commission_accrued', p.fee::text,
      'promotion_cost', p.promo::text, 'enterprise_receipts', (p.enterprise_cash + (select coalesce(sum(amount_minor), 0) from repayments))::text, 'commission_collected', p.collected::text,
      'commission_receivable', ((select coalesce(sum(remaining), 0) from open_debts)
        + (select coalesce(sum(greatest(0, -balance)), 0)
          from (select sum(delta) as balance from legacy_movements group by worker_id) legacy))::text,
      'overdue_debt', (select coalesce(sum(remaining) filter
        (where due_on < (statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date), 0)::text from open_debts),
      'referred_orders', (select count(*) from scoped o join nestscout_private.finance_referral_reservations r on r.job_id = o.job_id
        join nestscout_private.finance_order_journal j on j.job_id = o.job_id),
      'worker_payable', (select coalesce(sum(greatest(0, balance)), 0)::text from positions),
      'payout_pending', (select coalesce(sum(amount_minor), 0)::text from payouts where state in ('requested', 'processing', 'uncertain')),
      'payout_paid', (select coalesce(sum(amount_minor), 0)::text from payouts where state = 'paid'),
      'reward_cost', (select coalesce(sum(amount_minor), 0)::text from awards),
      'payment_exceptions', (select count(*) from exceptions),
      'review_items', (select coalesce(jsonb_agg(jsonb_build_object('reference', e.reference, 'kind', e.kind,
        'expected', e.expected::text, 'observed', e.observed::text, 'reason', e.reason, 'reported_at', e.reported_at)
        order by e.reported_at desc, e.reference), '[]'::jsonb)
        from (select * from exceptions order by reported_at desc, reference limit 25) e)
    ) from posted p
  );
end;
$$;
