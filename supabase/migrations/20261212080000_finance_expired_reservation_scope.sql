create or replace function nestscout_private.finance_active_commitments(p_worker uuid)
returns setof nestscout_private.finance_direct_commitments
language sql stable set search_path = ''
as $$
  select c.* from nestscout_private.finance_direct_commitments c
  join nestscout_private.finance_policy_versions p on p.version = c.policy_version and p.test_expires_at > statement_timestamp()
  cross join lateral nestscout_private.finance_approved_source(c.job_id, false) s
  where c.worker_id = p_worker
    and nestscout_private.finance_order_scope_active(c.policy_version, s.customer_id, c.worker_id)
    and (c.worker_id, c.quote_id, c.quote_version, c.scope_change_id) is not distinct from
      (s.worker_id, s.quote_id, s.quote_version, s.scope_change_id)
    and not exists (select 1 from nestscout_private.finance_orders o where o.job_id = c.job_id);
$$;

create or replace function nestscout_private.finance_worker_position(p_worker uuid)
returns table (balance bigint, reserved bigint, held bigint)
language sql stable set search_path = ''
as $$
  with posted as (
    select coalesce(sum(j.worker_delta_minor), 0) as balance,
      coalesce(sum(case when v.policy_revision = 2 then o.commission_minor - o.discount_minor else o.commission_minor end)
        filter (where o.method = 'direct' and o.status <> 'settled'
          and nestscout_private.finance_order_scope_active(o.policy_version, o.customer_id, o.worker_id)), 0) as reserved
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
