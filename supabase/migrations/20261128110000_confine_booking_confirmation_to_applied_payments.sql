create function nestscout_private.intent_applied_minor(p_intent_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.amount_minor), 0)::bigint from nestscout_private.payment_evidence e
  where e.intent_id = p_intent_id and e.kind = 'payment_received' and e.purpose = 'deposit'
    and e.disposition in ('applied', 'excess');
$$;
revoke all on function nestscout_private.intent_applied_minor(uuid) from public, anon, authenticated;

create or replace function nestscout_private.record_deposit_payment_evidence(
  p_provider text, p_event_id text, p_payload_hash text, p_kind text, p_purpose text, p_contract_id text, p_merchant_id text,
  p_reference uuid, p_amount_minor bigint, p_currency text, p_occurred_at timestamptz, p_sandbox boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing nestscout_private.payment_evidence%rowtype;
  v_intent public.service_deposit_intents%rowtype;
  v_hold public.service_booking_holds%rowtype;
  v_request public.service_requests%rowtype;
  v_evidence uuid;
  v_disposition text;
  v_before bigint;
  v_total bigint;
  v_excess bigint;
  v_open boolean;
  v_error text;
begin
  perform nestscout_private.require_service_role();
  if p_provider is null or p_event_id is null or p_payload_hash is null or p_payload_hash !~ '^[0-9a-f]{64}$'
    or p_kind not in ('payment_received', 'payment_failed') or p_purpose is distinct from 'deposit'
    or p_contract_id is null or p_merchant_id is null or p_reference is null or p_amount_minor is null or p_amount_minor <= 0
    or p_currency is distinct from 'VND' or p_occurred_at is null or p_sandbox is null
    or char_length(p_provider) not between 1 and 60 or char_length(p_event_id) not between 1 and 200
    or char_length(p_contract_id) not between 1 and 120 or char_length(p_merchant_id) not between 1 and 120 then
    raise exception using errcode = '22023', message = 'invalid payment evidence';
  end if;
  select * into v_intent from public.service_deposit_intents i where i.reference = p_reference;
  if found then
    perform 1 from public.service_requests r where r.id = v_intent.request_id for update;
  end if;
  select * into v_existing from nestscout_private.payment_evidence e where e.provider = p_provider and e.provider_event_id = p_event_id;
  if found then
    if v_existing.payload_hash <> p_payload_hash then
      raise exception using errcode = '40001', message = 'evidence event conflict';
    end if;
    return nestscout_private.payment_evidence_result(v_existing.id, true);
  end if;
  if v_intent.id is null then
    insert into nestscout_private.payment_evidence (provider, provider_event_id, payload_hash, kind, purpose, processor_contract_id,
      merchant_id, reference, amount_minor, currency, occurred_at, sandbox, intent_id, disposition)
      values (p_provider, p_event_id, p_payload_hash, p_kind, p_purpose, p_contract_id, p_merchant_id, p_reference, p_amount_minor,
        p_currency, p_occurred_at, p_sandbox, null, 'unmatched')
      on conflict (provider, provider_event_id) do nothing returning id into v_evidence;
    if v_evidence is null then
      select * into v_existing from nestscout_private.payment_evidence e where e.provider = p_provider and e.provider_event_id = p_event_id;
      if v_existing.payload_hash <> p_payload_hash then
        raise exception using errcode = '40001', message = 'evidence event conflict';
      end if;
      return nestscout_private.payment_evidence_result(v_existing.id, true);
    end if;
    return nestscout_private.payment_evidence_result(v_evidence, false);
  end if;
  select * into v_request from public.service_requests r where r.id = v_intent.request_id;
  select * into v_intent from public.service_deposit_intents i where i.id = v_intent.id for update;
  select * into v_hold from public.service_booking_holds h where h.id = v_intent.hold_id for update;
  if v_hold.state = 'held' and v_hold.expires_at <= clock_timestamp() then
    update public.service_booking_holds set state = 'expired', resolved_at = clock_timestamp() where id = v_hold.id;
    select * into v_hold from public.service_booking_holds h where h.id = v_hold.id;
    select * into v_intent from public.service_deposit_intents i where i.id = v_intent.id;
  end if;
  v_before := nestscout_private.intent_applied_minor(v_intent.id);
  v_open := v_intent.status in ('awaiting_payment', 'paid') and v_intent.confirmed_at is null
    and v_hold.state = 'held' and v_hold.expires_at > clock_timestamp() and v_request.cancelled_at is null
    and not exists (select 1 from public.service_jobs j where j.request_id = v_intent.request_id);
  if p_contract_id <> v_intent.processor_contract_id or p_merchant_id <> v_intent.merchant_id
    or p_currency <> v_intent.currency or p_sandbox <> v_intent.sandbox then
    v_disposition := 'mismatch';
  elsif p_kind = 'payment_failed' then
    v_disposition := 'failure_recorded';
  elsif v_intent.status = 'awaiting_provider' then
    v_disposition := 'unconsented';
  elsif v_open and v_before >= v_intent.amount_minor then
    v_disposition := 'excess';
  elsif v_open then
    v_disposition := 'applied';
  elsif v_intent.status = 'paid' and v_intent.confirmed_at is not null then
    v_disposition := 'excess';
  else
    v_disposition := 'late';
  end if;
  insert into nestscout_private.payment_evidence (provider, provider_event_id, payload_hash, kind, purpose, processor_contract_id,
    merchant_id, reference, amount_minor, currency, occurred_at, sandbox, intent_id, disposition)
    values (p_provider, p_event_id, p_payload_hash, p_kind, p_purpose, p_contract_id, p_merchant_id, p_reference, p_amount_minor,
      p_currency, p_occurred_at, p_sandbox, v_intent.id, v_disposition)
    returning id into v_evidence;
  if v_disposition = 'applied' then
    v_total := v_before + p_amount_minor;
    if v_total >= v_intent.amount_minor then
      update public.service_deposit_intents set status = 'paid' where id = v_intent.id;
      begin
        perform nestscout_private.confirm_booking_for_intent(v_intent.id);
      exception when others then
        get stacked diagnostics v_error = message_text;
        update public.service_deposit_intents set confirmation_error = left(sqlstate || ': ' || coalesce(v_error, ''), 200)
          where id = v_intent.id;
      end;
      v_excess := v_total - v_intent.amount_minor;
      if v_excess > 0 then
        perform nestscout_private.request_booking_refund(v_intent.id, v_evidence, v_excess, 'excess_payment', 'evidence:' || v_evidence::text);
      end if;
    end if;
  elsif v_disposition = 'excess' then
    perform nestscout_private.request_booking_refund(v_intent.id, v_evidence, p_amount_minor, 'excess_payment', 'evidence:' || v_evidence::text);
  elsif v_disposition = 'unconsented' then
    perform nestscout_private.request_booking_refund(v_intent.id, v_evidence, p_amount_minor, 'unconsented_payment', 'evidence:' || v_evidence::text);
  elsif v_disposition = 'late' then
    if v_intent.status in ('expired', 'cancelled') then
      update public.service_deposit_intents set status = 'late_received' where id = v_intent.id;
    end if;
    perform nestscout_private.request_booking_refund(v_intent.id, v_evidence, p_amount_minor, 'late_payment', 'evidence:' || v_evidence::text);
  end if;
  return nestscout_private.payment_evidence_result(v_evidence, false);
end;
$$;

CREATE OR REPLACE FUNCTION nestscout_private.confirm_booking_for_intent(p_intent_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_intent public.service_deposit_intents%rowtype;
  v_hold public.service_booking_holds%rowtype;
  v_invite public.service_invitations%rowtype;
  v_job uuid;
begin
  select * into v_intent from public.service_deposit_intents i where i.id = p_intent_id for update;
  if not found or v_intent.status <> 'paid'
    or nestscout_private.intent_applied_minor(v_intent.id) < v_intent.amount_minor then
    raise exception using errcode = '22023', message = 'deposit not verified';
  end if;
  select * into v_hold from public.service_booking_holds h where h.id = v_intent.hold_id for update;
  if v_hold.state <> 'held' or v_hold.expires_at <= clock_timestamp() then
    raise exception using errcode = '40001', message = 'hold unavailable';
  end if;
  select * into v_invite from public.service_invitations i where i.id = v_hold.invitation_id for update;
  if v_invite.state <> 'open' or v_invite.quote_id is distinct from v_hold.quote_id then
    raise exception using errcode = '40001', message = 'invitation unavailable';
  end if;
  if exists (select 1 from public.service_jobs j where j.request_id = v_hold.request_id)
    or exists (select 1 from public.service_requests r where r.id = v_hold.request_id and r.cancelled_at is not null) then
    raise exception using errcode = '40001', message = 'already assigned';
  end if;
  update public.service_booking_holds set state = 'confirmed', resolved_at = clock_timestamp() where id = v_hold.id;
  v_job := nestscout_private.assign_invitation(v_hold.invitation_id, v_hold.worker_id);
  update public.service_deposit_intents set confirmed_at = clock_timestamp(), confirmation_error = null where id = v_intent.id;
  update public.service_invitations set state = 'cancelled', closed_reason = 'superseded'
    where request_id = v_hold.request_id and id <> v_hold.invitation_id and state = 'open';
  return v_job;
end;
$function$;

create or replace function nestscout_private.reconcile_deposit_intent(p_intent_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_intent public.service_deposit_intents%rowtype;
  v_hold public.service_booking_holds%rowtype;
  v_request_id uuid;
  v_collected bigint;
  v_committed bigint;
  v_confirmed boolean;
  v_error text;
  v_actions text[] := '{}';
begin
  perform nestscout_private.require_service_role();
  select i.request_id into v_request_id from public.service_deposit_intents i where i.id = p_intent_id;
  if v_request_id is null then
    raise exception using errcode = '22023', message = 'deposit intent unavailable';
  end if;
  perform 1 from public.service_requests r where r.id = v_request_id for update;
  select * into v_intent from public.service_deposit_intents i where i.id = p_intent_id for update;
  select * into v_hold from public.service_booking_holds h where h.id = v_intent.hold_id for update;
  if v_hold.state = 'held' and v_hold.expires_at <= clock_timestamp() then
    update public.service_booking_holds set state = 'expired', resolved_at = clock_timestamp() where id = v_hold.id;
    v_actions := array_append(v_actions, 'expired_hold');
    select * into v_hold from public.service_booking_holds h where h.id = v_hold.id;
  end if;
  select * into v_intent from public.service_deposit_intents i where i.id = p_intent_id;
  v_collected := nestscout_private.intent_collected_minor(v_intent.id);
  if v_hold.state = 'held' and v_intent.confirmed_at is null and nestscout_private.intent_applied_minor(v_intent.id) >= v_intent.amount_minor then
    if v_intent.status <> 'paid' then
      update public.service_deposit_intents set status = 'paid' where id = v_intent.id;
    end if;
    begin
      perform nestscout_private.confirm_booking_for_intent(v_intent.id);
      v_actions := array_append(v_actions, 'confirmed_booking');
    exception when others then
      get stacked diagnostics v_error = message_text;
      update public.service_deposit_intents set confirmation_error = left(sqlstate || ': ' || coalesce(v_error, ''), 200)
        where id = v_intent.id;
      v_actions := array_append(v_actions, 'confirmation_failed');
    end;
  end if;
  select * into v_intent from public.service_deposit_intents i where i.id = p_intent_id;
  select * into v_hold from public.service_booking_holds h where h.id = v_intent.hold_id;
  v_committed := nestscout_private.intent_committed_refund_minor(v_intent.id);
  if v_hold.state in ('expired', 'released') and v_collected - v_committed > 0 then
    perform nestscout_private.request_booking_refund(v_intent.id, null, v_collected - v_committed,
      'hold_ended_after_payment', 'hold:' || v_hold.id::text);
    v_actions := array_append(v_actions, 'requested_refund');
  end if;
  v_confirmed := v_intent.confirmed_at is not null;
  return jsonb_build_object('intent_id', v_intent.id, 'status', v_intent.status, 'hold_state', v_hold.state,
    'booking_confirmed', v_confirmed, 'collected_minor', v_collected,
    'refund_committed_minor', nestscout_private.intent_committed_refund_minor(v_intent.id), 'actions', to_jsonb(v_actions));
end;
$$;
