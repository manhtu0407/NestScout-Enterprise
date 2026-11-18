alter table nestscout_private.operator_grants add column tier text not null default 'standard' check (tier in ('standard', 'senior'));

create function nestscout_private.is_senior_operator(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null and exists (
    select 1 from nestscout_private.operator_grants g
    where g.user_id = p_user and g.revoked_at is null and g.expires_at > clock_timestamp() and g.tier = 'senior');
$$;
revoke all on function nestscout_private.is_senior_operator(uuid) from public, anon, authenticated;

create table nestscout_private.operator_finance_policy (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  require_second_approver boolean not null default true,
  max_case_refund_minor bigint check (max_case_refund_minor is null or max_case_refund_minor > 0),
  approved_by text,
  approved_reference text,
  updated_at timestamptz not null default clock_timestamp(),
  check (not enabled or (approved_by is not null and approved_reference is not null))
);
insert into nestscout_private.operator_finance_policy (singleton) values (true);
revoke all on table nestscout_private.operator_finance_policy from public, anon, authenticated;

alter table nestscout_private.service_refunds add column requested_by uuid;
alter table nestscout_private.service_refunds drop constraint service_refunds_reason_check;
alter table nestscout_private.service_refunds add constraint service_refunds_reason_check check (reason in
  ('late_payment', 'unconsented_payment', 'excess_payment', 'hold_ended_after_payment', 'booking_released', 'operator_decision',
   'deposit_credit_excess', 'balance_overpayment', 'case_resolution'));

alter table public.service_cases add column escalated_at timestamptz;
alter table public.service_cases add column escalated_by uuid;
alter table public.service_cases add check ((escalated_at is null) = (escalated_by is null));

create table nestscout_private.service_case_claims (
  case_id uuid primary key references public.service_cases (id),
  operator_id uuid not null,
  claimed_at timestamptz not null default clock_timestamp(),
  lease_expires_at timestamptz not null,
  claim_key uuid not null unique
);
revoke all on table nestscout_private.service_case_claims from public, anon, authenticated;

create table nestscout_private.service_case_events (
  id bigint generated always as identity primary key,
  case_id uuid not null references public.service_cases (id),
  actor_id uuid,
  event text not null check (event in ('opened', 'claimed', 'released', 'escalated', 'resolved', 'refund_requested', 'adjustment_recorded')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index service_case_events_case on nestscout_private.service_case_events (case_id, id);
revoke all on table nestscout_private.service_case_events from public, anon, authenticated;

create function nestscout_private.forbid_case_event_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = '42501', message = 'case audit is append-only';
end;
$$;
revoke all on function nestscout_private.forbid_case_event_change() from public, anon, authenticated;
create trigger service_case_events_immutable before update or delete on nestscout_private.service_case_events
  for each row execute function nestscout_private.forbid_case_event_change();
create trigger service_case_events_no_truncate before truncate on nestscout_private.service_case_events
  for each statement execute function nestscout_private.forbid_case_event_change();

create function nestscout_private.record_case_opened()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into nestscout_private.service_case_events (case_id, actor_id, event, detail)
    values (new.id, new.opened_by, 'opened', jsonb_build_object('kind', new.kind));
  return new;
end;
$$;
revoke all on function nestscout_private.record_case_opened() from public, anon, authenticated;
create trigger service_cases_record_opened after insert on public.service_cases
  for each row execute function nestscout_private.record_case_opened();
insert into nestscout_private.service_case_events (case_id, actor_id, event, detail, created_at)
  select c.id, c.opened_by, 'opened', jsonb_build_object('kind', c.kind), c.created_at from public.service_cases c;
insert into nestscout_private.service_case_events (case_id, actor_id, event, detail, created_at)
  select r.case_id, r.resolved_by, 'resolved', jsonb_build_object('outcome', r.outcome), r.created_at from nestscout_private.service_case_resolutions r;

alter table nestscout_private.service_case_resolutions add column refund_minor bigint not null default 0 check (refund_minor >= 0);
alter table nestscout_private.service_case_resolutions add column adjustment_minor bigint not null default 0 check (adjustment_minor >= 0);
alter table nestscout_private.service_case_resolutions add column refund_id uuid references nestscout_private.service_refunds (id);
alter table nestscout_private.service_case_resolutions add check ((refund_minor > 0) = (refund_id is not null));

create table nestscout_private.service_job_adjustments (
  job_id uuid primary key,
  case_id uuid not null unique references public.service_cases (id),
  reduction_minor bigint not null check (reduction_minor > 0),
  created_at timestamptz not null default clock_timestamp()
);
revoke all on table nestscout_private.service_job_adjustments from public, anon, authenticated;

CREATE OR REPLACE FUNCTION nestscout_private.open_job_settlement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    (select q.amount_minor from public.service_quotes q where q.id = new.quote_id and q.request_id = new.request_id))
    - coalesce((select a.reduction_minor from nestscout_private.service_job_adjustments a where a.job_id = new.id), 0);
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
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.request_booking_refund(p_intent_id uuid, p_evidence_id uuid, p_amount bigint, p_reason text, p_cause text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_owner uuid;
  v_id uuid;
  v_label text;
begin
  if p_amount is null or p_amount <= 0 then
    return null;
  end if;
  select r.id into v_id from nestscout_private.service_refunds r where r.intent_id = p_intent_id and r.cause_key = p_cause;
  if v_id is not null then
    return v_id;
  end if;
  select i.owner_id into v_owner from public.service_deposit_intents i where i.id = p_intent_id;
  insert into nestscout_private.service_refunds (intent_id, evidence_id, owner_id, amount_minor, reason, cause_key)
    values (p_intent_id, p_evidence_id, v_owner, p_amount, p_reason, p_cause) returning id into v_id;
  if p_reason <> 'case_resolution' then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      select v_owner, 'refund_update', i.request_id, 'Đã ghi nhận yêu cầu hoàn tiền',
        case
          when p_reason in ('late_payment', 'unconsented_payment', 'excess_payment', 'hold_ended_after_payment') then
            'Hệ thống đã nhận một khoản chuyển liên quan đến yêu cầu “' || coalesce(left(btrim(split_part(btrim(r.description), E'\n', 1)), 48), '')
            || '” nhưng không thể giữ lịch. Yêu cầu hoàn tiền đã được ghi nhận; đây chưa phải xác nhận đã hoàn tiền.'
          when p_reason = 'booking_released' then
            'Lịch của yêu cầu “' || coalesce(left(btrim(split_part(btrim(r.description), E'\n', 1)), 48), '')
            || '” đã được giải phóng. Yêu cầu hoàn tiền đã được ghi nhận; đây chưa phải xác nhận đã hoàn tiền.'
          else
            'Một yêu cầu hoàn tiền cho “' || coalesce(left(btrim(split_part(btrim(r.description), E'\n', 1)), 48), '')
            || '” đã được ghi nhận; đây chưa phải xác nhận đã hoàn tiền.'
        end
      from public.service_deposit_intents i join public.service_requests r on r.id = i.request_id where i.id = p_intent_id;
  end if;
  return v_id;
end;
$function$;

create function nestscout_private.require_finance_authority(p_actor uuid)
returns nestscout_private.operator_finance_policy
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_policy nestscout_private.operator_finance_policy%rowtype;
begin
  select * into v_policy from nestscout_private.operator_finance_policy;
  if not v_policy.enabled then
    raise exception using errcode = '42501', message = 'finance authority not enabled';
  end if;
  return v_policy;
end;
$$;
revoke all on function nestscout_private.require_finance_authority(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION nestscout_private.operator_request_service_refund(p_intent_id uuid, p_amount_minor bigint, p_key uuid, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_request_id uuid;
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
  select i.request_id into v_request_id from public.service_deposit_intents i where i.id = p_intent_id;
  if v_request_id is null then
    raise exception using errcode = '22023', message = 'deposit intent unavailable';
  end if;
  perform 1 from public.service_requests r where r.id = v_request_id for update;
  v_id := nestscout_private.request_booking_refund(p_intent_id, null, p_amount_minor, 'operator_decision', 'operator:' || p_key::text);
  update nestscout_private.service_refunds set note = v_note, requested_by = v_actor where id = v_id and note is null;
  return jsonb_build_object('id', v_id, 'status', (select r.status from nestscout_private.service_refunds r where r.id = v_id));
end;
$function$;

CREATE OR REPLACE FUNCTION nestscout_private.approve_service_refund(p_refund_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_refund nestscout_private.service_refunds%rowtype;
  v_policy nestscout_private.operator_finance_policy%rowtype;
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
  if v_refund.status = 'requested' and v_policy.require_second_approver and v_refund.requested_by = v_actor then
    raise exception using errcode = '42501', message = 'second approver required';
  end if;
  if v_refund.status = 'requested' then
    update nestscout_private.service_refunds set status = 'approved', approved_by = v_actor, approved_at = clock_timestamp()
      where id = v_refund.id returning * into v_refund;
  end if;
  return jsonb_build_object('id', v_refund.id, 'status', v_refund.status, 'amount_minor', v_refund.amount_minor);
end;
$function$;

create function nestscout_private.operator_claim_service_case(p_case_id uuid, p_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_case public.service_cases%rowtype;
  v_owner uuid;
  v_worker uuid;
  v_claim nestscout_private.service_case_claims%rowtype;
  v_until timestamptz := clock_timestamp() + interval '30 minutes';
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(v_actor) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  if p_case_id is null or p_key is null then
    raise exception using errcode = '22023', message = 'invalid claim';
  end if;
  select * into v_case from public.service_cases c where c.id = p_case_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'case unavailable';
  end if;
  select r.owner_id, j.worker_id into v_owner, v_worker
    from public.service_jobs j join public.service_requests r on r.id = j.request_id where j.id = v_case.job_id;
  if v_actor in (v_owner, v_worker, v_case.opened_by) then
    raise exception using errcode = '42501', message = 'operator unavailable';
  end if;
  if exists (select 1 from nestscout_private.service_case_resolutions x where x.case_id = p_case_id) then
    raise exception using errcode = '40001', message = 'case already resolved';
  end if;
  if v_case.escalated_at is not null and not nestscout_private.is_senior_operator(v_actor) then
    raise exception using errcode = '42501', message = 'senior operator required';
  end if;
  select * into v_claim from nestscout_private.service_case_claims k where k.case_id = p_case_id for update;
  if found then
    if v_claim.operator_id = v_actor and v_claim.claim_key = p_key and v_claim.lease_expires_at > clock_timestamp() then
      return jsonb_build_object('case_id', p_case_id, 'claimed_until', v_claim.lease_expires_at, 'duplicate', true);
    end if;
    if v_claim.operator_id <> v_actor and v_claim.lease_expires_at > clock_timestamp() then
      raise exception using errcode = '40001', message = 'case claimed';
    end if;
    delete from nestscout_private.service_case_claims where case_id = p_case_id;
  end if;
  if exists (select 1 from nestscout_private.service_case_claims k where k.claim_key = p_key) then
    raise exception using errcode = '22023', message = 'claim key conflict';
  end if;
  insert into nestscout_private.service_case_claims (case_id, operator_id, lease_expires_at, claim_key)
    values (p_case_id, v_actor, v_until, p_key);
  insert into nestscout_private.service_case_events (case_id, actor_id, event, detail)
    values (p_case_id, v_actor, 'claimed', jsonb_build_object('key', p_key, 'lease_expires_at', v_until));
  return jsonb_build_object('case_id', p_case_id, 'claimed_until', v_until, 'duplicate', false);
end;
$$;
revoke all on function nestscout_private.operator_claim_service_case(uuid, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.operator_claim_service_case(uuid, uuid) to authenticated;
create function public.operator_claim_service_case(p_case_id uuid, p_key uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.operator_claim_service_case(p_case_id, p_key); $$;
revoke all on function public.operator_claim_service_case(uuid, uuid) from public, anon, authenticated;
grant execute on function public.operator_claim_service_case(uuid, uuid) to authenticated;

create function nestscout_private.operator_release_service_case(p_case_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_count integer;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(v_actor) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  delete from nestscout_private.service_case_claims where case_id = p_case_id and operator_id = v_actor;
  get diagnostics v_count = row_count;
  if v_count = 1 then
    insert into nestscout_private.service_case_events (case_id, actor_id, event) values (p_case_id, v_actor, 'released');
  end if;
  return v_count = 1;
end;
$$;
revoke all on function nestscout_private.operator_release_service_case(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.operator_release_service_case(uuid) to authenticated;
create function public.operator_release_service_case(p_case_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select nestscout_private.operator_release_service_case(p_case_id); $$;
revoke all on function public.operator_release_service_case(uuid) from public, anon, authenticated;
grant execute on function public.operator_release_service_case(uuid) to authenticated;

create function nestscout_private.operator_escalate_service_case(p_case_id uuid, p_note text, p_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_note text := btrim(coalesce(p_note, ''));
  v_case public.service_cases%rowtype;
  v_owner uuid;
  v_worker uuid;
  v_claim nestscout_private.service_case_claims%rowtype;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(v_actor) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  if p_case_id is null or p_key is null or v_note = '' or char_length(v_note) > 500 then
    raise exception using errcode = '22023', message = 'invalid escalation';
  end if;
  select * into v_case from public.service_cases c where c.id = p_case_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'case unavailable';
  end if;
  select r.owner_id, j.worker_id into v_owner, v_worker
    from public.service_jobs j join public.service_requests r on r.id = j.request_id where j.id = v_case.job_id;
  if v_actor in (v_owner, v_worker, v_case.opened_by) then
    raise exception using errcode = '42501', message = 'operator unavailable';
  end if;
  if exists (select 1 from nestscout_private.service_case_resolutions x where x.case_id = p_case_id) then
    raise exception using errcode = '40001', message = 'case already resolved';
  end if;
  if v_case.escalated_at is not null then
    return jsonb_build_object('case_id', p_case_id, 'escalated', true, 'duplicate', true);
  end if;
  select * into v_claim from nestscout_private.service_case_claims k where k.case_id = p_case_id for update;
  if found and v_claim.operator_id <> v_actor and v_claim.lease_expires_at > clock_timestamp() then
    raise exception using errcode = '40001', message = 'case claimed';
  end if;
  delete from nestscout_private.service_case_claims where case_id = p_case_id;
  update public.service_cases set escalated_at = clock_timestamp(), escalated_by = v_actor where id = p_case_id;
  insert into nestscout_private.service_case_events (case_id, actor_id, event, detail)
    values (p_case_id, v_actor, 'escalated', jsonb_build_object('key', p_key, 'note', v_note));
  return jsonb_build_object('case_id', p_case_id, 'escalated', true, 'duplicate', false);
end;
$$;
revoke all on function nestscout_private.operator_escalate_service_case(uuid, text, uuid) from public, anon, authenticated;
grant execute on function nestscout_private.operator_escalate_service_case(uuid, text, uuid) to authenticated;
create function public.operator_escalate_service_case(p_case_id uuid, p_note text, p_key uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.operator_escalate_service_case(p_case_id, p_note, p_key); $$;
revoke all on function public.operator_escalate_service_case(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.operator_escalate_service_case(uuid, text, uuid) to authenticated;

drop function public.operator_resolve_service_case(uuid, text, text, uuid);
drop function nestscout_private.operator_resolve_service_case(uuid, text, text, uuid);

create function nestscout_private.operator_resolve_service_case(
  p_case_id uuid, p_outcome text, p_note text, p_key uuid, p_refund_minor bigint default 0, p_adjustment_minor bigint default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_note text := btrim(coalesce(p_note, ''));
  v_case public.service_cases%rowtype;
  v_job public.service_jobs%rowtype;
  v_owner uuid;
  v_existing nestscout_private.service_case_resolutions%rowtype;
  v_claim nestscout_private.service_case_claims%rowtype;
  v_policy nestscout_private.operator_finance_policy%rowtype;
  v_intent public.service_deposit_intents%rowtype;
  v_agreed bigint;
  v_refund uuid;
  v_title text;
  v_body text;
begin
  if v_actor is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false'
    or not nestscout_private.is_escalation_operator(v_actor) then
    raise exception using errcode = '42501', message = 'operator required';
  end if;
  if p_case_id is null or p_key is null or v_note = '' or char_length(v_note) > 2000
    or p_outcome is null or p_outcome not in ('accepted', 'revision_requested', 'resolved', 'declined')
    or p_refund_minor is null or p_refund_minor < 0 or p_adjustment_minor is null or p_adjustment_minor < 0 then
    raise exception using errcode = '22023', message = 'invalid resolution';
  end if;
  select * into v_case from public.service_cases c where c.id = p_case_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'case unavailable';
  end if;
  select * into v_job from public.service_jobs j where j.id = v_case.job_id for update;
  select r.owner_id into v_owner from public.service_requests r where r.id = v_job.request_id;
  if v_actor in (v_owner, v_job.worker_id, v_case.opened_by) then
    raise exception using errcode = '42501', message = 'operator unavailable';
  end if;
  select * into v_existing from nestscout_private.service_case_resolutions r where r.case_id = p_case_id;
  if found then
    if v_existing.resolution_key = p_key and v_existing.outcome = p_outcome
      and v_existing.refund_minor = p_refund_minor and v_existing.adjustment_minor = p_adjustment_minor then
      return jsonb_build_object('case_id', p_case_id, 'outcome', v_existing.outcome, 'job_stage', v_job.stage, 'duplicate', true,
        'refund_id', v_existing.refund_id, 'adjustment_minor', v_existing.adjustment_minor);
    end if;
    raise exception using errcode = '40001', message = 'case already resolved';
  end if;
  if exists (select 1 from nestscout_private.service_case_resolutions r where r.resolution_key = p_key) then
    raise exception using errcode = '22023', message = 'resolution key conflict';
  end if;
  if (v_case.kind = 'dispute' and p_outcome not in ('accepted', 'revision_requested'))
    or (v_case.kind = 'aftercare' and p_outcome not in ('resolved', 'declined'))
    or (p_refund_minor > 0 and v_case.kind <> 'aftercare')
    or (p_adjustment_minor > 0 and not (v_case.kind = 'dispute' and p_outcome = 'accepted'))
    or (p_refund_minor > 0 and p_outcome <> 'resolved') then
    raise exception using errcode = '22023', message = 'invalid resolution';
  end if;
  if v_case.escalated_at is not null and not nestscout_private.is_senior_operator(v_actor) then
    raise exception using errcode = '42501', message = 'senior operator required';
  end if;
  select * into v_claim from nestscout_private.service_case_claims k where k.case_id = p_case_id for update;
  if found and v_claim.operator_id <> v_actor and v_claim.lease_expires_at > clock_timestamp() then
    raise exception using errcode = '40001', message = 'case claimed';
  end if;
  if p_refund_minor > 0 or p_adjustment_minor > 0 then
    select * into v_policy from nestscout_private.operator_finance_policy;
    if not v_policy.enabled then
      raise exception using errcode = '42501', message = 'finance authority not enabled';
    end if;
    if p_refund_minor > 0 and v_policy.max_case_refund_minor is not null and p_refund_minor > v_policy.max_case_refund_minor then
      raise exception using errcode = '22023', message = 'refund above authority';
    end if;
  end if;
  if v_case.kind = 'dispute' then
    if v_job.stage <> 'submitted' then
      raise exception using errcode = '22023', message = 'invalid transition';
    end if;
    if p_adjustment_minor > 0 then
      v_agreed := coalesce(
        (select c.new_amount_minor from public.service_scope_changes c where c.job_id = v_job.id and c.decision = 'approved' order by c.sequence desc limit 1),
        (select q.amount_minor from public.service_quotes q where q.id = v_job.quote_id and q.request_id = v_job.request_id));
      if p_adjustment_minor >= v_agreed then
        raise exception using errcode = '22023', message = 'adjustment exceeds agreed price';
      end if;
    end if;
    if p_adjustment_minor > 0 then
      insert into nestscout_private.service_job_adjustments (job_id, case_id, reduction_minor) values (v_job.id, p_case_id, p_adjustment_minor);
    end if;
    update public.service_jobs set stage = case p_outcome when 'accepted' then 'completed' else 'working' end, version = version + 1
      where id = v_job.id returning * into v_job;
    insert into public.service_job_events (job_id, actor_id, event, version) values (v_job.id, v_actor, p_outcome, v_job.version);
  end if;
  if p_refund_minor > 0 then
    select * into v_intent from public.service_deposit_intents i
      where i.request_id = v_job.request_id and i.confirmed_at is not null and i.status = 'paid' order by i.confirmed_at desc limit 1;
    if not found then
      raise exception using errcode = '22023', message = 'no verified funds';
    end if;
    if p_refund_minor > nestscout_private.intent_total_collected_minor(v_intent.id) - nestscout_private.intent_committed_refund_minor(v_intent.id) then
      raise exception using errcode = '22023', message = 'refund exceeds collected funds';
    end if;
    v_refund := nestscout_private.request_booking_refund(v_intent.id, null, p_refund_minor, 'case_resolution', 'case:' || p_case_id::text);
    update nestscout_private.service_refunds set requested_by = v_actor, note = left(v_note, 500) where id = v_refund;
    insert into nestscout_private.service_case_events (case_id, actor_id, event, detail)
      values (p_case_id, v_actor, 'refund_requested', jsonb_build_object('refund_id', v_refund, 'amount_minor', p_refund_minor));
  end if;
  insert into nestscout_private.service_case_resolutions (case_id, resolved_by, outcome, note, resolution_key, refund_minor, adjustment_minor, refund_id)
    values (p_case_id, v_actor, p_outcome, v_note, p_key, p_refund_minor, p_adjustment_minor, v_refund);
  if p_adjustment_minor > 0 then
    insert into nestscout_private.service_case_events (case_id, actor_id, event, detail)
      values (p_case_id, v_actor, 'adjustment_recorded', jsonb_build_object('reduction_minor', p_adjustment_minor));
  end if;
  insert into nestscout_private.service_case_events (case_id, actor_id, event, detail)
    values (p_case_id, v_actor, 'resolved', jsonb_build_object('outcome', p_outcome, 'refund_minor', p_refund_minor, 'adjustment_minor', p_adjustment_minor));
  delete from nestscout_private.service_case_claims where case_id = p_case_id;
  v_title := 'Yêu cầu của bạn đã được xem xét';
  v_body := case p_outcome
    when 'accepted' then 'Bộ phận hỗ trợ đã xem xét khiếu nại và ghi nhận công việc đã hoàn thành.'
    when 'revision_requested' then 'Bộ phận hỗ trợ đã xem xét khiếu nại và yêu cầu thợ chỉnh sửa lại công việc.'
    when 'resolved' then 'Yêu cầu bảo hành đã được ghi nhận là đã xử lý.'
    else 'Yêu cầu bảo hành chưa được chấp nhận. Ghi chú xử lý đã được lưu lại.' end;
  if p_adjustment_minor > 0 then
    v_body := v_body || ' Giá thanh toán đã được điều chỉnh giảm; số tiền còn lại chỉ được ghi nhận khi có xác nhận từ nhà cung cấp thanh toán.';
  end if;
  if p_refund_minor > 0 then
    v_body := v_body || ' Một yêu cầu hoàn tiền đã được ghi nhận; đây chưa phải xác nhận đã hoàn tiền.';
  end if;
  insert into public.notifications (recipient_id, kind, request_id, title, body)
    select v_case.opened_by, 'case_resolved', v_job.request_id, v_title, v_body;
  if v_case.kind = 'dispute' then
    insert into public.notifications (recipient_id, kind, request_id, title, body)
      select v_job.worker_id, 'case_resolved', v_job.request_id, 'Khiếu nại về công việc đã được xem xét', v_body;
  end if;
  return jsonb_build_object('case_id', p_case_id, 'outcome', p_outcome, 'job_stage', v_job.stage, 'duplicate', false,
    'refund_id', v_refund, 'adjustment_minor', p_adjustment_minor);
end;
$$;
revoke all on function nestscout_private.operator_resolve_service_case(uuid, text, text, uuid, bigint, bigint) from public, anon, authenticated;
grant execute on function nestscout_private.operator_resolve_service_case(uuid, text, text, uuid, bigint, bigint) to authenticated;
create function public.operator_resolve_service_case(
  p_case_id uuid, p_outcome text, p_note text, p_key uuid, p_refund_minor bigint default 0, p_adjustment_minor bigint default 0)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.operator_resolve_service_case(p_case_id, p_outcome, p_note, p_key, p_refund_minor, p_adjustment_minor); $$;
revoke all on function public.operator_resolve_service_case(uuid, text, text, uuid, bigint, bigint) from public, anon, authenticated;
grant execute on function public.operator_resolve_service_case(uuid, text, text, uuid, bigint, bigint) to authenticated;

drop function public.operator_open_service_cases();
drop function nestscout_private.operator_open_service_cases();
create function nestscout_private.operator_open_service_cases()
returns table (case_id uuid, job_id uuid, kind text, reason text, job_stage text, opened_at timestamptz, escalated_at timestamptz,
  claimed_by_me boolean, claimed_by_other boolean, claim_expires_at timestamptz)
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
    select c.id, c.job_id, c.kind, c.reason, j.stage, c.created_at, c.escalated_at,
      coalesce(k.operator_id = auth.uid() and k.lease_expires_at > clock_timestamp(), false),
      coalesce(k.operator_id <> auth.uid() and k.lease_expires_at > clock_timestamp(), false),
      case when k.lease_expires_at > clock_timestamp() then k.lease_expires_at end
    from public.service_cases c
    join public.service_jobs j on j.id = c.job_id
    left join nestscout_private.service_case_claims k on k.case_id = c.id
    where not exists (select 1 from nestscout_private.service_case_resolutions r where r.case_id = c.id)
    order by c.created_at, c.id
    limit 200;
end;
$$;
revoke all on function nestscout_private.operator_open_service_cases() from public, anon, authenticated;
grant execute on function nestscout_private.operator_open_service_cases() to authenticated;
create function public.operator_open_service_cases()
returns table (case_id uuid, job_id uuid, kind text, reason text, job_stage text, opened_at timestamptz, escalated_at timestamptz,
  claimed_by_me boolean, claimed_by_other boolean, claim_expires_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.operator_open_service_cases(); $$;
revoke all on function public.operator_open_service_cases() from public, anon, authenticated;
grant execute on function public.operator_open_service_cases() to authenticated;

create function nestscout_private.operator_case_audit(p_case_id uuid)
returns table (event text, actor_id uuid, detail jsonb, created_at timestamptz)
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
    select e.event, e.actor_id, e.detail, e.created_at from nestscout_private.service_case_events e
    where e.case_id = p_case_id order by e.id;
end;
$$;
revoke all on function nestscout_private.operator_case_audit(uuid) from public, anon, authenticated;
grant execute on function nestscout_private.operator_case_audit(uuid) to authenticated;
create function public.operator_case_audit(p_case_id uuid)
returns table (event text, actor_id uuid, detail jsonb, created_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from nestscout_private.operator_case_audit(p_case_id); $$;
revoke all on function public.operator_case_audit(uuid) from public, anon, authenticated;
grant execute on function public.operator_case_audit(uuid) to authenticated;
