create function nestscout_private.kael_edge_start_leased_run(p_actor uuid, p_pilot uuid, p_request_id uuid,
  p_conversation_id uuid, p_mode text, p_user_text text, p_holder text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_server_actor(p_actor);
  v_started jsonb;
begin
  if p_holder is null or p_holder !~ '^edge-[a-f0-9-]{36}$' then
    return jsonb_build_object('status','invalid');
  end if;
  if not exists (select 1 from nestscout_private.kael_pilot_budgets b where b.id=p_pilot
    and b.stack_id='hosted-canary:enrnsldktcgccgsqewqv' and b.enabled and not b.halted
    and b.native_model_limit>0 and b.expires_at>clock_timestamp() and v_actor=any(b.actors)) then
    return jsonb_build_object('status','unavailable');
  end if;
  if not nestscout_private.has_consent(v_actor,'ai_sharing') then
    return jsonb_build_object('status','consent_required');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kael:' || v_actor::text, 0));
  update public.kael_runs r set status='interrupted',finished_at=clock_timestamp(),error_code='stale'
    from nestscout_private.kael_durable_runs d
    where d.run_id=r.id and r.owner_id=v_actor and r.status='running'
      and d.holder ~ '^edge-[a-f0-9-]{36}$' and d.journal_state='purged' and d.lease_expires_at<=clock_timestamp();
  v_started := nestscout_private.kael_durable_start_run(v_actor,p_request_id,p_conversation_id,p_mode,p_user_text,p_holder,120);
  if v_started->>'status'='started' then
    update nestscout_private.kael_durable_runs set journal_state='purged',journal_purged_at=clock_timestamp()
      where run_id=(v_started->>'run_id')::uuid;
    return v_started || jsonb_build_object('runtime','edge_wasm');
  end if;
  return v_started;
end;
$$;

create function public.kael_edge_start_leased_run(p_actor uuid, p_pilot uuid, p_request_id uuid,
  p_conversation_id uuid, p_mode text, p_user_text text, p_holder text)
returns jsonb language sql security invoker set search_path = ''
as $$ select nestscout_private.kael_edge_start_leased_run(p_actor,p_pilot,p_request_id,p_conversation_id,p_mode,p_user_text,p_holder); $$;

revoke all on function nestscout_private.kael_edge_start_leased_run(uuid,uuid,uuid,uuid,text,text,text) from public, anon, authenticated, service_role;
revoke all on function public.kael_edge_start_leased_run(uuid,uuid,uuid,uuid,text,text,text) from public, anon, authenticated, service_role;
grant execute on function nestscout_private.kael_edge_start_leased_run(uuid,uuid,uuid,uuid,text,text,text) to service_role;
grant execute on function public.kael_edge_start_leased_run(uuid,uuid,uuid,uuid,text,text,text) to service_role;
