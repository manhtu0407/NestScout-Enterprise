alter table nestscout_private.finance_refund_reviews
  add column requested_minor bigint check (requested_minor between 1 and 9007199254740991);

alter table nestscout_private.finance_refund_evidence
  drop constraint finance_refund_evidence_reason_check,
  add constraint finance_refund_evidence_reason_check check (reason in
    ('available', 'worker_funds_used', 'benefit_used', 'debt_recovered', 'direct_cash_review', 'partial_allocation_review'));

create or replace function nestscout_private.finance_refund_review_json(p_job uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('job', r.job_id, 'reference', r.reference, 'reason', r.reason,
    'expected', coalesce(r.requested_minor, o.payable_minor)::text, 'state', coalesce(e.outcome, 'awaiting_evidence'),
    'decision', e.reason, 'requested_at', r.requested_at)
  from nestscout_private.finance_refund_reviews r
  join nestscout_private.finance_orders o using (job_id)
  left join nestscout_private.finance_refund_evidence e using (job_id)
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
    'expected', o.payable_minor::text, 'method', o.method, 'review', nestscout_private.finance_refund_review_json(o.job_id))
    order by o.created_at desc, o.job_id) from (
      select orders.* from nestscout_private.finance_orders orders
      join nestscout_private.finance_policy_versions p on p.version = orders.policy_version
      where p.test_run = v_run and p.policy_revision = 2 and orders.status = 'settled'
      order by orders.created_at desc, orders.job_id limit 25
    ) o), '[]'::jsonb);
end;
$$;

create or replace function nestscout_private.admin_finance_refund_review(p_job uuid, p_note text, p_evidence text, p_amount bigint)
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
  v_expected bigint;
begin
  if v_run is null or not exists (select 1 from nestscout_private.finance_policy_versions p
    where p.test_run = v_run and p.policy_revision = 2 and p.test_expires_at > statement_timestamp()) then
    raise exception using errcode = '42501', message = 'synthetic finance administration required';
  end if;
  select o.* into v_order from nestscout_private.finance_orders o
    join nestscout_private.finance_policy_versions p on p.version = o.policy_version
    where o.job_id = p_job and p.test_run = v_run and p.policy_revision = 2
      and o.status = 'settled' for update of o;
  if not found then raise exception using errcode = '42501', message = 'synthetic refund unavailable'; end if;
  select * into strict v_journal from nestscout_private.finance_order_journal where job_id = p_job;
  select * into v_review from nestscout_private.finance_refund_reviews where job_id = p_job;
  if p_evidence is null then
    if v_review.job_id is null then
      if p_note is null or length(btrim(p_note)) not between 4 and 500 then
        raise exception using errcode = '22023', message = 'refund review reason required';
      end if;
      v_expected := coalesce(p_amount, v_order.payable_minor);
      if v_expected <= 0 or v_expected > v_order.payable_minor then
        raise exception using errcode = '22023', message = 'refund amount exceeds the original payment';
      end if;
      insert into nestscout_private.finance_refund_reviews (job_id, requested_by, reason, requested_minor)
        values (p_job, v_actor, btrim(p_note), v_expected);
    elsif p_amount is not null and p_amount is distinct from coalesce(v_review.requested_minor, v_order.payable_minor) then
      raise exception using errcode = '22023', message = 'refund amount already recorded';
    end if;
    return nestscout_private.finance_refund_review_json(p_job);
  end if;
  if v_review.job_id is null or v_actor = v_review.requested_by then
    raise exception using errcode = '42501', message = 'independent refund reconciliation required';
  end if;
  if p_evidence is distinct from 'SYNTHETIC-REFUND-' || upper(v_review.reference::text)
    or p_amount is distinct from coalesce(v_review.requested_minor, v_order.payable_minor) then
    raise exception using errcode = '22023', message = 'refund evidence does not match';
  end if;
  select * into v_evidence from nestscout_private.finance_refund_evidence where job_id = p_job;
  if found then return nestscout_private.finance_refund_review_json(p_job); end if;

  perform pg_advisory_xact_lock(9731105);
  perform 1 from nestscout_private.finance_worker_accounts where worker_id = v_order.worker_id for update;
  select * into v_position from nestscout_private.finance_worker_position(v_order.worker_id);
  v_reason := case
    when v_order.method = 'direct' then 'direct_cash_review'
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
    when p_amount < v_order.payable_minor then 'partial_allocation_review'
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
