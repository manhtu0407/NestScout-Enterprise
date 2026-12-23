create function nestscout_private.kael_served_model_ok(p_model text, p_served text)
returns boolean language sql immutable set search_path = ''
as $$
  select coalesce(case p_model
    when 'deepseek-flash' then p_served in ('deepseek-flash', 'DeepSeek-V4.1-Flash-1214')
    when 'claude-haiku-5-5' then p_served = 'claude-haiku-5-5'
    else false end, false);
$$;
revoke all on function nestscout_private.kael_served_model_ok(text, text) from public, anon, authenticated, service_role;

alter table nestscout_private.kael_pilot_calls drop constraint kael_pilot_calls_served_model_check;
alter table nestscout_private.kael_pilot_calls add constraint kael_pilot_calls_served_model_check
  check (served_model in ('deepseek-flash', 'DeepSeek-V4.1-Flash-1017', 'DeepSeek-V4.1-Flash-1214'));

alter table nestscout_private.kael_account_model_attempts drop constraint kael_account_model_attempts_model_check;
alter table nestscout_private.kael_account_model_attempts add constraint kael_account_model_attempts_model_check
  check (model = 'deepseek-flash' or (model = 'claude-haiku-5-5' and purpose = 'fallback'));
create unique index kael_account_model_attempts_one_rescue on nestscout_private.kael_account_model_attempts(run_id)
  where model = 'claude-haiku-5-5';
create unique index kael_native_model_attempts_one_rescue on nestscout_private.kael_native_model_attempts(run_id)
  where model = 'claude-haiku-5-5' and purpose = 'fallback' and not vision;

create or replace function nestscout_private.kael_pilot_charge(p_pilot uuid, p_actor uuid, p_run uuid, p_call uuid, p_action text,
  p_thinking boolean, p_model text, p_input integer, p_cached integer, p_output integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  b nestscout_private.kael_pilot_effective_budget;
  c nestscout_private.kael_pilot_calls;
  used bigint;
  calls integer;
  tokens bigint;
  reservation bigint;
  actual bigint;
begin
  if auth.role() is distinct from 'service_role' then raise insufficient_privilege; end if;
  perform nestscout_private.kael_server_actor(p_actor);
  perform 1 from nestscout_private.kael_pilot_budgets where id = p_pilot for update;
  select * into b from nestscout_private.kael_pilot_effective_budget where id = p_pilot;
  if not found or p_actor is null or not (p_actor = any(b.actors)) then return jsonb_build_object('ok', false, 'reason', 'unauthorized'); end if;
  if not exists (select 1 from public.kael_runs where id = p_run and owner_id = p_actor) then
    return jsonb_build_object('ok', false, 'reason', 'run_mismatch');
  end if;
  select * into c from nestscout_private.kael_pilot_calls where id = p_call;
  if p_action = 'reserve' then
    if c.id is not null then return jsonb_build_object('ok', false, 'reason', 'duplicate'); end if;
    if not b.enabled or b.halted or b.expires_at <= clock_timestamp() or b.rates_checked_at > clock_timestamp()
      or b.rates_checked_at < clock_timestamp() - interval '24 hours'
      or not exists (select 1 from public.kael_runs where id = p_run and status = 'running') then
      return jsonb_build_object('ok', false, 'reason', 'disabled_expired_or_halted');
    end if;
    if exists (select 1 from nestscout_private.kael_pilot_renewals where pilot_id = p_pilot)
      and (current_setting('request.headers', true)::jsonb->>'x-kael-pilot-generation') is distinct from to_json(b.authorized_at)#>>'{}' then
      return jsonb_build_object('ok', false, 'reason', 'edge_authorization_mismatch');
    end if;
    if p_model is distinct from 'deepseek-flash' or p_thinking is null then
      return jsonb_build_object('ok', false, 'reason', 'model_not_authorized');
    end if;
    if exists (select 1 from nestscout_private.kael_pilot_calls where pilot_id = b.id and status <> 'settled') then
      return jsonb_build_object('ok', false, 'reason', 'unreconciled_call');
    end if;
    select count(*), coalesce(sum(estimated_micro_usd), 0), coalesce(sum(input_tokens::bigint + output_tokens), 0)
      into calls, used, tokens from nestscout_private.kael_pilot_calls where pilot_id = b.id;
    reservation := ceil(1048576 * b.input_rate + 4096 * b.output_rate);
    if calls >= b.max_calls or used + reservation > b.cap_micro_usd or tokens + 1052672 > 2000000
      or (select count(*) from nestscout_private.kael_pilot_calls where run_id = p_run) >= 3 then
      return jsonb_build_object('ok', false, 'reason', 'budget_exhausted');
    end if;
    insert into nestscout_private.kael_pilot_calls (id, pilot_id, run_id, actor_id, thinking, status, reserved_micro_usd)
      values (p_call, p_pilot, p_run, p_actor, p_thinking, 'reserved', reservation);
    return jsonb_build_object('ok', true, 'reserved_micro_usd', reservation);
  end if;
  if c.id is null or c.pilot_id <> b.id or c.run_id <> p_run or c.actor_id <> p_actor then
    return jsonb_build_object('ok', false, 'reason', 'reservation_mismatch');
  end if;
  if p_action = 'uncertain' then
    update nestscout_private.kael_pilot_budgets set halted = true where id = b.id;
    update nestscout_private.kael_pilot_calls set status = 'uncertain', finished_at = clock_timestamp()
      where id = p_call and status = 'reserved';
    return jsonb_build_object('ok', false, 'reason', 'accounting_acknowledgement_uncertain');
  end if;
  if c.status <> 'reserved' then return jsonb_build_object('ok', false, 'reason', 'reservation_mismatch'); end if;
  if p_action = 'settle' and nestscout_private.kael_served_model_ok('deepseek-flash', p_model)
    and p_input between 0 and 1048576 and p_cached between 0 and p_input and p_output between 0 and 4096 then
    actual := ceil((p_input - p_cached) * b.input_rate + p_cached * b.cached_rate + p_output * b.output_rate);
    if actual <= c.reserved_micro_usd then
      update nestscout_private.kael_pilot_calls set status = 'settled', estimated_micro_usd = actual,
        served_model = p_model, input_tokens = p_input, cached_tokens = p_cached, output_tokens = p_output, finished_at = clock_timestamp()
        where id = p_call;
      return jsonb_build_object('ok', true, 'estimated_micro_usd', actual);
    end if;
  end if;
  update nestscout_private.kael_pilot_calls set status = 'uncertain', finished_at = clock_timestamp() where id = p_call;
  update nestscout_private.kael_pilot_budgets set halted = true where id = b.id;
  return jsonb_build_object('ok', false, 'reason', 'usage_or_identity_uncertain');
end;
$$;

create or replace function nestscout_private.kael_native_model_attempt(p_actor uuid,p_pilot uuid,p_run_id uuid,p_attempt uuid,p_action text,
  p_model text default null,p_purpose text default null,p_max_output integer default null,
  p_served_model text default null,p_input integer default null,p_output integer default null,p_vision boolean default false)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_budget nestscout_private.kael_pilot_budgets;
  v_attempt nestscout_private.kael_native_model_attempts;
  v_cap bigint;
  v_reserved bigint;
  v_actual bigint;
  v_in_rate numeric;
  v_out_rate numeric;
begin
  if not nestscout_private.kael_lease_ok(p_run_id)
    or not exists (select 1 from public.kael_runs r join nestscout_private.kael_durable_runs d on d.run_id=r.id
      where r.id=p_run_id and r.owner_id=v_actor and d.owner_id=v_actor and r.status='running' and d.lease_expires_at>clock_timestamp()) then
    return false;
  end if;
  select * into v_budget from nestscout_private.kael_pilot_budgets b where b.id=p_pilot for update;
  if not found or v_budget.stack_id <> 'hosted-canary:enrnsldktcgccgsqewqv'
    or v_budget.native_model_limit < 1 or not v_actor = any(v_budget.actors) then return false; end if;

  if p_action='reserve' then
    if not v_budget.enabled or v_budget.halted or v_budget.expires_at<=clock_timestamp()
      or v_budget.rates_checked_at not between clock_timestamp()-interval '24 hours' and clock_timestamp()
      or v_budget.native_models_used>=v_budget.native_model_limit or not nestscout_private.has_consent(v_actor,'ai_sharing')
      or p_vision is null or (p_vision and v_budget.native_vision_used>=v_budget.native_vision_limit)
      or p_attempt is null or p_model is null or p_model not in ('deepseek-flash','claude-haiku-5-5')
      or p_purpose is null or p_purpose not in ('generation','review','fallback')
      or p_max_output is null or p_max_output not between 1 and 4096
      or (p_model='claude-haiku-5-5' and p_purpose='fallback' and not p_vision
        and exists(select 1 from nestscout_private.kael_native_model_attempts a where a.run_id=p_run_id
          and a.model='claude-haiku-5-5' and a.purpose='fallback' and not a.vision))
      or exists(select 1 from nestscout_private.kael_pilot_calls where pilot_id=p_pilot) then return false; end if;
    select cap_micro_usd into v_cap from nestscout_private.kael_pilot_effective_budget where id=p_pilot;
    v_in_rate := case when p_model='deepseek-flash' then greatest(v_budget.input_rate,0.3) else 1.10 end;
    v_out_rate := case when p_model='deepseek-flash' then greatest(v_budget.output_rate,1.2) else 2.75 end;
    v_reserved := ceil(case when p_model='claude-haiku-5-5' and p_purpose='fallback' and not p_vision then 60000 else 1048576 end * v_in_rate
      + p_max_output * v_out_rate);
    if v_cap is null or v_budget.native_charged_micro_usd + v_reserved + 5000::bigint*v_budget.search_attempts_used > v_cap then
      return false;
    end if;
    insert into nestscout_private.kael_native_model_attempts
      (id,pilot_id,actor_id,run_id,purpose,model,vision,max_output,reserved_micro_usd)
      values(p_attempt,p_pilot,v_actor,p_run_id,p_purpose,p_model,p_vision,p_max_output,v_reserved)
      on conflict (id) do nothing;
    if not found then return false; end if;
    update nestscout_private.kael_pilot_budgets
      set native_models_used=native_models_used+1,native_charged_micro_usd=native_charged_micro_usd+v_reserved,
        native_vision_used=native_vision_used+p_vision::integer where id=p_pilot;
    return true;
  end if;

  if p_action is distinct from 'settle' then return false; end if;
  select * into v_attempt from nestscout_private.kael_native_model_attempts a
    where a.id=p_attempt and a.pilot_id=p_pilot and a.actor_id=v_actor and a.run_id=p_run_id for update;
  if not found or v_attempt.usage_accounted_at is not null or p_input is null or p_input not between 1 and 1048576
    or p_output is null or p_output not between 1 and v_attempt.max_output or p_served_model is null
    or not nestscout_private.kael_served_model_ok(v_attempt.model,p_served_model) then return false; end if;
  v_in_rate := case when v_attempt.model='deepseek-flash' then greatest(v_budget.input_rate,0.3) else 1.10 end;
  v_out_rate := case when v_attempt.model='deepseek-flash' then greatest(v_budget.output_rate,1.2) else 2.75 end;
  v_actual := ceil(p_input*v_in_rate + p_output*v_out_rate);
  if v_actual > v_attempt.reserved_micro_usd then return false; end if;
  update nestscout_private.kael_native_model_attempts set usage_accounted_at=clock_timestamp(),reported_cost_micro_usd=v_actual where id=p_attempt;
  update nestscout_private.kael_pilot_budgets
    set native_charged_micro_usd=native_charged_micro_usd-(v_attempt.reserved_micro_usd-v_actual) where id=p_pilot;
  return true;
end;
$$;

create or replace function nestscout_private.kael_account_model_attempt(p_actor uuid, p_run_id uuid, p_attempt uuid, p_action text,
  p_model text default null, p_purpose text default null, p_input_bound integer default null, p_max_output integer default null,
  p_served_model text default null, p_input integer default null, p_output integer default null)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_policy nestscout_private.kael_intelligence_policy;
  v_attempt nestscout_private.kael_account_model_attempts;
  v_month date := nestscout_private.kael_quota_month(clock_timestamp());
  v_usage nestscout_private.kael_account_token_usage;
  v_reserved integer;
begin
  if not nestscout_private.kael_lease_ok(p_run_id)
    or not exists (select 1 from public.kael_runs r join nestscout_private.kael_durable_runs d on d.run_id=r.id
      where r.id=p_run_id and r.owner_id=v_actor and d.owner_id=v_actor and r.status='running' and d.lease_expires_at>clock_timestamp()) then
    return 'denied';
  end if;
  select * into v_policy from nestscout_private.kael_intelligence_policy where id;
  if not found or not v_policy.enabled then return 'denied'; end if;

  if p_action='reserve' then
    if p_attempt is null or p_model is null or p_model not in ('deepseek-flash','claude-haiku-5-5')
      or p_purpose is null or p_purpose not in ('generation','review','fallback')
      or (p_model='claude-haiku-5-5' and (p_purpose<>'fallback' or exists(select 1 from nestscout_private.kael_account_model_attempts a
        where a.run_id=p_run_id and a.model='claude-haiku-5-5')))
      or p_max_output is null or p_max_output not between 1 and 4096
      or p_input_bound is null or p_input_bound not between 1 and 60000
      or not nestscout_private.has_consent(v_actor,'ai_sharing') then
      return 'denied';
    end if;
    v_reserved := p_input_bound + p_max_output;
    insert into nestscout_private.kael_account_token_usage (actor_id, month) values (v_actor, v_month)
      on conflict (actor_id, month) do nothing;
    select * into v_usage from nestscout_private.kael_account_token_usage
      where actor_id=v_actor and month=v_month for update;
    if v_usage.charged_tokens + v_reserved > v_policy.monthly_token_limit then
      return 'quota_exhausted';
    end if;
    insert into nestscout_private.kael_account_model_attempts (id,actor_id,run_id,month,purpose,model,max_output,reserved_tokens)
      values (p_attempt,v_actor,p_run_id,v_month,p_purpose,p_model,p_max_output,v_reserved)
      on conflict (id) do nothing;
    if not found then return 'denied'; end if;
    update nestscout_private.kael_account_token_usage set charged_tokens=charged_tokens+v_reserved
      where actor_id=v_actor and month=v_month;
    return 'reserved';
  end if;

  if p_action is distinct from 'settle' then return 'denied'; end if;
  select * into v_attempt from nestscout_private.kael_account_model_attempts a
    where a.id=p_attempt and a.actor_id=v_actor and a.run_id=p_run_id for update;
  if not found or v_attempt.usage_accounted_at is not null
    or p_input is null or p_input not between 1 and 1048576
    or p_output is null or p_output not between 0 and v_attempt.max_output
    or p_served_model is null or not nestscout_private.kael_served_model_ok(v_attempt.model,p_served_model) then
    return 'denied';
  end if;
  perform 1 from nestscout_private.kael_account_token_usage
    where actor_id=v_actor and month=v_attempt.month for update;
  update nestscout_private.kael_account_model_attempts set usage_accounted_at=clock_timestamp(),actual_tokens=p_input+p_output
    where id=p_attempt;
  update nestscout_private.kael_account_token_usage
    set charged_tokens=charged_tokens-v_attempt.reserved_tokens+p_input+p_output
    where actor_id=v_actor and month=v_attempt.month;
  return 'settled';
end;
$$;
