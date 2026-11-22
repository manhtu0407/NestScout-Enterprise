create function nestscout_private.block_unverified_commercial_execution()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_gate_approval boolean := false;
begin
  if session_user = current_user then
    return new;
  end if;
  if tg_table_name = 'service_quotes' then
    if (tg_op = 'INSERT' and new.accepted_at is not null)
      or (tg_op = 'UPDATE' and old.accepted_at is null and new.accepted_at is not null) then
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    end if;
  elsif tg_table_name = 'service_invitations' then
    if (tg_op = 'INSERT' and new.state = 'accepted')
      or (tg_op = 'UPDATE' and new.state = 'accepted' and old.state is distinct from new.state) then
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    end if;
  elsif tg_table_name = 'service_scope_changes' then
    if (tg_op = 'INSERT' and new.decision in ('pending', 'approved'))
      or (tg_op = 'UPDATE' and new.decision = 'approved' and old.decision is distinct from new.decision) then
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    end if;
  elsif tg_table_name = 'service_booking_holds' then
    if tg_op = 'INSERT' and new.state in ('held', 'confirmed') then
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    elsif tg_op = 'UPDATE' and new.state = 'confirmed' and old.state is distinct from new.state then
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    end if;
  elsif tg_table_name = 'kael_approvals' then
    if tg_op = 'INSERT' then
      v_gate_approval := new.status = 'pending';
    elsif tg_op = 'UPDATE' then
      v_gate_approval := old.status = 'pending' and new.status = 'consumed';
    end if;
    if v_gate_approval
      and ((new.tool = 'service_quote_decision' and new.args ->> 'decision' = 'accepted')
        or (new.tool = 'worker_offer_decision' and new.args ->> 'decision' = 'accept')
        or (new.tool = 'scope_change_decision' and new.args ->> 'decision' = 'approved')) then
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    end if;
    if new.tool = 'scope_change_decision' and v_gate_approval
      and not exists (
        select 1 from public.service_scope_changes s
        where s.id = nestscout_private.kael_json_uuid(new.args -> 'proposal_id')
          and s.basis is not distinct from new.args ->> 'pricing_basis'
      ) then
      raise exception using errcode = '22023', message = 'scope pricing basis changed';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function nestscout_private.block_unverified_commercial_execution() from public, anon, authenticated;

create trigger service_quotes_block_unverified_acceptance
  before insert or update of accepted_at on public.service_quotes
  for each row execute function nestscout_private.block_unverified_commercial_execution();

create trigger service_invitations_block_unverified_acceptance
  before insert or update of state on public.service_invitations
  for each row execute function nestscout_private.block_unverified_commercial_execution();

create trigger service_scope_changes_block_unverified_pricing
  before insert or update of decision on public.service_scope_changes
  for each row execute function nestscout_private.block_unverified_commercial_execution();

create trigger service_booking_holds_block_unverified_creation
  before insert or update of state on public.service_booking_holds
  for each row execute function nestscout_private.block_unverified_commercial_execution();

create trigger kael_approvals_block_unverified_commercial_effects
  before insert or update of status on nestscout_private.kael_approvals
  for each row execute function nestscout_private.block_unverified_commercial_execution();

alter function nestscout_private.kael_effect_target_valid(uuid, text, jsonb)
  rename to kael_effect_target_valid_before_pricing_guard;
revoke all on function nestscout_private.kael_effect_target_valid_before_pricing_guard(uuid, text, jsonb) from public, anon, authenticated;

create function nestscout_private.kael_effect_target_valid(p_actor uuid, p_tool text, p_args jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (p_tool = 'service_quote_decision' and p_args ->> 'decision' = 'accepted')
    or (p_tool = 'worker_offer_decision' and p_args ->> 'decision' = 'accept')
    or (p_tool = 'scope_change_decision' and p_args ->> 'decision' = 'approved') then
    return false;
  end if;
  if p_tool = 'scope_change_decision' and not exists (
    select 1 from public.service_scope_changes s
    where s.id = nestscout_private.kael_json_uuid(p_args -> 'proposal_id')
      and s.basis is not distinct from p_args ->> 'pricing_basis'
  ) then
    return false;
  end if;
  return nestscout_private.kael_effect_target_valid_before_pricing_guard(p_actor, p_tool, p_args);
end;
$$;
revoke all on function nestscout_private.kael_effect_target_valid(uuid, text, jsonb) from public, anon, authenticated;
