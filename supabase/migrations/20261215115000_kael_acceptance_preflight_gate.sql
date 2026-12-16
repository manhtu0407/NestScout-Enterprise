create table nestscout_private.kael_acceptance_preflights (
  id uuid primary key default gen_random_uuid(),
  head_sha text not null check (head_sha ~ '^[0-9a-f]{40}$'),
  actors uuid[] not null check (cardinality(actors) between 1 and 4),
  max_calls integer not null check (max_calls between 1 and 200),
  search_max_attempts integer not null check (search_max_attempts between 1 and 40),
  cap_micro_usd bigint not null check (cap_micro_usd between 1 and 1000000),
  checks jsonb not null check (jsonb_typeof(checks) = 'array' and jsonb_array_length(checks) > 0),
  passed_at timestamptz not null default clock_timestamp(),
  consumed_at timestamptz
);

create unique index kael_acceptance_preflights_one_open on nestscout_private.kael_acceptance_preflights ((true)) where consumed_at is null;
alter table nestscout_private.kael_acceptance_preflights enable row level security;
revoke all on nestscout_private.kael_acceptance_preflights from public, anon, authenticated, service_role;

create function nestscout_private.consume_acceptance_preflight(p_actors uuid[], p_max_calls integer, p_search_max_attempts integer, p_cap_micro_usd bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select a.id into v_id from nestscout_private.kael_acceptance_preflights a
    where a.consumed_at is null and a.passed_at > clock_timestamp() - interval '60 minutes'
      and a.actors @> p_actors and a.max_calls >= p_max_calls
      and a.search_max_attempts >= p_search_max_attempts and a.cap_micro_usd >= p_cap_micro_usd
    order by a.passed_at desc limit 1 for update skip locked;
  if v_id is null then
    raise exception using errcode = '42501', message = 'acceptance preflight required';
  end if;
  update nestscout_private.kael_acceptance_preflights set consumed_at = clock_timestamp() where id = v_id;
end;
$$;
revoke all on function nestscout_private.consume_acceptance_preflight(uuid[], integer, integer, bigint) from public, anon, authenticated, service_role;

create function nestscout_private.require_acceptance_preflight_for_window()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.stack_id is distinct from 'hosted-canary:enrnsldktcgccgsqewqv' or not new.enabled or new.halted then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.enabled and not old.halted and new.stack_id = old.stack_id and new.actors = old.actors
    and new.expires_at <= old.expires_at and new.max_calls <= old.max_calls and new.search_max_attempts <= old.search_max_attempts
    and new.cap_micro_usd <= old.cap_micro_usd and new.native_model_limit <= old.native_model_limit
    and new.native_vision_limit <= old.native_vision_limit and new.input_rate >= old.input_rate and new.cached_rate >= old.cached_rate
    and new.output_rate >= old.output_rate and new.rates_checked_at = old.rates_checked_at then
    return new;
  end if;
  perform nestscout_private.consume_acceptance_preflight(new.actors, new.max_calls, new.search_max_attempts, new.cap_micro_usd);
  return new;
end;
$$;
revoke all on function nestscout_private.require_acceptance_preflight_for_window() from public, anon, authenticated, service_role;
create trigger kael_pilot_budgets_acceptance_preflight before insert or update on nestscout_private.kael_pilot_budgets
  for each row execute function nestscout_private.require_acceptance_preflight_for_window();
