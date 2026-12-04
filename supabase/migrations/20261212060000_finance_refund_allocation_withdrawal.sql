create table nestscout_private.finance_refund_allocation_cancellations (
  job_id uuid not null references nestscout_private.finance_refund_evidence (job_id),
  approval_reference text not null,
  proposal jsonb not null check (jsonb_typeof(proposal) = 'object'),
  withdrawn_by uuid not null references auth.users (id),
  withdrawn_at timestamptz not null default clock_timestamp(),
  reason text not null check (length(reason) between 4 and 500),
  primary key (job_id, approval_reference)
);

alter table nestscout_private.finance_refund_allocation_cancellations enable row level security;
revoke all on table nestscout_private.finance_refund_allocation_cancellations from public, anon, authenticated, service_role;

create function nestscout_private.finance_refund_allocation_reference_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from nestscout_private.finance_refund_allocation_cancellations a
    where a.job_id = new.job_id and a.approval_reference = new.approval_reference) then
    raise exception using errcode = '22023', message = 'withdrawn refund approval cannot be reused';
  end if;
  return new;
end;
$$;

create trigger finance_refund_allocation_reference_guard
  before insert on nestscout_private.finance_refund_allocations for each row
  execute function nestscout_private.finance_refund_allocation_reference_guard();

create function nestscout_private.admin_finance_refund_cancel_allocation(p_job uuid, p_approval text, p_note text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_run text := nestscout_private.finance_sandbox_admin_run(true);
  v_proposal nestscout_private.finance_refund_allocations%rowtype;
  v_withdrawal nestscout_private.finance_refund_allocation_cancellations%rowtype;
begin
  perform 1 from nestscout_private.finance_orders o join nestscout_private.finance_policy_versions p on p.version=o.policy_version
    where o.job_id=p_job and p.test_run=v_run and p.policy_revision=2 and p.test_expires_at>statement_timestamp()
    for update of o;
  if not found then raise exception using errcode = '42501', message = 'synthetic refund unavailable'; end if;
  if p_approval is null or p_note is null or length(btrim(p_note)) not between 4 and 500 then
    raise exception using errcode = '22023', message = 'withdrawal reason required';
  end if;
  select * into v_withdrawal from nestscout_private.finance_refund_allocation_cancellations
    where job_id = p_job and approval_reference = btrim(p_approval);
  if found then
    if v_withdrawal.withdrawn_by <> v_actor or v_withdrawal.reason <> btrim(p_note) then
      raise exception using errcode = '42501', message = 'allocation withdrawal unavailable';
    end if;
    return nestscout_private.finance_refund_review_json(p_job);
  end if;
  select * into v_proposal from nestscout_private.finance_refund_allocations where job_id = p_job;
  if not found or v_actor <> v_proposal.proposed_by or v_proposal.reconciled_at is not null
    or v_proposal.approval_reference <> btrim(p_approval) then
    raise exception using errcode = '42501', message = 'allocation withdrawal unavailable';
  end if;
  insert into nestscout_private.finance_refund_allocation_cancellations
    (job_id, approval_reference, proposal, withdrawn_by, reason)
    values (p_job, v_proposal.approval_reference, to_jsonb(v_proposal), v_actor, btrim(p_note));
  delete from nestscout_private.finance_refund_allocations where job_id = p_job;
  return nestscout_private.finance_refund_review_json(p_job);
end;
$$;

create function public.admin_finance_refund_cancel_allocation(p_job uuid, p_approval text, p_note text)
returns jsonb
language sql set search_path = ''
as $$ select nestscout_private.admin_finance_refund_cancel_allocation(p_job, p_approval, p_note); $$;

revoke all on function nestscout_private.finance_refund_allocation_reference_guard(),
  nestscout_private.admin_finance_refund_cancel_allocation(uuid, text, text),
  public.admin_finance_refund_cancel_allocation(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.admin_finance_refund_cancel_allocation(uuid, text, text),
  public.admin_finance_refund_cancel_allocation(uuid, text, text) to authenticated;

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
      'reconciled_at', a.reconciled_at, 'can_withdraw', a.proposed_by = auth.uid() and a.reconciled_at is null) end,
    'withdrawals', coalesce((select jsonb_agg(jsonb_build_object('reference', w.approval_reference, 'reason', w.reason,
      'withdrawn_at', w.withdrawn_at) order by w.withdrawn_at, w.approval_reference)
      from nestscout_private.finance_refund_allocation_cancellations w where w.job_id = r.job_id), '[]'::jsonb))
  from nestscout_private.finance_refund_reviews r
  join nestscout_private.finance_orders o using (job_id)
  left join nestscout_private.finance_refund_evidence e using (job_id)
  left join nestscout_private.finance_refund_allocations a using (job_id)
  where r.job_id = p_job;
$$;
