create or replace function nestscout_private.kael_conversation_snapshot(p_mode text, p_conversation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := nestscout_private.kael_actor();
  v_conversation uuid;
  v_busy boolean;
  v_approvals jsonb;
begin
  if p_mode is null or p_mode not in ('client', 'worker') then
    raise exception using errcode = '22023', message = 'invalid mode';
  end if;
  if p_conversation_id is null then
    select c.id into v_conversation from public.kael_conversations c
      where c.owner_id = v_actor and c.mode = p_mode and c.deleted_at is null and c.archived_at is null
      order by c.updated_at desc limit 1;
  else
    select c.id into v_conversation from public.kael_conversations c
      where c.id = p_conversation_id and c.owner_id = v_actor and c.mode = p_mode and c.deleted_at is null;
    if v_conversation is null then
      raise exception using errcode = '22023', message = 'conversation unavailable';
    end if;
  end if;
  select coalesce(jsonb_agg(x.item order by x.created_at), '[]'::jsonb) into v_approvals from (
    select a.created_at, jsonb_build_object('id', a.id, 'task_id', a.task_id, 'tool', a.tool, 'summary', case when a.status = 'consumed' and a.outcome = 'succeeded' then 'đề xuất báo giá' else a.summary end, 'details', a.details,
      'fingerprint', a.fingerprint, 'kind', case when a.status = 'pending' then 'confirm' else 'reconcile' end,
      'expires_at', case when a.status = 'pending' then a.expires_at end) as item
    from nestscout_private.kael_approvals a
    join public.kael_tasks t on t.id = a.task_id and t.owner_id = v_actor
    join public.kael_conversations c on c.id = t.conversation_id and c.owner_id = v_actor
    where a.owner_id = v_actor and c.mode = p_mode
      and ((a.status = 'pending' and t.conversation_id = v_conversation and a.expires_at > clock_timestamp()
          and t.status = 'waiting_for_approval' and t.version = a.task_version)
        or (a.status = 'consumed' and (a.outcome is null or a.outcome = 'uncertain')
          and not nestscout_private.kael_effect_in_flight(a.effect_run_id, null)
          and t.status in ('running', 'paused', 'waiting_for_input', 'cancelled', 'failed'))
        or (p_mode = 'client' and a.tool = 'service_request_submit' and a.status = 'consumed' and a.outcome = 'succeeded'
          and t.conversation_id = v_conversation and t.status = 'completed'
          and t.artifact #>> '{price_offer,kind}' = 'kael_price_proposal'
          and t.artifact #>> '{effect_result,status}' = 'succeeded'
          and t.artifact #>> '{effect_result,resource_kind}' = 'service_request'
          and a.result->>'resource_kind' = 'service_request'
          and a.result->>'resource_id' = t.artifact #>> '{effect_result,resource_id}'
          and exists (
            select 1 from public.service_requests r
            join nestscout_private.kael_pilot_search_attempts p on p.run_id =
              nestscout_private.kael_json_uuid(t.artifact #> '{price_offer,research_run_id}') and p.actor_id = v_actor
            join public.kael_runs research on research.id = p.run_id and research.owner_id = v_actor
              and research.conversation_id = t.conversation_id
            join nestscout_private.kael_pilot_budgets b on b.id = p.pilot_id
              and b.stack_id = 'hosted-canary:enrnsldktcgccgsqewqv' and v_actor = any(b.actors)
            join auth.users customer on customer.id = v_actor and customer.raw_app_meta_data->>'test_role' = 'customer'
              and nullif(customer.raw_app_meta_data->>'test_run', '') is not null
            where r.id = nestscout_private.kael_json_uuid(a.result->'resource_id') and r.owner_id = v_actor
              and r.submission_key = a.id and r.cancelled_at is null
              and p.outcome = 'ok' and p.attempted_at between clock_timestamp() - interval '24 hours' and clock_timestamp()
              and not exists (select 1 from public.service_quotes q where q.request_id = r.id)
          )))
    order by (a.status = 'consumed') desc, a.created_at
    limit 12
  ) x;
  if v_conversation is null then
    return jsonb_build_object('conversation_id', null, 'busy', false, 'messages', '[]'::jsonb, 'tasks', '[]'::jsonb, 'approvals', v_approvals);
  end if;
  v_busy := exists (select 1 from public.kael_runs r where r.conversation_id = v_conversation and r.status = 'running'
    and r.started_at > clock_timestamp() - interval '3 minutes');
  return jsonb_build_object(
    'conversation_id', v_conversation,
    'busy', v_busy,
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'role', m.role, 'content', m.content, 'status', m.status, 'created_at', m.created_at) order by m.seq), '[]'::jsonb)
      from (select * from public.kael_messages x where x.conversation_id = v_conversation and x.owner_id = v_actor order by x.seq desc limit 60) m),
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'kind', t.kind, 'status', t.status, 'version', t.version, 'summary', t.summary)
      order by t.updated_at), '[]'::jsonb)
      from (select * from public.kael_tasks x where x.conversation_id = v_conversation and x.owner_id = v_actor order by x.updated_at desc limit 12) t),
    'approvals', v_approvals
  );
end;
$$;
