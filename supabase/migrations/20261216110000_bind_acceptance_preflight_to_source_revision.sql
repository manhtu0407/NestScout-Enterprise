drop function if exists nestscout_private.consume_acceptance_preflight(uuid[], integer, integer, bigint);

create function nestscout_private.consume_acceptance_preflight(p_source_sha text, p_actors uuid[], p_max_calls integer, p_search_max_attempts integer, p_cap_micro_usd bigint)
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
      and a.head_sha = p_source_sha
      and a.actors @> p_actors and a.max_calls >= p_max_calls
      and a.search_max_attempts >= p_search_max_attempts and a.cap_micro_usd >= p_cap_micro_usd
    order by a.passed_at desc limit 1 for update skip locked;
  if v_id is null then
    raise exception using errcode = '42501', message = 'acceptance preflight required';
  end if;
  update nestscout_private.kael_acceptance_preflights set consumed_at = clock_timestamp() where id = v_id;
end;
$$;
revoke all on function nestscout_private.consume_acceptance_preflight(text, uuid[], integer, integer, bigint) from public, anon, authenticated, service_role;

create or replace function nestscout_private.require_acceptance_preflight_for_window()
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
    and new.source_sha = old.source_sha
    and new.search_attempts_used >= old.search_attempts_used and new.native_models_used >= old.native_models_used
    and new.native_vision_used >= old.native_vision_used
    and new.expires_at <= old.expires_at and new.max_calls <= old.max_calls and new.search_max_attempts <= old.search_max_attempts
    and new.cap_micro_usd <= old.cap_micro_usd and new.native_model_limit <= old.native_model_limit
    and new.native_vision_limit <= old.native_vision_limit and new.input_rate >= old.input_rate and new.cached_rate >= old.cached_rate
    and new.output_rate >= old.output_rate and new.rates_checked_at = old.rates_checked_at then
    return new;
  end if;
  perform nestscout_private.consume_acceptance_preflight(new.source_sha, new.actors, new.max_calls, new.search_max_attempts, new.cap_micro_usd);
  return new;
end;
$$;
revoke all on function nestscout_private.require_acceptance_preflight_for_window() from public, anon, authenticated, service_role;
