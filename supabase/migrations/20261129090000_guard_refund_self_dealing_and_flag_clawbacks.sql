create or replace function nestscout_private.operator_request_service_refund(p_intent_id uuid, p_amount_minor bigint, p_key uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_request_id uuid;
  v_owner uuid;
  v_worker uuid;
  v_id uuid;
  v_policy nestscout_private.operator_finance_policy%rowtype;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(v_actor) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  if p_intent_id is null or p_key is null or p_amount_minor is null or p_amount_minor <= 0
    or v_note is null or char_length(v_note) > 500 then
    raise exception using errcode = '22023', message = 'invalid refund request';
  end if;
  v_policy := nestscout_private.require_finance_authority(v_actor);
  if v_policy.max_case_refund_minor is not null and p_amount_minor > v_policy.max_case_refund_minor then
    raise exception using errcode = '22023', message = 'refund above authority';
  end if;
  select i.request_id, i.owner_id, i.worker_id into v_request_id, v_owner, v_worker
    from public.service_deposit_intents i where i.id = p_intent_id;
  if v_request_id is null then
    raise exception using errcode = '22023', message = 'deposit intent unavailable';
  end if;
  if v_actor in (v_owner, v_worker) or exists (
    select 1 from public.service_jobs j where j.request_id = v_request_id and j.worker_id = v_actor) then
    raise exception using errcode = '42501', message = 'operator unavailable';
  end if;
  perform 1 from public.service_requests r where r.id = v_request_id for update;
  v_id := nestscout_private.request_booking_refund(p_intent_id, null, p_amount_minor, 'operator_decision', 'operator:' || p_key::text);
  update nestscout_private.service_refunds set note = v_note, requested_by = v_actor where id = v_id and note is null;
  return jsonb_build_object('id', v_id, 'status', (select r.status from nestscout_private.service_refunds r where r.id = v_id));
end;
$$;

create or replace function nestscout_private.approve_service_refund(p_refund_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_refund nestscout_private.service_refunds%rowtype;
  v_policy nestscout_private.operator_finance_policy%rowtype;
  v_worker uuid;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(v_actor) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  v_policy := nestscout_private.require_finance_authority(v_actor);
  select * into v_refund from nestscout_private.service_refunds r where r.id = p_refund_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'refund unavailable';
  end if;
  select i.worker_id into v_worker from public.service_deposit_intents i where i.id = v_refund.intent_id;
  if v_actor in (v_refund.owner_id, v_worker) or exists (
    select 1 from public.service_deposit_intents i join public.service_jobs j on j.request_id = i.request_id
      where i.id = v_refund.intent_id and j.worker_id = v_actor) then
    raise exception using errcode = '42501', message = 'operator unavailable';
  end if;
  if v_refund.status = 'requested' and v_policy.require_second_approver and v_refund.requested_by = v_actor then
    raise exception using errcode = '42501', message = 'second approver required';
  end if;
  if v_refund.status = 'requested' then
    update nestscout_private.service_refunds set status = 'approved', approved_by = v_actor, approved_at = clock_timestamp()
      where id = v_refund.id returning * into v_refund;
  end if;
  return jsonb_build_object('id', v_refund.id, 'status', v_refund.status, 'amount_minor', v_refund.amount_minor);
end;
$$;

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
    select 'deposit_payment_failed', e.id, e.intent_id, e.amount_minor, e.disposition, e.received_at
      from nestscout_private.payment_evidence e
      join public.service_deposit_intents i on i.id = e.intent_id
      join public.service_booking_holds h on h.id = i.hold_id
      where e.disposition = 'failure_recorded' and e.kind = 'payment_failed' and e.purpose = 'deposit' and i.confirmed_at is null
        and i.status = 'awaiting_payment' and h.state = 'held' and h.expires_at > clock_timestamp()
    union all
    select 'refund_' || r.status, r.id, r.intent_id, r.amount_minor, r.status, r.created_at
      from nestscout_private.service_refunds r where r.status in ('requested', 'approved', 'processing', 'unknown', 'failed')
    union all
    select 'worker_clawback_required', r.id, r.intent_id, r.amount_minor, r.status, r.created_at
      from nestscout_private.service_refunds r
      join nestscout_private.job_settlements s on s.intent_id = r.intent_id
      join nestscout_private.worker_payouts p on p.settlement_id = s.id and p.status = 'succeeded'
      where r.status <> 'failed' and r.reason in ('case_resolution', 'operator_decision') and r.created_at >= p.updated_at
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
