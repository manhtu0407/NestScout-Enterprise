create table nestscout_private.finance_refund_reviews (
  job_id uuid primary key references nestscout_private.finance_order_journal (job_id),
  reference uuid unique not null default gen_random_uuid(),
  requested_by uuid not null references auth.users (id),
  requested_at timestamptz not null default clock_timestamp(),
  reason text not null check (length(btrim(reason)) between 4 and 500)
);

create table nestscout_private.finance_refund_evidence (
  job_id uuid primary key references nestscout_private.finance_refund_reviews (job_id),
  event_reference text unique not null,
  actor_id uuid not null references auth.users (id),
  refund_minor bigint not null check (refund_minor > 0),
  outcome text not null check (outcome in ('posted', 'manual_review')),
  reason text not null check (reason in ('available', 'worker_funds_used', 'benefit_used', 'debt_recovered')),
  verified_at timestamptz not null default clock_timestamp(),
  unique (job_id, outcome, refund_minor)
);

create table nestscout_private.finance_refund_adjustments (
  job_id uuid primary key,
  actor_id uuid not null references auth.users (id),
  commission_minor bigint not null check (commission_minor >= 0),
  promotion_minor bigint not null check (promotion_minor >= 0),
  enterprise_cash_minor bigint not null check (enterprise_cash_minor > 0),
  worker_delta_minor bigint not null check (worker_delta_minor >= 0),
  recorded_at timestamptz not null default clock_timestamp(),
  evidence_outcome text generated always as ('posted'::text) stored,
  foreign key (job_id, evidence_outcome, enterprise_cash_minor)
    references nestscout_private.finance_refund_evidence (job_id, outcome, refund_minor),
  check (enterprise_cash_minor - worker_delta_minor = commission_minor - promotion_minor)
);

alter table nestscout_private.finance_refund_reviews enable row level security;
alter table nestscout_private.finance_refund_evidence enable row level security;
alter table nestscout_private.finance_refund_adjustments enable row level security;
revoke all on table nestscout_private.finance_refund_reviews, nestscout_private.finance_refund_evidence,
  nestscout_private.finance_refund_adjustments from public, anon, authenticated, service_role;

create function nestscout_private.finance_refund_review_json(p_job uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('job', r.job_id, 'reference', r.reference, 'reason', r.reason,
    'expected', j.enterprise_cash_minor::text, 'state', coalesce(e.outcome, 'awaiting_evidence'),
    'decision', e.reason, 'requested_at', r.requested_at)
  from nestscout_private.finance_refund_reviews r
  join nestscout_private.finance_order_journal j using (job_id)
  left join nestscout_private.finance_refund_evidence e using (job_id)
  where r.job_id = p_job;
$$;

create function nestscout_private.admin_finance_refund_reviews()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
begin
  if v_run is null then raise exception using errcode = '42501', message = 'synthetic finance administration required'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('job', o.job_id, 'order_reference', o.reference,
    'expected', o.payable_minor::text, 'review', nestscout_private.finance_refund_review_json(o.job_id))
    order by o.created_at desc, o.job_id) from (
      select orders.* from nestscout_private.finance_orders orders
      join nestscout_private.finance_policy_versions p on p.version = orders.policy_version
      where p.test_run = v_run and p.policy_revision = 2 and orders.method = 'enterprise_qr' and orders.status = 'settled'
      order by orders.created_at desc, orders.job_id limit 25
    ) o), '[]'::jsonb);
end;
$$;

create function public.admin_finance_refund_reviews()
returns jsonb language sql stable set search_path = ''
as $$ select nestscout_private.admin_finance_refund_reviews(); $$;

create function nestscout_private.admin_finance_refund_review(p_job uuid, p_note text, p_evidence text, p_amount bigint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
  v_order nestscout_private.finance_orders%rowtype;
  v_review nestscout_private.finance_refund_reviews%rowtype;
  v_evidence nestscout_private.finance_refund_evidence%rowtype;
  v_journal nestscout_private.finance_order_journal%rowtype;
  v_position record;
  v_reason text;
begin
  if v_run is null or not exists (select 1 from nestscout_private.finance_policy_versions p
    where p.test_run = v_run and p.policy_revision = 2 and p.test_expires_at > statement_timestamp()) then
    raise exception using errcode = '42501', message = 'synthetic finance administration required';
  end if;
  select o.* into v_order from nestscout_private.finance_orders o
    join nestscout_private.finance_policy_versions p on p.version = o.policy_version
    where o.job_id = p_job and p.test_run = v_run and p.policy_revision = 2
      and o.method = 'enterprise_qr' and o.status = 'settled' for update of o;
  if not found then raise exception using errcode = '42501', message = 'synthetic refund unavailable'; end if;
  select * into strict v_journal from nestscout_private.finance_order_journal where job_id = p_job;
  select * into v_review from nestscout_private.finance_refund_reviews where job_id = p_job;
  if p_evidence is null then
    if v_review.job_id is null then
      if p_note is null or length(btrim(p_note)) not between 4 and 500 then
        raise exception using errcode = '22023', message = 'refund review reason required';
      end if;
      insert into nestscout_private.finance_refund_reviews (job_id, requested_by, reason) values (p_job, v_actor, btrim(p_note));
    end if;
    return nestscout_private.finance_refund_review_json(p_job);
  end if;
  if v_review.job_id is null or v_actor = v_review.requested_by then
    raise exception using errcode = '42501', message = 'independent refund reconciliation required';
  end if;
  if p_evidence is distinct from 'SYNTHETIC-REFUND-' || upper(v_review.reference::text)
    or p_amount is distinct from v_journal.enterprise_cash_minor then
    raise exception using errcode = '22023', message = 'refund evidence does not match';
  end if;
  select * into v_evidence from nestscout_private.finance_refund_evidence where job_id = p_job;
  if found then return nestscout_private.finance_refund_review_json(p_job); end if;

  perform pg_advisory_xact_lock(9731105);
  perform 1 from nestscout_private.finance_worker_accounts where worker_id = v_order.worker_id for update;
  select * into v_position from nestscout_private.finance_worker_position(v_order.worker_id);
  v_reason := case
    when v_position.balance::numeric - v_position.reserved - v_position.held < v_journal.worker_delta_minor or exists (
      select 1 from nestscout_private.finance_withdrawal_requests w
      join nestscout_private.finance_withdrawal_events e on e.request_id = w.id and e.state = 'paid'
      where w.worker_id = v_order.worker_id and e.occurred_at >= v_journal.posted_at
    ) or exists (
      select 1 from nestscout_private.finance_order_journal later
      join nestscout_private.finance_orders o using (job_id)
      where o.worker_id = v_order.worker_id and later.posted_at > v_journal.posted_at and later.worker_delta_minor < 0
    ) then 'worker_funds_used'
    when exists (select 1 from nestscout_private.finance_inviter_entitlements e where e.source_job = p_job and e.reserved_job is not null)
      or exists (select 1 from nestscout_private.finance_inviter_entitlements e where e.reserved_job = p_job)
      or exists (select 1 from nestscout_private.finance_monthly_awards a where a.worker_id = v_order.worker_id
        and a.cycle = nestscout_private.finance_business_month(v_journal.posted_at) and a.awarded_at >= v_journal.posted_at)
      then 'benefit_used'
    when exists (select 1 from nestscout_private.finance_debt_allocations a where a.credit_job = p_job) then 'debt_recovered'
    else 'available' end;
  insert into nestscout_private.finance_refund_evidence (job_id, event_reference, actor_id, refund_minor, outcome, reason)
    values (p_job, p_evidence, v_actor, p_amount, case when v_reason = 'available' then 'posted' else 'manual_review' end, v_reason);
  if v_reason = 'available' then
    insert into nestscout_private.finance_refund_adjustments
      (job_id, actor_id, commission_minor, promotion_minor, enterprise_cash_minor, worker_delta_minor)
    values (p_job, v_actor, v_journal.commission_minor, v_journal.promotion_minor, v_journal.enterprise_cash_minor, v_journal.worker_delta_minor);
  end if;
  return nestscout_private.finance_refund_review_json(p_job);
end;
$$;

create function public.admin_finance_refund_review(p_job uuid, p_note text default null, p_evidence text default null, p_amount bigint default null)
returns jsonb language sql set search_path = ''
as $$ select nestscout_private.admin_finance_refund_review(p_job, p_note, p_evidence, p_amount); $$;

revoke all on function nestscout_private.finance_refund_review_json(uuid),
  nestscout_private.admin_finance_refund_reviews(), public.admin_finance_refund_reviews(),
  nestscout_private.admin_finance_refund_review(uuid, text, text, bigint), public.admin_finance_refund_review(uuid, text, text, bigint)
  from public, anon, authenticated, service_role;
grant execute on function nestscout_private.admin_finance_refund_reviews(), public.admin_finance_refund_reviews(),
  nestscout_private.admin_finance_refund_review(uuid, text, text, bigint), public.admin_finance_refund_review(uuid, text, text, bigint)
  to authenticated;

create or replace function nestscout_private.finance_v2_promotion(p_job uuid, p_customer uuid, p_version bigint)
returns jsonb
language sql stable set search_path = ''
as $$
  select case
    when not p.referral_enabled then jsonb_build_object('promotion', 0)
    when f.inviter is not null then jsonb_build_object('promotion', 1, 'inviter', f.inviter)
    when e.source_job is not null then jsonb_build_object('promotion', 2, 'entitlement', e.source_job)
    else jsonb_build_object('promotion', 0)
  end
  from nestscout_private.finance_policy_versions p
  cross join lateral (select nestscout_private.finance_first_order_inviter(p_job, p_customer) as inviter) f
  left join lateral (
    select e.source_job
    from nestscout_private.finance_inviter_entitlements e
    join nestscout_private.finance_orders o on o.job_id = e.source_job
    join nestscout_private.finance_policy_versions v on v.version = o.policy_version
    where e.owner_id = p_customer and e.reserved_job is null and v.test_run is not distinct from p.test_run
      and not exists (select 1 from nestscout_private.finance_refund_reviews rr where rr.job_id = e.source_job)
      and not exists (
        select 1 from public.service_cases c where c.job_id = o.job_id and not exists (
          select 1 from nestscout_private.service_case_resolutions r where r.case_id = c.id and r.outcome = 'accepted'
        )
      )
    order by e.earned_at, e.source_job limit 1
  ) e on true
  where p.version = p_version;
$$;

create or replace function nestscout_private.finance_v2_accrue(p_order nestscout_private.finance_orders,
  p_policy nestscout_private.finance_policy_versions, p_posted_at timestamptz)
returns void
language plpgsql set search_path = ''
as $$
declare
  v_cycle date := nestscout_private.finance_business_month(p_posted_at);
  v_orders bigint;
  v_inviter uuid;
begin
  insert into nestscout_private.finance_reward_points (policy_version, worker_id, job_id, kind, points, posted_at)
    values (p_policy.version, p_order.worker_id, p_order.job_id, 'order', 1, p_posted_at);
  select r.inviter_id into v_inviter from nestscout_private.finance_referral_reservations r where r.job_id = p_order.job_id;
  if found then
    if exists (select 1 from public.worker_access_grants g where g.user_id = v_inviter and g.status = 'active' and g.revoked_at is null) then
      if p_policy.v2_worker_referral_points is not null then
        insert into nestscout_private.finance_reward_points (policy_version, worker_id, job_id, kind, points, posted_at)
          values (p_policy.version, v_inviter, p_order.job_id, 'referral', p_policy.v2_worker_referral_points, p_posted_at);
      end if;
    else
      insert into nestscout_private.finance_inviter_entitlements (source_job, owner_id, earned_at)
        values (p_order.job_id, v_inviter, p_posted_at);
    end if;
  end if;
  select count(*) into v_orders
  from nestscout_private.finance_reward_points r
  join nestscout_private.finance_policy_versions p on p.version = r.policy_version
  where r.worker_id = p_order.worker_id and r.kind = 'order' and p.policy_revision = 2
    and nestscout_private.finance_business_month(r.posted_at) = v_cycle
    and not exists (select 1 from nestscout_private.finance_refund_evidence e where e.job_id = r.job_id)
    and not exists (
      select 1 from public.service_cases c where c.job_id = r.job_id and not exists (
        select 1 from nestscout_private.service_case_resolutions s where s.case_id = c.id and s.outcome = 'accepted'
      )
    );
  insert into nestscout_private.finance_monthly_awards (worker_id, cycle, milestone, amount_minor, policy_version, source_job)
    select p_order.worker_id, v_cycle, t.milestone, t.amount, p_policy.version, p_order.job_id
    from (values (5, 100000), (25, 200000), (50, 200000), (100, 500000)) t(milestone, amount)
    where t.milestone <= v_orders on conflict (worker_id, cycle, milestone) do nothing;
end;
$$;

create or replace function nestscout_private.finance_v2_worker_progress(p_worker uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  with cycle as (select nestscout_private.finance_business_month(statement_timestamp()) as starts)
  select jsonb_build_object(
    'cycle', c.starts,
    'points', (select coalesce(sum(r.points) filter (where r.kind = 'referral'), 0)::text
      from nestscout_private.finance_reward_points r join nestscout_private.finance_policy_versions p on p.version = r.policy_version
      where r.worker_id = p_worker and p.policy_revision = 2 and nestscout_private.finance_business_month(r.posted_at) = c.starts
        and not exists (select 1 from nestscout_private.finance_refund_evidence e where e.job_id = r.job_id)),
    'orders', (select count(*)::text
      from nestscout_private.finance_reward_points r join nestscout_private.finance_policy_versions p on p.version = r.policy_version
      where r.worker_id = p_worker and r.kind = 'order' and p.policy_revision = 2
        and nestscout_private.finance_business_month(r.posted_at) = c.starts
        and not exists (select 1 from nestscout_private.finance_refund_evidence e where e.job_id = r.job_id)),
    'released', (select coalesce(sum(amount_minor), 0)::text from nestscout_private.finance_monthly_awards a
      where a.worker_id = p_worker and a.cycle = c.starts),
    'claim_available', false
  ) from cycle c;
$$;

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
    from nestscout_private.finance_debt_repayment_journal j where j.worker_id = p_worker)
    - (select coalesce(sum(a.worker_delta_minor), 0) from nestscout_private.finance_refund_adjustments a
      join nestscout_private.finance_orders o using (job_id) where o.worker_id = p_worker))::bigint,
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
    'earned', (select coalesce(sum(o.worker_earnings_minor - coalesce(a.worker_delta_minor, 0)), 0)::text from nestscout_private.finance_orders o
      join nestscout_private.finance_order_journal j on j.job_id = o.job_id
      left join nestscout_private.finance_refund_adjustments a on a.job_id = o.job_id where o.worker_id = v_actor),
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
        union all
        select r.reference, a.recorded_at, jsonb_build_object('job', r.reference, 'at', a.recorded_at,
          'commission', a.commission_minor::text, 'promotion', '0', 'delta', (-a.worker_delta_minor)::text, 'kind', 'refund')
        from nestscout_private.finance_refund_adjustments a
        join nestscout_private.finance_refund_reviews r using (job_id)
        join nestscout_private.finance_orders o using (job_id) where o.worker_id = v_actor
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
      'refunds_manual_review', (select count(*) from refund_evidence where outcome = 'manual_review'),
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
