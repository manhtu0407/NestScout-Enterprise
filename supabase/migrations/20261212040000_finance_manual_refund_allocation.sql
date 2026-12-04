create table nestscout_private.finance_refund_allocations (
  job_id uuid primary key references nestscout_private.finance_refund_evidence (job_id),
  proposed_by uuid not null references auth.users (id),
  proposed_at timestamptz not null default clock_timestamp(),
  approval_reference text not null check (length(approval_reference) between 4 and 120),
  rationale text not null check (length(rationale) between 4 and 500),
  commission_minor bigint not null check (commission_minor between 0 and 9007199254740991),
  promotion_minor bigint not null check (promotion_minor between 0 and 9007199254740991),
  worker_delta_minor bigint not null check (worker_delta_minor between -9007199254740991 and 9007199254740991),
  reconciled_by uuid references auth.users (id),
  reconciled_at timestamptz,
  check ((reconciled_by is null) = (reconciled_at is null)),
  check (reconciled_by <> proposed_by)
);

alter table nestscout_private.finance_refund_allocations enable row level security;
revoke all on table nestscout_private.finance_refund_allocations from public, anon, authenticated, service_role;

alter table nestscout_private.finance_refund_evidence
  add constraint finance_refund_evidence_amount_unique unique (job_id, refund_minor);

alter table nestscout_private.finance_refund_adjustments
  add column direct_cash_minor bigint not null default 0 check (direct_cash_minor >= 0);

alter table nestscout_private.finance_refund_adjustments
  drop constraint finance_refund_adjustments_enterprise_cash_minor_check,
  drop constraint finance_refund_adjustments_worker_delta_minor_check,
  drop column evidence_outcome,
  add constraint finance_refund_adjustments_enterprise_nonnegative check (enterprise_cash_minor >= 0),
  add column customer_refund_minor bigint generated always as (enterprise_cash_minor + direct_cash_minor) stored,
  add constraint finance_refund_adjustments_evidence_amount foreign key (job_id, customer_refund_minor)
    references nestscout_private.finance_refund_evidence (job_id, refund_minor),
  add constraint finance_refund_adjustments_source check (enterprise_cash_minor = 0 or direct_cash_minor = 0);

create or replace function nestscout_private.finance_refund_review_json(p_job uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('job', r.job_id, 'reference', r.reference, 'reason', r.reason,
    'expected', coalesce(r.requested_minor, o.payable_minor)::text,
    'state', case when a.reconciled_at is not null then 'posted'
      when a.job_id is not null then 'awaiting_allocation_reconciliation'
      else coalesce(e.outcome, 'awaiting_evidence') end,
    'decision', e.reason, 'requested_at', r.requested_at,
    'evidence', case when e.job_id is not null then jsonb_build_object(
      'reference', e.event_reference, 'amount', e.refund_minor::text, 'verified_at', e.verified_at) end,
    'allocation', case when a.job_id is not null then jsonb_build_object(
      'reference', a.approval_reference, 'rationale', a.rationale, 'commission', a.commission_minor::text,
      'promotion', a.promotion_minor::text, 'worker', a.worker_delta_minor::text, 'proposed_at', a.proposed_at,
      'reconciled_at', a.reconciled_at) end)
  from nestscout_private.finance_refund_reviews r
  join nestscout_private.finance_orders o using (job_id)
  left join nestscout_private.finance_refund_evidence e using (job_id)
  left join nestscout_private.finance_refund_allocations a using (job_id)
  where r.job_id = p_job;
$$;

create or replace function nestscout_private.admin_finance_refund_reviews()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
begin
  if v_run is null then raise exception using errcode = '42501', message = 'synthetic finance administration required'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('job', o.job_id, 'order_reference', o.reference,
    'expected', o.payable_minor::text, 'method', o.method, 'quote', o.quote_id, 'quote_version', o.quote_version,
    'gross', o.gross_minor::text, 'commission', j.commission_minor::text, 'promotion', j.promotion_minor::text,
    'worker', j.worker_delta_minor::text, 'settled_at', j.posted_at,
    'review', nestscout_private.finance_refund_review_json(o.job_id))
    order by o.open_review desc, o.created_at desc, o.job_id) from (
      select ranked.* from (
        select orders.*, r.job_id is not null and (e.outcome is null or e.outcome = 'manual_review')
          and a.job_id is null as open_review,
          row_number() over (partition by orders.method order by
            (r.job_id is not null and (e.outcome is null or e.outcome = 'manual_review') and a.job_id is null) desc,
            orders.created_at desc, orders.job_id) as rank
        from nestscout_private.finance_orders orders
        join nestscout_private.finance_policy_versions p on p.version = orders.policy_version
        left join nestscout_private.finance_refund_reviews r using (job_id)
        left join nestscout_private.finance_refund_evidence e using (job_id)
        left join nestscout_private.finance_refund_adjustments a using (job_id)
        where p.test_run = v_run and p.policy_revision = 2 and orders.status = 'settled'
      ) ranked where ranked.rank <= 25
    ) o join nestscout_private.finance_order_journal j using (job_id)), '[]'::jsonb);
end;
$$;

create function nestscout_private.admin_finance_refund_allocate(p_job uuid, p_approval text,
  p_rationale text, p_commission bigint, p_promotion bigint, p_worker bigint, p_reconcile boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
  v_order nestscout_private.finance_orders%rowtype;
  v_journal nestscout_private.finance_order_journal%rowtype;
  v_evidence nestscout_private.finance_refund_evidence%rowtype;
  v_allocation nestscout_private.finance_refund_allocations%rowtype;
  v_position record;
  v_enterprise bigint;
begin
  select o.* into v_order from nestscout_private.finance_orders o
    join nestscout_private.finance_policy_versions p on p.version = o.policy_version
    where o.job_id = p_job and o.status = 'settled' and p.test_run = v_run and p.policy_revision = 2
      and p.test_expires_at > statement_timestamp() for update of o;
  if not found then raise exception using errcode = '42501', message = 'synthetic refund unavailable'; end if;
  select * into strict v_journal from nestscout_private.finance_order_journal where job_id = p_job;
  select * into v_evidence from nestscout_private.finance_refund_evidence where job_id = p_job;
  if v_evidence.job_id is null or v_evidence.outcome <> 'manual_review' or v_evidence.refund_minor > v_order.payable_minor then
    raise exception using errcode = '22023', message = 'verified manual refund required';
  end if;
  v_enterprise := case when v_order.method = 'enterprise_qr' then v_evidence.refund_minor else 0 end;
  if p_reconcile is null or btrim(p_approval) is null or btrim(p_rationale) is null
    or length(btrim(p_approval)) not between 4 and 120 or length(btrim(p_rationale)) not between 4 and 500
    or p_commission is null or p_promotion is null or p_worker is null
    or p_commission not between 0 and v_journal.commission_minor or p_promotion not between 0 and v_journal.promotion_minor
    or p_worker not between least(0, v_journal.worker_delta_minor) and greatest(0, v_journal.worker_delta_minor)
    or v_enterprise - p_worker::numeric <> p_commission::numeric - p_promotion then
    raise exception using errcode = '22023', message = 'authorized allocation does not balance against the original journal';
  end if;
  select * into v_allocation from nestscout_private.finance_refund_allocations where job_id = p_job;
  if not found then
    if p_reconcile then
      raise exception using errcode = '22023', message = 'authorized allocation required before reconciliation';
    end if;
    insert into nestscout_private.finance_refund_allocations
      (job_id, proposed_by, approval_reference, rationale, commission_minor, promotion_minor, worker_delta_minor)
      values (p_job, v_actor, btrim(p_approval), btrim(p_rationale), p_commission, p_promotion, p_worker);
    return nestscout_private.finance_refund_review_json(p_job);
  end if;
  if (v_allocation.approval_reference, v_allocation.rationale, v_allocation.commission_minor,
      v_allocation.promotion_minor, v_allocation.worker_delta_minor)
    is distinct from (btrim(p_approval), btrim(p_rationale), p_commission, p_promotion, p_worker) then
    raise exception using errcode = '22023', message = 'refund allocation already recorded';
  end if;
  if not p_reconcile then return nestscout_private.finance_refund_review_json(p_job); end if;
  if v_actor = v_allocation.proposed_by then
    raise exception using errcode = '42501', message = 'independent allocation reconciliation required';
  end if;
  if v_allocation.reconciled_at is not null then return nestscout_private.finance_refund_review_json(p_job); end if;

  perform pg_advisory_xact_lock(9731105);
  perform 1 from nestscout_private.finance_worker_accounts where worker_id = v_order.worker_id for update;
  select * into v_position from nestscout_private.finance_worker_position(v_order.worker_id);
  if (p_worker > 0 and v_position.balance::numeric - v_position.held - v_position.reserved < p_worker)
    or (p_worker <> 0 and (exists (select 1 from nestscout_private.finance_debt_obligations where job_id = p_job)
      or exists (select 1 from nestscout_private.finance_debt_allocations where credit_job = p_job))) then
    raise exception using errcode = '22023', message = 'allocation affects unavailable funds or previously allocated debt';
  end if;
  insert into nestscout_private.finance_refund_adjustments
    (job_id, actor_id, commission_minor, promotion_minor, enterprise_cash_minor, direct_cash_minor, worker_delta_minor)
    values (p_job, v_actor, p_commission, p_promotion, v_enterprise, v_evidence.refund_minor - v_enterprise, p_worker);
  update nestscout_private.finance_refund_allocations set reconciled_by = v_actor, reconciled_at = clock_timestamp()
    where job_id = p_job;
  return nestscout_private.finance_refund_review_json(p_job);
end;
$$;

create function public.admin_finance_refund_allocate(p_job uuid, p_approval text,
  p_rationale text, p_commission bigint, p_promotion bigint, p_worker bigint, p_reconcile boolean)
returns jsonb
language sql set search_path = ''
as $$
  select nestscout_private.admin_finance_refund_allocate(p_job, p_approval, p_rationale,
    p_commission, p_promotion, p_worker, p_reconcile);
$$;

revoke all on function nestscout_private.admin_finance_refund_allocate(uuid, text, text, bigint, bigint, bigint, boolean),
  public.admin_finance_refund_allocate(uuid, text, text, bigint, bigint, bigint, boolean)
  from public, anon, authenticated, service_role;
grant execute on function nestscout_private.admin_finance_refund_allocate(uuid, text, text, bigint, bigint, bigint, boolean),
  public.admin_finance_refund_allocate(uuid, text, text, bigint, bigint, bigint, boolean) to authenticated;

create or replace function nestscout_private.finance_order_json(p_job uuid, p_actor uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'state', o.status, 'reference', o.reference, 'method', o.method, 'gross', o.gross_minor::text,
    'discount', o.discount_minor::text, 'payable', o.payable_minor::text, 'currency', o.currency,
    'promotion_bps', case when p.policy_revision <> 2 or o.customer_id <> p_actor then null when r.job_id is not null then 1499
      when e.source_job is not null then 1000 else null end,
    'worker_earnings', case when o.worker_id = p_actor then o.worker_earnings_minor::text end,
    'cash_review', p.policy_revision=2 and o.method='direct' and o.status='review',
    'confirmed', case when p.policy_revision=2 and o.method = 'direct' and o.status = 'review' then exists (
      select 1 from nestscout_private.finance_direct_review_confirmations c where c.job_id = o.job_id and c.actor_id = p_actor
    ) else exists (
      select 1 from nestscout_private.finance_direct_confirmations c where c.job_id = o.job_id and c.actor_id = p_actor
    ) end,
    'sandbox', p.test_run is not null,
    'qr_payload', case when o.customer_id = p_actor and o.status = 'awaiting_payment' and i.expires_at > statement_timestamp()
      then 'NS-SYNTHETIC:' || i.reference::text || ':VND:' || i.payable_minor::text end,
    'settled_at', j.posted_at,
    'refund', case when p.test_run is not null and f.job_id is not null then jsonb_build_object(
      'state', case when exists (select 1 from nestscout_private.finance_refund_adjustments a where a.job_id = f.job_id) then 'posted' else f.outcome end, 'amount', f.refund_minor::text) end
  ) from nestscout_private.finance_orders o
  join nestscout_private.finance_policy_versions p on p.version = o.policy_version
  left join nestscout_private.finance_collection_intents i on i.job_id = o.job_id
  left join nestscout_private.finance_referral_reservations r on r.job_id = o.job_id
  left join nestscout_private.finance_inviter_entitlements e on e.reserved_job = o.job_id
  left join nestscout_private.finance_order_journal j on j.job_id = o.job_id
  left join nestscout_private.finance_refund_evidence f on f.job_id = o.job_id
  where o.job_id = p_job and p_actor in (o.customer_id, o.worker_id);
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
    ), refund_evidence as (
      select e.* from nestscout_private.finance_refund_evidence e join scoped o using (job_id)
    ), adjustments as (
      select a.*, o.worker_id from nestscout_private.finance_refund_adjustments a join scoped o using (job_id)
    ), movements as (
      select o.worker_id, j.worker_delta_minor as delta from scoped o join nestscout_private.finance_order_journal j using (job_id)
      union all select worker_id, amount_minor from awards
      union all select worker_id, -amount_minor from payouts where state = 'paid'
      union all select worker_id, amount_minor from repayments
      union all select worker_id, -worker_delta_minor from adjustments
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
      'sandbox', p_sandbox, 'gmv', p.gmv::text, 'commission_accrued',
        (p.fee - (select coalesce(sum(commission_minor), 0) from adjustments))::text,
      'promotion_cost', (p.promo - (select coalesce(sum(promotion_minor), 0) from adjustments))::text,
      'enterprise_receipts', (p.enterprise_cash + (select coalesce(sum(amount_minor), 0) from repayments))::text,
      'commission_collected', (p.collected - (select coalesce(sum(commission_minor - promotion_minor), 0) from adjustments))::text,
      'refunds_verified', (select coalesce(sum(refund_minor), 0)::text from refund_evidence),
      'refunds_manual_review', (select count(*) from refund_evidence e where e.outcome = 'manual_review'
        and not exists (select 1 from adjustments a where a.job_id = e.job_id)),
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
