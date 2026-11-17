alter table nestscout_private.worker_payouts add column void_reason text check (void_reason = 'terms_changed');
alter table nestscout_private.worker_payouts drop constraint worker_payouts_check1;
alter table nestscout_private.worker_payouts add constraint worker_payouts_approval_consistent check (
  (approved_by is null) = (approved_at is null)
  and (status <> 'requested' or approved_by is null)
  and (status in ('requested', 'failed') or approved_by is not null)
  and (void_reason is null or status = 'failed'));

create or replace function nestscout_private.guard_payout_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'requested' or new.void_reason is not null then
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
    or (old.status = 'requested' and new.status = 'failed' and new.void_reason is not distinct from 'terms_changed')
    or (old.status = 'approved' and new.status = 'processing')
    or (old.status = 'approved' and new.status = 'failed' and new.void_reason is not distinct from 'terms_changed')
    or (old.status = 'processing' and new.status in ('succeeded', 'failed', 'unknown'))
    or (old.status = 'unknown' and new.status in ('succeeded', 'failed'))) then
    raise exception using errcode = '22023', message = 'payout transition not allowed';
  end if;
  if new.void_reason is distinct from old.void_reason and not (old.void_reason is null and new.status = 'failed' and old.status <> 'failed') then
    raise exception using errcode = '22023', message = 'payout transition not allowed';
  end if;
  new.version := old.version + 1;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create function nestscout_private.worker_payout_standing(p_settlement_id uuid, p_gross_minor bigint)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settlement nestscout_private.job_settlements%rowtype;
  v_clawback bigint;
begin
  select * into v_settlement from nestscout_private.job_settlements s where s.id = p_settlement_id;
  if not found or v_settlement.status <> 'closed' then
    return 'settlement_open';
  end if;
  if exists (select 1 from public.service_cases c
    where c.job_id = v_settlement.job_id
      and not exists (select 1 from nestscout_private.service_case_resolutions r where r.case_id = c.id)) then
    return 'open_case';
  end if;
  select coalesce(sum(r.amount_minor), 0)::bigint into v_clawback from nestscout_private.service_refunds r
    where r.intent_id = v_settlement.intent_id and r.status <> 'failed' and r.reason in ('case_resolution', 'operator_decision')
      and r.created_at >= v_settlement.created_at;
  if v_settlement.agreed_minor - v_clawback <> p_gross_minor then
    return 'terms_changed';
  end if;
  return 'ready';
end;
$$;
revoke all on function nestscout_private.worker_payout_standing(uuid, bigint) from public, anon, authenticated;

create or replace function nestscout_private.approve_worker_payout(p_payout_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_finance nestscout_private.operator_finance_policy%rowtype;
  v_policy nestscout_private.worker_payout_policy%rowtype;
  v_settlement nestscout_private.job_settlements%rowtype;
  v_payout nestscout_private.worker_payouts%rowtype;
  v_standing text;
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
  select s.* into v_settlement from nestscout_private.job_settlements s
    where s.id = (select p.settlement_id from nestscout_private.worker_payouts p where p.id = p_payout_id) for update;
  if not found then
    raise exception using errcode = '22023', message = 'payout unavailable';
  end if;
  select * into v_payout from nestscout_private.worker_payouts p where p.id = p_payout_id for update;
  if not found or v_payout.settlement_id <> v_settlement.id then
    raise exception using errcode = '22023', message = 'payout unavailable';
  end if;
  if v_actor in (v_payout.worker_id, v_settlement.owner_id) then
    raise exception using errcode = '42501', message = 'operator unavailable';
  end if;
  if v_payout.status = 'requested' then
    if v_finance.require_second_approver and v_payout.requested_by = v_actor then
      raise exception using errcode = '42501', message = 'second approver required';
    end if;
    v_standing := nestscout_private.worker_payout_standing(v_payout.settlement_id, v_payout.gross_minor);
    if v_standing = 'settlement_open' then
      raise exception using errcode = '22023', message = 'settlement not closed';
    elsif v_standing = 'open_case' then
      raise exception using errcode = '22023', message = 'open case blocks payout';
    elsif v_standing = 'terms_changed' then
      update nestscout_private.worker_payouts set status = 'failed', void_reason = 'terms_changed'
        where id = v_payout.id returning * into v_payout;
    else
      update nestscout_private.worker_payouts set status = 'approved', approved_by = v_actor, approved_at = clock_timestamp()
        where id = v_payout.id returning * into v_payout;
    end if;
  end if;
  return jsonb_build_object('id', v_payout.id, 'status', v_payout.status, 'amount_minor', v_payout.amount_minor,
    'void_reason', v_payout.void_reason);
end;
$$;

create or replace function nestscout_private.begin_worker_payout(p_payout_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_policy nestscout_private.worker_payout_policy%rowtype;
  v_settlement nestscout_private.job_settlements%rowtype;
  v_payout nestscout_private.worker_payouts%rowtype;
  v_standing text;
begin
  perform nestscout_private.require_service_role();
  select s.* into v_settlement from nestscout_private.job_settlements s
    where s.id = (select p.settlement_id from nestscout_private.worker_payouts p where p.id = p_payout_id) for update;
  if not found then
    raise exception using errcode = '22023', message = 'payout unavailable';
  end if;
  select * into v_payout from nestscout_private.worker_payouts p where p.id = p_payout_id for update;
  if not found or v_payout.settlement_id <> v_settlement.id or v_payout.status not in ('approved', 'processing') then
    raise exception using errcode = '22023', message = 'payout unavailable';
  end if;
  if v_payout.status = 'approved' then
    perform nestscout_private.require_finance_authority(null);
    select * into v_policy from nestscout_private.worker_payout_policy;
    if not v_policy.enabled then
      raise exception using errcode = '42501', message = 'payout authority not enabled';
    end if;
    v_standing := nestscout_private.worker_payout_standing(v_payout.settlement_id, v_payout.gross_minor);
    if v_standing = 'settlement_open' then
      raise exception using errcode = '22023', message = 'settlement not closed';
    elsif v_standing = 'open_case' then
      raise exception using errcode = '22023', message = 'open case blocks payout';
    elsif v_standing = 'terms_changed' then
      update nestscout_private.worker_payouts set status = 'failed', void_reason = 'terms_changed'
        where id = v_payout.id returning * into v_payout;
    else
      update nestscout_private.worker_payouts set status = 'processing' where id = v_payout.id returning * into v_payout;
    end if;
  end if;
  return jsonb_build_object('id', v_payout.id, 'status', v_payout.status, 'amount_minor', v_payout.amount_minor,
    'currency', v_payout.currency, 'worker_id', v_payout.worker_id, 'void_reason', v_payout.void_reason);
end;
$$;

create or replace function nestscout_private.begin_service_refund(p_refund_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund nestscout_private.service_refunds%rowtype;
begin
  perform nestscout_private.require_service_role();
  select * into v_refund from nestscout_private.service_refunds r where r.id = p_refund_id for update;
  if not found or v_refund.status not in ('approved', 'processing') then
    raise exception using errcode = '22023', message = 'refund unavailable';
  end if;
  if v_refund.status = 'approved' then
    perform nestscout_private.require_finance_authority(null);
    update nestscout_private.service_refunds set status = 'processing' where id = v_refund.id returning * into v_refund;
  end if;
  return jsonb_build_object('id', v_refund.id, 'status', v_refund.status, 'amount_minor', v_refund.amount_minor,
    'currency', v_refund.currency, 'intent_id', v_refund.intent_id);
end;
$$;

create function nestscout_private.lock_settlement_for_case()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from nestscout_private.job_settlements s where s.job_id = new.job_id for share;
  return new;
end;
$$;
revoke all on function nestscout_private.lock_settlement_for_case() from public, anon, authenticated;
create trigger service_cases_lock_settlement before insert on public.service_cases
  for each row execute function nestscout_private.lock_settlement_for_case();

create function nestscout_private.lock_settlement_for_refund()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from nestscout_private.job_settlements s where s.intent_id = new.intent_id for share;
  return new;
end;
$$;
revoke all on function nestscout_private.lock_settlement_for_refund() from public, anon, authenticated;
create trigger service_refunds_lock_settlement before insert on nestscout_private.service_refunds
  for each row execute function nestscout_private.lock_settlement_for_refund();
