create function nestscout_private.kael_enforce_shared_provider_cap()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_search_count integer;
  v_cap bigint;
  v_text_spend bigint;
begin
  select b.search_attempts_used into v_search_count
    from nestscout_private.kael_pilot_budgets b
    where b.id = new.pilot_id and b.stack_id = 'hosted-canary:enrnsldktcgccgsqewqv' for update;
  if not found then return new; end if;
  select b.cap_micro_usd into v_cap from nestscout_private.kael_pilot_effective_budget b
    where b.id = new.pilot_id;
  select coalesce(sum(coalesce(c.estimated_micro_usd, c.reserved_micro_usd)), 0)
    into v_text_spend from nestscout_private.kael_pilot_calls c where c.pilot_id = new.pilot_id;
  if tg_table_name = 'kael_pilot_search_attempts' then
    v_search_count := v_search_count + 1;
  end if;
  if v_cap is null or v_text_spend + 5000::bigint * v_search_count > v_cap then
    raise exception using errcode = '23514', message = 'Kael shared provider budget exhausted';
  end if;
  return new;
end;
$$;

revoke all on function nestscout_private.kael_enforce_shared_provider_cap()
  from public, anon, authenticated, service_role;

create trigger kael_text_reservation_shared_cap
  after insert on nestscout_private.kael_pilot_calls
  for each row execute function nestscout_private.kael_enforce_shared_provider_cap();

create trigger kael_search_reservation_shared_cap
  after insert on nestscout_private.kael_pilot_search_attempts
  for each row execute function nestscout_private.kael_enforce_shared_provider_cap();
