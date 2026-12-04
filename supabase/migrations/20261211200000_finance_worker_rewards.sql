alter table nestscout_private.finance_policy_versions
  add column reward_cycle_start timestamptz,
  add column reward_cycle_end timestamptz,
  add column reward_order_points integer check (reward_order_points > 0),
  add column reward_referral_points integer check (reward_referral_points > 0),
  add column reward_minimum_order_minor bigint check (reward_minimum_order_minor > 0),
  add column reward_worker_cap_minor bigint check (reward_worker_cap_minor > 0),
  add column reward_budget_minor bigint check (reward_budget_minor > 0),
  add column reward_commission_share_bps integer check (reward_commission_share_bps between 1 and 10000),
  add constraint finance_reward_policy_complete check (
    num_nonnulls(reward_cycle_start, reward_cycle_end, reward_order_points, reward_referral_points,
      reward_minimum_order_minor, reward_worker_cap_minor, reward_budget_minor, reward_commission_share_bps) in (0, 8)
    and (reward_cycle_start is null or reward_cycle_start < reward_cycle_end)
  );

create table nestscout_private.finance_reward_tiers (
  policy_version bigint not null references nestscout_private.finance_policy_versions (version),
  points bigint not null check (points > 0),
  total_minor bigint not null check (total_minor between 1 and 9007199254740991),
  primary key (policy_version, points)
);

create table nestscout_private.finance_reward_points (
  policy_version bigint not null references nestscout_private.finance_policy_versions (version),
  worker_id uuid not null references auth.users (id),
  job_id uuid not null references nestscout_private.finance_order_journal (job_id),
  kind text not null check (kind in ('order', 'referral')),
  points integer not null check (points > 0),
  posted_at timestamptz not null default clock_timestamp(),
  primary key (job_id, kind)
);
create index finance_reward_points_worker on nestscout_private.finance_reward_points (worker_id, policy_version);

create table nestscout_private.finance_reward_awards (
  policy_version bigint not null,
  worker_id uuid not null references nestscout_private.finance_worker_accounts (worker_id),
  tier bigint not null,
  amount_minor bigint not null check (amount_minor > 0),
  awarded_at timestamptz not null default clock_timestamp(),
  primary key (policy_version, worker_id, tier),
  foreign key (policy_version, tier) references nestscout_private.finance_reward_tiers (policy_version, points)
);

alter table nestscout_private.finance_reward_tiers enable row level security;
alter table nestscout_private.finance_reward_points enable row level security;
alter table nestscout_private.finance_reward_awards enable row level security;
revoke all on table nestscout_private.finance_reward_tiers, nestscout_private.finance_reward_points,
  nestscout_private.finance_reward_awards from public, anon, authenticated, service_role;

create function nestscout_private.finance_accrue_points()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_order nestscout_private.finance_orders%rowtype;
  v_policy nestscout_private.finance_policy_versions%rowtype;
  v_inviter uuid;
begin
  select * into strict v_order from nestscout_private.finance_orders o where o.job_id = new.job_id;
  select * into strict v_policy from nestscout_private.finance_policy_versions p where p.version = v_order.policy_version;
  if v_policy.reward_cycle_start is null or v_order.gross_minor < v_policy.reward_minimum_order_minor
    or new.posted_at < v_policy.reward_cycle_start or new.posted_at >= v_policy.reward_cycle_end then return new; end if;
  insert into nestscout_private.finance_reward_points (policy_version, worker_id, job_id, kind, points)
    values (v_policy.version, v_order.worker_id, new.job_id, 'order', v_policy.reward_order_points);
  select r.inviter_id into v_inviter
    from nestscout_private.finance_referral_reservations r
    join public.worker_access_grants g on g.user_id = r.inviter_id and g.status = 'active' and g.revoked_at is null
    where r.job_id = new.job_id;
  if found then
    insert into nestscout_private.finance_reward_points (policy_version, worker_id, job_id, kind, points)
      values (v_policy.version, v_inviter, new.job_id, 'referral', v_policy.reward_referral_points);
  end if;
  return new;
end;
$$;

create trigger finance_order_earn_points after insert on nestscout_private.finance_order_journal
  for each row execute function nestscout_private.finance_accrue_points();

create function nestscout_private.finance_reward_basis(p_worker uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'policy', p.version::text, 'tier', t.points::text, 'target', t.total_minor::text,
    'earned_points', earned.points::text, 'released', worker_awards.amount::text,
    'worker_cap', p.reward_worker_cap_minor::text,
    'remaining', greatest(0, least(p.reward_budget_minor - scoped_awards.amount,
      floor(funds.commission * p.reward_commission_share_bps / 10000) - funds.promotion - scoped_awards.amount))::text
  )
  from nestscout_private.finance_policy_for_actor(p_worker, null) p
  join public.worker_access_grants g on g.user_id = p_worker and g.status = 'active' and g.revoked_at is null
  cross join lateral (
    select coalesce(sum(x.points), 0) as points from nestscout_private.finance_reward_points x
    where x.worker_id = p_worker and x.policy_version = p.version and not exists (
      select 1 from public.service_cases s where s.job_id = x.job_id and not exists (
        select 1 from nestscout_private.service_case_resolutions r where r.case_id = s.id and r.outcome = 'accepted'
      )
    )
  ) earned
  left join lateral (
    select x.points, x.total_minor from nestscout_private.finance_reward_tiers x
      where x.policy_version = p.version and x.points <= earned.points order by x.points desc limit 1
  ) t on true
  cross join lateral (
    select coalesce(sum(a.amount_minor), 0) as amount from nestscout_private.finance_reward_awards a
    join nestscout_private.finance_policy_versions v on v.version = a.policy_version
    where a.worker_id = p_worker and a.awarded_at >= p.reward_cycle_start and v.test_run is not distinct from p.test_run
  ) worker_awards
  cross join lateral (
    select coalesce(sum(a.amount_minor), 0) as amount from nestscout_private.finance_reward_awards a
    join nestscout_private.finance_policy_versions v on v.version = a.policy_version
    where v.test_run is not distinct from p.test_run
  ) scoped_awards
  cross join lateral (
    select coalesce(sum(j.commission_minor) filter (where j.enterprise_cash_minor > 0), 0) as commission,
      coalesce(sum(o.discount_minor), 0) as promotion
    from nestscout_private.finance_orders o
    join nestscout_private.finance_policy_versions v on v.version = o.policy_version
    left join nestscout_private.finance_order_journal j on j.job_id = o.job_id
    where v.test_run is not distinct from p.test_run
  ) funds
  where p.reward_cycle_start <= statement_timestamp() and p.reward_cycle_end > statement_timestamp();
$$;

create function public.finance_reward_basis(p_worker uuid)
returns jsonb
language sql stable set search_path = ''
as $$ select nestscout_private.finance_reward_basis(p_worker); $$;

create function nestscout_private.finance_worker_rewards()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_basis jsonb;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.current_worker_eligible() then
    raise exception using errcode = '42501', message = 'worker access required';
  end if;
  v_basis := nestscout_private.finance_reward_basis(v_actor);
  return jsonb_build_object('points', v_basis -> 'earned_points', 'released', v_basis -> 'released',
    'claim_available', coalesce((v_basis ->> 'target')::numeric - (v_basis ->> 'released')::numeric
      between 1 and least((v_basis ->> 'remaining')::numeric, (v_basis ->> 'worker_cap')::numeric - (v_basis ->> 'released')::numeric), false));
end;
$$;

create function public.finance_worker_rewards()
returns jsonb
language sql stable set search_path = ''
as $$ select nestscout_private.finance_worker_rewards(); $$;

create function nestscout_private.finance_credit_reward(p_actor uuid, p_basis jsonb, p_amount bigint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_policy bigint := (p_basis ->> 'policy')::bigint;
  v_tier bigint := (p_basis ->> 'tier')::bigint;
  v_award bigint;
begin
  perform pg_advisory_xact_lock(9731105);
  insert into nestscout_private.finance_worker_accounts (worker_id) values (p_actor) on conflict do nothing;
  perform 1 from nestscout_private.finance_worker_accounts a where a.worker_id = p_actor for update;
  select a.amount_minor into v_award from nestscout_private.finance_reward_awards a
    where a.worker_id = p_actor and a.policy_version = v_policy and a.tier = v_tier;
  if found then
    if v_award is distinct from p_amount then raise exception using errcode = '22023', message = 'reward terms changed'; end if;
    return jsonb_build_object('credited', v_award::text);
  end if;
  if p_basis is null or p_basis is distinct from nestscout_private.finance_reward_basis(p_actor) then
    raise exception using errcode = '40001', message = 'reward changed; retry';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount is distinct from (p_basis ->> 'target')::bigint - (p_basis ->> 'released')::bigint
    or p_amount > least((p_basis ->> 'remaining')::numeric, (p_basis ->> 'worker_cap')::numeric - (p_basis ->> 'released')::numeric) then
    raise exception using errcode = '22023', message = 'reward unavailable';
  end if;
  insert into nestscout_private.finance_reward_awards (policy_version, worker_id, tier, amount_minor)
    values (v_policy, p_actor, v_tier, p_amount);
  return jsonb_build_object('credited', p_amount::text);
end;
$$;

create function public.finance_credit_reward(p_actor uuid, p_basis jsonb, p_amount bigint)
returns jsonb
language sql set search_path = ''
as $$ select nestscout_private.finance_credit_reward(p_actor, p_basis, p_amount); $$;

create or replace function nestscout_private.finance_worker_position(p_worker uuid)
returns table (balance bigint, reserved bigint, held bigint)
language sql stable set search_path = ''
as $$
  with posted as (
    select coalesce(sum(j.worker_delta_minor), 0) as balance,
      coalesce(sum(o.commission_minor) filter (where o.method = 'direct' and o.status <> 'settled'), 0) as reserved
    from nestscout_private.finance_orders o
    left join nestscout_private.finance_order_journal j on j.job_id = o.job_id
    where o.worker_id = p_worker
  ), withdrawals as (
    select coalesce(sum(w.amount_minor) filter (where w.state = 'paid'), 0) as paid,
      coalesce(sum(w.amount_minor) filter (where w.state in ('requested', 'processing', 'uncertain')), 0) as held
    from nestscout_private.finance_withdrawal_requests w where w.worker_id = p_worker
  ), rewards as (
    select coalesce(sum(a.amount_minor), 0) as earned
    from nestscout_private.finance_reward_awards a where a.worker_id = p_worker
  )
  select (p.balance + r.earned - w.paid)::bigint, p.reserved::bigint, w.held::bigint
  from posted p cross join withdrawals w cross join rewards r;
$$;

revoke all on function nestscout_private.finance_accrue_points(),
  nestscout_private.finance_reward_basis(uuid), public.finance_reward_basis(uuid),
  nestscout_private.finance_worker_rewards(), public.finance_worker_rewards(),
  nestscout_private.finance_credit_reward(uuid, jsonb, bigint), public.finance_credit_reward(uuid, jsonb, bigint)
  from public, anon, authenticated, service_role;
grant execute on function nestscout_private.finance_worker_rewards(), public.finance_worker_rewards() to authenticated;
grant execute on function nestscout_private.finance_reward_basis(uuid), public.finance_reward_basis(uuid),
  nestscout_private.finance_credit_reward(uuid, jsonb, bigint), public.finance_credit_reward(uuid, jsonb, bigint) to service_role;


create or replace function nestscout_private.admin_finance_summary(p_sandbox boolean)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform nestscout_private.require_admin_read();
  return (
    with scoped as (
      select o.* from nestscout_private.finance_orders o join nestscout_private.finance_policy_versions p on p.version = o.policy_version
      where (p.test_run is not null) = p_sandbox
    ), payouts as (
      select w.* from nestscout_private.finance_withdrawal_requests w
      join nestscout_private.finance_policy_versions p on p.version = w.policy_version where (p.test_run is not null) = p_sandbox
    ), awards as (
      select a.* from nestscout_private.finance_reward_awards a
      join nestscout_private.finance_policy_versions p on p.version = a.policy_version where (p.test_run is not null) = p_sandbox
    ), movements as (
      select o.worker_id, j.worker_delta_minor as delta from scoped o join nestscout_private.finance_order_journal j using (job_id)
      union all select worker_id, amount_minor from awards
      union all select worker_id, -amount_minor from payouts where state = 'paid'
    ), positions as (
      select worker_id, sum(delta) as balance from movements group by worker_id
    ), posted as (
      select coalesce(sum(o.gross_minor), 0) as gmv, coalesce(sum(j.commission_minor), 0) as fee,
        coalesce(sum(j.promotion_minor), 0) as promo, coalesce(sum(j.enterprise_cash_minor), 0) as enterprise_cash,
        coalesce(sum(j.commission_minor) filter (where j.enterprise_cash_minor > 0), 0) as collected
      from nestscout_private.finance_order_journal j join scoped o using (job_id)
    )
    select jsonb_build_object(
      'sandbox', p_sandbox, 'gmv', p.gmv::text, 'commission_accrued', p.fee::text,
      'promotion_cost', p.promo::text, 'enterprise_receipts', p.enterprise_cash::text, 'commission_collected', p.collected::text,
      'commission_receivable', (select coalesce(sum(greatest(0, -balance)), 0)::text from positions),
      'worker_payable', (select coalesce(sum(greatest(0, balance)), 0)::text from positions),
      'payout_pending', (select coalesce(sum(amount_minor), 0)::text from payouts where state in ('requested', 'processing', 'uncertain')),
      'payout_paid', (select coalesce(sum(amount_minor), 0)::text from payouts where state = 'paid'),
      'reward_cost', (select coalesce(sum(amount_minor), 0)::text from awards),
      'payment_exceptions', (select count(*) from scoped where status = 'review')
    ) from posted p
  );
end;
$$;
