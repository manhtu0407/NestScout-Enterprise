alter table nestscout_private.kael_pilot_budgets
  add column native_model_limit integer not null default 0 check (native_model_limit between 0 and 120),
  add column native_models_used integer not null default 0 check (native_models_used between 0 and 120),
  add column native_vision_limit integer not null default 0 check (native_vision_limit between 0 and 15),
  add column native_vision_used integer not null default 0 check (native_vision_used between 0 and 15),
  add column native_charged_micro_usd bigint not null default 0 check (native_charged_micro_usd >= 0),
  drop constraint kael_pilot_budgets_cap_micro_usd_check,
  add constraint kael_pilot_budgets_cap_micro_usd_check check (
    cap_micro_usd between 1 and case when native_model_limit > 0 then 10000000 else 1000000 end
  );

create table nestscout_private.kael_native_model_attempts (
  id uuid primary key,
  pilot_id uuid not null references nestscout_private.kael_pilot_budgets(id),
  actor_id uuid references auth.users(id) on delete set null,
  run_id uuid references public.kael_runs(id) on delete set null,
  purpose text not null check (purpose in ('generation','review','fallback')),
  model text not null check (model in ('deepseek-flash','claude-haiku-5-5')),
  vision boolean not null,
  max_output integer not null check (max_output between 1 and 4096),
  reserved_micro_usd bigint not null check (reserved_micro_usd > 0),
  reported_cost_micro_usd bigint check (reported_cost_micro_usd between 1 and reserved_micro_usd),
  attempted_at timestamptz not null default clock_timestamp(),
  usage_accounted_at timestamptz,
  check ((usage_accounted_at is null) = (reported_cost_micro_usd is null))
);

create index kael_native_model_attempts_campaign on nestscout_private.kael_native_model_attempts(pilot_id);
alter table nestscout_private.kael_native_model_attempts enable row level security;
revoke all on nestscout_private.kael_native_model_attempts from public, anon, authenticated, service_role;

create or replace function nestscout_private.kael_enforce_shared_provider_cap()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  v_budget nestscout_private.kael_pilot_budgets;
  v_search_count integer;
  v_cap bigint;
  v_text_spend bigint;
begin
  select b.* into v_budget from nestscout_private.kael_pilot_budgets b
    where b.id = new.pilot_id and b.stack_id = 'hosted-canary:enrnsldktcgccgsqewqv' for update;
  if not found then return new; end if;
  if tg_table_name = 'kael_pilot_calls' and v_budget.native_model_limit > 0 then
    raise exception using errcode = '23514', message = 'Canary native campaign rejects legacy model reservations';
  end if;
  select b.cap_micro_usd into v_cap from nestscout_private.kael_pilot_effective_budget b where b.id = new.pilot_id;
  select coalesce(sum(coalesce(c.estimated_micro_usd, c.reserved_micro_usd)), 0)
    into v_text_spend from nestscout_private.kael_pilot_calls c where c.pilot_id = new.pilot_id;
  v_search_count := v_budget.search_attempts_used + case when tg_table_name = 'kael_pilot_search_attempts' then 1 else 0 end;
  if v_cap is null or v_budget.native_charged_micro_usd + v_text_spend + 5000::bigint*v_search_count > v_cap then
    raise exception using errcode = '23514', message = 'Kael shared provider budget exhausted';
  end if;
  return new;
end;
$$;

create function nestscout_private.kael_native_model_attempt(p_actor uuid,p_pilot uuid,p_run_id uuid,p_attempt uuid,p_action text,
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
      or exists(select 1 from nestscout_private.kael_pilot_calls where pilot_id=p_pilot) then return false; end if;
    select cap_micro_usd into v_cap from nestscout_private.kael_pilot_effective_budget where id=p_pilot;
    v_in_rate := case when p_model='deepseek-flash' then greatest(v_budget.input_rate,0.3) else 1.10 end;
    v_out_rate := case when p_model='deepseek-flash' then greatest(v_budget.output_rate,1.2) else 2.75 end;
    v_reserved := ceil(1048576 * v_in_rate + p_max_output * v_out_rate);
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
    or (v_attempt.model='deepseek-flash' and p_served_model not in ('deepseek-flash','DeepSeek-V4.1-Flash-1017'))
    or (v_attempt.model='claude-haiku-5-5' and p_served_model<>'claude-haiku-5-5') then return false; end if;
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

create function public.kael_native_model_attempt(p_actor uuid,p_pilot uuid,p_run_id uuid,p_attempt uuid,p_action text,
  p_model text default null,p_purpose text default null,p_max_output integer default null,
  p_served_model text default null,p_input integer default null,p_output integer default null,p_vision boolean default false)
returns boolean language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_native_model_attempt(p_actor,p_pilot,p_run_id,p_attempt,p_action,
  p_model,p_purpose,p_max_output,p_served_model,p_input,p_output,p_vision); $$;
revoke all on function nestscout_private.kael_native_model_attempt(uuid,uuid,uuid,uuid,text,text,text,integer,text,integer,integer,boolean) from public, anon, authenticated, service_role;
revoke all on function public.kael_native_model_attempt(uuid,uuid,uuid,uuid,text,text,text,integer,text,integer,integer,boolean) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.kael_native_model_attempt(uuid,uuid,uuid,uuid,text,text,text,integer,text,integer,integer,boolean) to service_role;
grant execute on function public.kael_native_model_attempt(uuid,uuid,uuid,uuid,text,text,text,integer,text,integer,integer,boolean) to service_role;
