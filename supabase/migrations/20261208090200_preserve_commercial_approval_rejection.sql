create or replace function nestscout_private.block_unverified_commercial_execution()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_gate_approval boolean := false;
begin
  if session_user = current_user then
    if tg_table_name = 'service_quotes' and to_jsonb(new)->>'basis' = 'kael_evidence' then
      null;
    elsif tg_table_name = 'service_invitations' and exists (
      select 1 from public.service_quotes q where q.id=(to_jsonb(new)->>'quote_id')::uuid and q.basis='kael_evidence'
    ) then
      null;
    else
      return new;
    end if;
  end if;
  if tg_table_name = 'service_quotes' then
    if (tg_op = 'INSERT' and new.accepted_at is not null)
      or (tg_op = 'UPDATE' and old.accepted_at is null and new.accepted_at is not null) then
      if tg_op = 'UPDATE' and old.basis = 'kael_evidence' and new.basis = old.basis and auth.uid()=new.accepted_by
        and nestscout_private.kael_quote_terms(old)=nestscout_private.kael_quote_terms(new)
        and exists (select 1 from nestscout_private.booking_v3_settings where singleton and not enabled)
        and exists (select 1 from public.service_requests r where r.id=new.request_id and r.owner_id=auth.uid())
        and nestscout_private.kael_quote_attested(old.id,null,true) then
        return new;
      end if;
      raise exception using errcode = '22023', message = 'production pricing unavailable';
    end if;
  elsif tg_table_name = 'service_invitations' then
    if (tg_op = 'INSERT' and new.state = 'accepted')
      or (tg_op = 'UPDATE' and new.state = 'accepted' and old.state is distinct from new.state) then
      if tg_op = 'UPDATE' and old.state='open' and old.worker_id=auth.uid()
        and old.expires_at > clock_timestamp()
        and exists (select 1 from nestscout_private.booking_v3_settings where singleton and not enabled)
        and exists (select 1 from public.service_quotes q join public.service_jobs j on j.request_id=q.request_id
          where q.id=old.quote_id and q.request_id=old.request_id and q.basis='kael_evidence'
            and q.accepted_at is not null and j.worker_id=old.worker_id and j.quote_id=q.id and j.invitation_id=old.id)
        and nestscout_private.kael_quote_attested(old.quote_id,old.worker_id,true) then
        return new;
      end if;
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
      if new.tool in ('service_quote_decision','worker_offer_decision')
        and new.args->>'pricing_basis'='kael_evidence' then
        if nestscout_private.kael_evidence_effect_valid(new.owner_id,new.tool,new.args) then return new; end if;
      end if;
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
