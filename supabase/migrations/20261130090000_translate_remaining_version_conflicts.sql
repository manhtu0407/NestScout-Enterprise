create or replace function public.accept_or_hold_service_invitation(p_invitation_id uuid, p_quote_id uuid, p_quote_version integer, p_key uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.accept_or_hold_service_invitation(p_invitation_id, p_quote_id, p_quote_version, p_key);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;

create or replace function public.consent_to_service_deposit(p_intent_id uuid, p_terms_hash text, p_key uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.consent_to_service_deposit(p_intent_id, p_terms_hash, p_key);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;

create or replace function public.create_booking_hold(p_invitation_id uuid, p_quote_id uuid, p_quote_version integer, p_key uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.create_booking_hold(p_invitation_id, p_quote_id, p_quote_version, p_key);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;

create or replace function public.operator_claim_service_case(p_case_id uuid, p_key uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.operator_claim_service_case(p_case_id, p_key);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;

create or replace function public.operator_clear_safety_stop(p_job_id uuid, p_note text, p_key uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.operator_clear_safety_stop(p_job_id, p_note, p_key);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;

create or replace function public.operator_escalate_service_case(p_case_id uuid, p_note text, p_key uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.operator_escalate_service_case(p_case_id, p_note, p_key);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;

create or replace function public.operator_request_worker_payout(p_settlement_id uuid, p_key uuid, p_note text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.operator_request_worker_payout(p_settlement_id, p_key, p_note);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;

create or replace function public.operator_resolve_service_case(p_case_id uuid, p_outcome text, p_note text, p_key uuid, p_refund_minor bigint default 0, p_adjustment_minor bigint default 0)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.operator_resolve_service_case(p_case_id, p_outcome, p_note, p_key, p_refund_minor, p_adjustment_minor);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;

create or replace function public.operator_terminate_safety_stop(p_job_id uuid, p_note text, p_key uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.operator_terminate_safety_stop(p_job_id, p_note, p_key);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;

create or replace function public.prepare_service_deposit(p_hold_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return nestscout_private.prepare_service_deposit(p_hold_id);
exception when serialization_failure then
  raise sqlstate 'PGRST' using message = nestscout_private.conflict_body(sqlerrm), detail = '{"status":409,"headers":{}}';
end;
$$;
