create function nestscout_private.kael_prior_market_research(p_actor uuid, p_run_id uuid, p_case text, p_units integer)
returns jsonb
language sql security definer set search_path = ''
as $$
  select case
    when not nestscout_private.kael_lease_ok(p_run_id)
      or not nestscout_private.has_consent(p_actor, 'ai_sharing')
      or not exists (
        select from public.kael_runs r
        join nestscout_private.kael_durable_runs d on d.run_id = r.id and d.owner_id = r.owner_id
        where r.id = p_run_id and r.owner_id = nestscout_private.kael_server_actor(p_actor)
          and r.status = 'running' and d.lease_expires_at > clock_timestamp()
      )
    then null
    else coalesce((
      select jsonb_agg(prior.summary order by prior.attempted_at desc)
      from (
        select s.attempted_at, jsonb_build_object(
          'query', s.market_evidence->>'query',
          'kind', s.market_evidence->>'kind',
          'selected_count', jsonb_array_length(s.market_evidence->'selected'),
          'reasons', (
            select coalesce(jsonb_agg(distinct reason.value->>'reason'), '[]'::jsonb)
            from jsonb_array_elements(s.market_evidence->'rejected') reason(value)
          )
        ) summary
        from public.kael_runs current_run
        join public.kael_runs previous_run on previous_run.conversation_id = current_run.conversation_id
          and previous_run.owner_id = current_run.owner_id and previous_run.status = 'completed'
        join nestscout_private.kael_pilot_search_attempts s on s.run_id = previous_run.id and s.actor_id = current_run.owner_id
        where current_run.id = p_run_id and current_run.owner_id = p_actor
          and s.outcome = 'ok' and s.market_evidence->>'case_id' = p_case
          and s.market_evidence->'units' = to_jsonb(p_units)
        order by s.attempted_at desc
        limit 8
      ) prior
    ), '[]'::jsonb)
  end;
$$;

create function public.kael_prior_market_research(p_actor uuid, p_run_id uuid, p_case text, p_units integer)
returns jsonb
language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_prior_market_research(p_actor, p_run_id, p_case, p_units); $$;

revoke all on function nestscout_private.kael_prior_market_research(uuid, uuid, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.kael_prior_market_research(uuid, uuid, text, integer) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.kael_prior_market_research(uuid, uuid, text, integer) to service_role;
grant execute on function public.kael_prior_market_research(uuid, uuid, text, integer) to service_role;
