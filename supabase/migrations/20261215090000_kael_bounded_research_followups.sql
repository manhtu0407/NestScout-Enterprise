alter table nestscout_private.kael_pilot_search_attempts
  add column followups smallint not null default 0 check (followups between 0 and 2);

create or replace function nestscout_private.kael_pilot_search(p_actor uuid, p_pilot uuid, p_run_id uuid, p_action text,
  p_outcome text default null, p_provider_request_id text default null, p_evidence jsonb default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_budget nestscout_private.kael_pilot_budgets;
  v_cap bigint;
  v_text_spend bigint;
begin
  if not nestscout_private.kael_lease_ok(p_run_id)
    or not exists (
      select 1 from public.kael_runs r join nestscout_private.kael_durable_runs d on d.run_id = r.id
      where r.id = p_run_id and r.owner_id = v_actor and r.status = 'running' and d.lease_expires_at > clock_timestamp()
    ) then
    return false;
  end if;

  select * into v_budget from nestscout_private.kael_pilot_budgets where id = p_pilot for update;
  if not found or v_budget.stack_id <> 'hosted-canary:enrnsldktcgccgsqewqv' or not v_actor = any(v_budget.actors) then
    return false;
  end if;

  if p_action in ('reserve', 'follow') then
    if not v_budget.enabled or v_budget.halted or v_budget.expires_at <= clock_timestamp()
      or v_budget.rates_checked_at not between clock_timestamp() - interval '24 hours' and clock_timestamp()
      or not nestscout_private.has_consent(v_actor, 'ai_sharing')
      or v_budget.search_attempts_used >= v_budget.search_max_attempts then
      return false;
    end if;
    if p_action = 'reserve' then
      insert into nestscout_private.kael_pilot_search_attempts(run_id, pilot_id, actor_id)
        values(p_run_id, p_pilot, v_actor) on conflict (run_id) do nothing;
      if not found then return false; end if;
      update nestscout_private.kael_pilot_budgets set search_attempts_used = search_attempts_used + 1 where id = p_pilot;
      return true;
    end if;
    select b.cap_micro_usd into v_cap from nestscout_private.kael_pilot_effective_budget b where b.id = p_pilot;
    select coalesce(sum(coalesce(c.estimated_micro_usd, c.reserved_micro_usd)), 0)
      into v_text_spend from nestscout_private.kael_pilot_calls c where c.pilot_id = p_pilot;
    if v_cap is null or v_budget.native_charged_micro_usd + v_text_spend + 5000::bigint * (v_budget.search_attempts_used + 1) > v_cap then
      return false;
    end if;
    update nestscout_private.kael_pilot_search_attempts
      set followups = followups + 1, outcome = null, provider_request_id = null, market_evidence = null
      where run_id = p_run_id and actor_id = v_actor and pilot_id = p_pilot and outcome is not null and followups < 2;
    if not found then return false; end if;
    update nestscout_private.kael_pilot_budgets set search_attempts_used = search_attempts_used + 1 where id = p_pilot;
    return true;
  end if;
  return nestscout_private.kael_search_attempt_finish(v_actor, p_pilot, p_run_id, p_action, p_outcome, p_provider_request_id, p_evidence);
end;
$$;
