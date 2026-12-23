begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

insert into auth.users (id,aud,role) values ('10000000-0000-4000-8000-000000006301','authenticated','authenticated');

create function pg_temp.check_shared_provider_cap()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000006301';
  v_conversation uuid := gen_random_uuid();
  v_run uuid := gen_random_uuid();
  v_search_run uuid := gen_random_uuid();
  v_pilot uuid := gen_random_uuid();
  v_call uuid := gen_random_uuid();
begin
  insert into public.kael_conversations (id, owner_id, mode) values (v_conversation, v_actor, 'client');
  insert into public.kael_runs (id, conversation_id, owner_id, request_id, status, finished_at) values
    (v_run, v_conversation, v_actor, gen_random_uuid(), 'completed', clock_timestamp()),
    (v_search_run, v_conversation, v_actor, gen_random_uuid(), 'completed', clock_timestamp());
  insert into nestscout_private.kael_pilot_budgets
    (id, actors, expires_at, cap_micro_usd, max_calls, input_rate, cached_rate, output_rate, rate_source, rates_checked_at, source_sha, stack_id, search_max_attempts)
  values (v_pilot, array[v_actor], clock_timestamp()+interval '3 minutes', 5500, 2, 1, 1, 1,
    'https://api-docs.deepseek.com/quick_start/pricing/', clock_timestamp(), repeat('a',40), 'hosted-canary:enrnsldktcgccgsqewqv', 2);
  insert into nestscout_private.kael_pilot_calls (id,pilot_id,run_id,actor_id,thinking,status,reserved_micro_usd)
    values (v_call,v_pilot,v_run,v_actor,false,'reserved',5000);
  begin
    insert into nestscout_private.kael_pilot_search_attempts(run_id,pilot_id,actor_id) values(v_search_run,v_pilot,v_actor);
    raise exception 'Search could exceed text reservations';
  exception when check_violation then
    if sqlerrm <> 'Kael shared provider budget exhausted' then raise; end if;
  end;
  update nestscout_private.kael_pilot_calls set status='settled', estimated_micro_usd=100, finished_at=clock_timestamp() where id=v_call;
  insert into nestscout_private.kael_pilot_search_attempts (run_id,pilot_id,actor_id) values(v_search_run,v_pilot,v_actor);
  update nestscout_private.kael_pilot_budgets set search_attempts_used=1 where id=v_pilot;
  delete from nestscout_private.kael_pilot_search_attempts where run_id=v_search_run;
  begin
    insert into nestscout_private.kael_pilot_calls (id,pilot_id,run_id,actor_id,thinking,status,reserved_micro_usd)
      values(gen_random_uuid(),v_pilot,v_run,v_actor,false,'reserved',401);
    raise exception 'Text could exceed consumed Search reservations after trace removal';
  exception when check_violation then
    if sqlerrm <> 'Kael shared provider budget exhausted' then raise; end if;
  end;
end
$test$;

select lives_ok('select pg_temp.check_shared_provider_cap()', 'Text and Search cannot overrun the shared cap in either order');

select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000006301","role":"authenticated"}', true);
select public.set_consent('ai_sharing', true, '2026-11-09');

create function pg_temp.check_native_provider_cap()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000006301';
  v_conversation uuid := gen_random_uuid();
  v_run uuid := gen_random_uuid();
  v_pilot uuid := gen_random_uuid();
  v_attempt uuid := gen_random_uuid();
  v_fallback uuid := gen_random_uuid();
  v_rescue uuid := gen_random_uuid();
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.headers', '{"x-kael-lease":"meter:2"}', true);
  insert into public.kael_conversations (id,owner_id,mode) values(v_conversation,v_actor,'client');
  insert into public.kael_runs (id,conversation_id,owner_id,request_id,status)
    values(v_run,v_conversation,v_actor,gen_random_uuid(),'running');
  insert into nestscout_private.kael_durable_runs(run_id,owner_id,conversation_id,mode,epoch,holder,lease_expires_at)
    values(v_run,v_actor,v_conversation,'client',1,'meter',clock_timestamp()+interval '5 minutes');
  insert into nestscout_private.kael_acceptance_preflights (head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
    values (repeat('a',40),array[v_actor],200,40,1000000,'[{"name":"fixture","status":"PASS"}]'::jsonb);
  insert into nestscout_private.kael_pilot_budgets
    (id,enabled,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,
      rates_checked_at,source_sha,stack_id,search_max_attempts,native_model_limit,native_vision_limit)
    values(v_pilot,true,array[v_actor],clock_timestamp()+interval '5 minutes',318000,1,0.3,0.01,1.2,
      'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('a',40),
      'hosted-canary:enrnsldktcgccgsqewqv',1,3,1);
  if public.kael_native_model_attempt(v_actor,v_pilot,v_run,v_attempt,'reserve','deepseek-flash','review',24) is distinct from false
    then raise exception 'A stale lease reserved a model'; end if;
  perform set_config('request.headers', '{"x-kael-lease":"meter:1"}', true);
  if public.kael_native_model_attempt(v_actor,v_pilot,v_run,v_attempt,'reserve','deepseek-flash','review',24,p_vision=>true) is distinct from true
    or public.kael_native_model_attempt(v_actor,v_pilot,v_run,v_attempt,'reserve','deepseek-flash','review',24) is distinct from false
    then raise exception 'Native reservation or replay did not fail closed'; end if;
  begin
    perform public.kael_pilot_search(v_actor,v_pilot,v_run,'reserve');
    raise exception 'Native reservation did not fence Search';
  exception when check_violation then
    if sqlerrm <> 'Kael shared provider budget exhausted' then raise; end if;
  end;
  if public.kael_native_model_attempt(v_actor,v_pilot,v_run,v_attempt,'settle',
      p_served_model=>'deepseek-flash',p_input=>20,p_output=>10) is distinct from true
    or public.kael_native_model_attempt(v_actor,v_pilot,v_run,v_attempt,'settle',
      p_served_model=>'deepseek-flash',p_input=>20,p_output=>10) is distinct from false
    then raise exception 'Settlement was not unique'; end if;
  if public.kael_native_model_attempt(v_actor,v_pilot,v_run,v_fallback,'reserve','deepseek-flash','fallback',24,p_vision=>true) is distinct from false
    then raise exception 'Vision attempt count was refunded'; end if;
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'reserve') is distinct from true
    or public.kael_native_model_attempt(v_actor,v_pilot,v_run,v_fallback,'reserve','deepseek-flash','fallback',24) is distinct from false
    then raise exception 'Search did not fence the next model attempt'; end if;
  insert into nestscout_private.kael_acceptance_preflights (head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
    values (repeat('a',40),array[v_actor],200,40,1000000,'[{"name":"fixture","status":"PASS"}]'::jsonb);
  update nestscout_private.kael_pilot_budgets set cap_micro_usd=350000 where id=v_pilot;
  if public.kael_native_model_attempt(v_actor,v_pilot,v_run,v_fallback,'reserve','deepseek-flash','fallback',24) is distinct from true
    then raise exception 'Fallback did not reserve after capacity became available'; end if;
  if not exists (select from nestscout_private.kael_pilot_budgets where id=v_pilot and native_models_used=2
    and native_vision_used=1 and search_attempts_used=1 and native_charged_micro_usd>314000)
    then raise exception 'An unsettled attempt lost its reservation'; end if;
  insert into nestscout_private.kael_acceptance_preflights (head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
    values (repeat('a',40),array[v_actor],200,40,1000000,'[{"name":"fixture","status":"PASS"}]'::jsonb);
  update nestscout_private.kael_pilot_budgets set cap_micro_usd=410000,native_model_limit=5 where id=v_pilot;
  if public.kael_native_model_attempt(v_actor,v_pilot,v_run,v_rescue,'reserve','claude-haiku-5-5','fallback',4096) is distinct from true
    or public.kael_native_model_attempt(v_actor,v_pilot,v_run,v_rescue,'settle',p_served_model=>'claude-haiku-5-5',p_input=>20000,p_output=>300) is distinct from true
    or public.kael_native_model_attempt(v_actor,v_pilot,v_run,gen_random_uuid(),'reserve','claude-haiku-5-5','fallback',24) is distinct from false
    then raise exception 'A run did not get exactly one bounded rescue'; end if;
end
$test$;

select lives_ok('select pg_temp.check_native_provider_cap()', 'Native review, fallback and Search share a leased cap and retain failed attempts');

create function pg_temp.check_edge_lease_replay()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000006301';
  v_pilot uuid := gen_random_uuid();
  v_request uuid := gen_random_uuid();
  v_holder text := 'edge-' || gen_random_uuid()::text;
  v_start jsonb;
  v_replay jsonb;
begin
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  insert into nestscout_private.kael_acceptance_preflights (head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
    values (repeat('a',40),array[v_actor],200,40,1000000,'[{"name":"fixture","status":"PASS"}]'::jsonb);
  insert into nestscout_private.kael_pilot_budgets (id,enabled,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,
    rate_source,rates_checked_at,source_sha,stack_id,native_model_limit)
  values (v_pilot,true,array[v_actor],clock_timestamp()+interval '10 minutes',500000,1,0.3,0.006,1.2,
    'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('a',40),'hosted-canary:enrnsldktcgccgsqewqv',2);
  v_start := public.kael_edge_start_leased_run(v_actor,v_pilot,v_request,null,'client','Tôi cần kiểm tra vòi nước.',v_holder);
  if v_start->>'status' is distinct from 'started' or v_start->>'runtime' is distinct from 'edge_wasm'
    then raise exception 'Edge admission failed'; end if;
  if not exists(select 1 from nestscout_private.kael_durable_runs d where d.run_id=(v_start->>'run_id')::uuid
    and d.journal_state='purged' and d.holder=v_holder) then raise exception 'Edge ownership not persisted'; end if;
  update nestscout_private.kael_durable_runs set lease_expires_at=clock_timestamp()-interval '1 second'
    where run_id=(v_start->>'run_id')::uuid;
  v_replay := public.kael_edge_start_leased_run(v_actor,v_pilot,v_request,null,'client','Tôi cần kiểm tra vòi nước.','edge-'||gen_random_uuid());
  if v_replay->>'status' is distinct from 'replay' or v_replay->>'run_status' is distinct from 'interrupted'
    or v_replay->>'run_id' is distinct from v_start->>'run_id' then raise exception 'Interrupted replay failed'; end if;
end;
$test$;

select lives_ok('select pg_temp.check_edge_lease_replay()', 'Edge retries replay an interrupted run without re-admission');

create function pg_temp.check_search_followups()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000006301';
  v_other uuid := '10000000-0000-4000-8000-000000006302';
  v_conversation uuid := gen_random_uuid();
  v_run uuid := gen_random_uuid();
  v_pilot uuid := gen_random_uuid();
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.headers', '{"x-kael-lease":"follow:1"}', true);
  insert into public.kael_conversations (id,owner_id,mode) values(v_conversation,v_actor,'client');
  insert into public.kael_runs (id,conversation_id,owner_id,request_id,status)
    values(v_run,v_conversation,v_actor,gen_random_uuid(),'running');
  insert into nestscout_private.kael_durable_runs(run_id,owner_id,conversation_id,mode,epoch,holder,lease_expires_at)
    values(v_run,v_actor,v_conversation,'client',1,'follow',clock_timestamp()+interval '5 minutes');
  insert into nestscout_private.kael_acceptance_preflights (head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
    values (repeat('a',40),array[v_actor],200,40,1000000,'[{"name":"fixture","status":"PASS"}]'::jsonb);
  insert into nestscout_private.kael_pilot_budgets
    (id,enabled,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,
      rates_checked_at,source_sha,stack_id,search_max_attempts)
    values(v_pilot,true,array[v_actor],clock_timestamp()+interval '5 minutes',100000,1,0.3,0.01,1.2,
      'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('a',40),
      'hosted-canary:enrnsldktcgccgsqewqv',4);
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'follow') is distinct from false
    then raise exception 'A follow-up searched before any first search'; end if;
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'reserve') is distinct from true
    or public.kael_pilot_search(v_actor,v_pilot,v_run,'reserve') is distinct from false
    or public.kael_pilot_search(v_actor,v_pilot,v_run,'follow') is distinct from false
    then raise exception 'A follow-up overlapped an unfinished search'; end if;
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'complete','ok','search-first') is distinct from true
    or public.kael_pilot_search(v_actor,v_pilot,v_run,'follow') is distinct from true
    or public.kael_pilot_search(v_actor,v_pilot,v_run,'follow') is distinct from false
    then raise exception 'A completed search could not be followed once'; end if;
  if not exists (select from nestscout_private.kael_pilot_search_attempts where run_id=v_run and followup_open and outcome='ok' and provider_request_id='search-first')
    then raise exception 'An open follow-up lost the first search'; end if;
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'complete','network') is distinct from true
    then raise exception 'A failed follow-up was not recorded'; end if;
  if not exists (select from nestscout_private.kael_pilot_search_attempts where run_id=v_run and not followup_open and outcome='ok' and provider_request_id='search-first')
    then raise exception 'A failed follow-up discarded the first search'; end if;
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'follow') is distinct from true
    or public.kael_pilot_search(v_actor,v_pilot,v_run,'complete','ok','search-third') is distinct from true
    then raise exception 'A failed follow-up could not be retried'; end if;
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'follow') is distinct from false
    then raise exception 'A third follow-up was admitted'; end if;
  if not exists (select from nestscout_private.kael_pilot_search_attempts where run_id=v_run and followups=2
      and outcome='ok' and provider_request_id='search-third')
    or not exists (select from nestscout_private.kael_pilot_budgets where id=v_pilot and search_attempts_used=3)
    then raise exception 'Follow-ups were not metered on the shared budget'; end if;
  if public.kael_technical_search(v_actor,v_run,'reserve',1,v_pilot) is distinct from true
    or public.kael_technical_search(v_actor,v_run,'complete',1,null,'ok','technical-1') is distinct from false
    or public.kael_technical_search(v_actor,v_run,'complete',1,v_pilot,'ok','technical-1') is distinct from true
    or public.kael_technical_search(v_actor,v_run,'reserve',2,v_pilot) is distinct from false
    then raise exception 'A technical search round was decided wrongly'; end if;
  if not exists (select from nestscout_private.kael_pilot_budgets where id=v_pilot and search_attempts_used=4)
    then raise exception 'Technical searches escaped the shared pilot allowance'; end if;
  update nestscout_private.kael_pilot_budgets set search_max_attempts=4 where id=v_pilot;
  update nestscout_private.kael_pilot_search_attempts set followups=1 where run_id=v_run;
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'follow') is distinct from false
    then raise exception 'A follow-up exceeded the authorized search count'; end if;
  insert into nestscout_private.kael_acceptance_preflights (head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
    values (repeat('a',40),array[v_actor],200,40,1000000,'[{"name":"fixture","status":"PASS"}]'::jsonb);
  update nestscout_private.kael_pilot_budgets set search_max_attempts=5 where id=v_pilot;
  update nestscout_private.kael_pilot_budgets set cap_micro_usd=10000 where id=v_pilot;
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'follow') is distinct from false
    then raise exception 'A follow-up exceeded the shared provider cap'; end if;
  insert into nestscout_private.kael_acceptance_preflights (head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
    values (repeat('a',40),array[v_actor],200,40,1000000,'[{"name":"fixture","status":"PASS"}]'::jsonb);
  update nestscout_private.kael_pilot_budgets set cap_micro_usd=100000 where id=v_pilot;
  begin
    perform public.kael_pilot_search(v_other,v_pilot,v_run,'follow');
    raise exception 'Another actor followed a search';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.headers', '{"x-kael-lease":"follow:2"}', true);
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'follow') is distinct from false
    then raise exception 'A stale lease followed a search'; end if;
  perform set_config('request.headers', '{"x-kael-lease":"follow:1"}', true);
  update nestscout_private.kael_pilot_budgets set halted=true where id=v_pilot;
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'follow') is distinct from false
    then raise exception 'A halted pilot followed a search'; end if;
end
$test$;

create function pg_temp.check_acceptance_preflight_gate()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000006311';
  v_other uuid := '10000000-0000-4000-8000-000000006312';
  v_pilot uuid := gen_random_uuid();
  v_second uuid := gen_random_uuid();
begin
  begin
    insert into nestscout_private.kael_pilot_budgets
      (id,enabled,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,rates_checked_at,source_sha,stack_id)
    values (v_pilot,true,array[v_actor],clock_timestamp()+interval '3 minutes',100000,80,1,1,1,
      'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('a',40),'hosted-canary:enrnsldktcgccgsqewqv');
    raise exception 'A paid window opened without a preflight';
  exception when insufficient_privilege then
    if sqlerrm <> 'acceptance preflight required' then raise; end if;
  end;
  insert into nestscout_private.kael_acceptance_preflights (head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
    values (repeat('a',40),array[v_actor],80,12,100000,'[{"name":"fixture","status":"PASS"}]'::jsonb);
  begin
    insert into nestscout_private.kael_pilot_budgets
      (id,enabled,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,rates_checked_at,source_sha,stack_id)
    values (gen_random_uuid(),true,array[v_other],clock_timestamp()+interval '3 minutes',100000,80,1,1,1,
      'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('a',40),'hosted-canary:enrnsldktcgccgsqewqv');
    raise exception 'A preflight covered a different actor';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into nestscout_private.kael_pilot_budgets
      (id,enabled,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,rates_checked_at,source_sha,stack_id)
    values (gen_random_uuid(),true,array[v_actor],clock_timestamp()+interval '3 minutes',100001,80,1,1,1,
      'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('a',40),'hosted-canary:enrnsldktcgccgsqewqv');
    raise exception 'A preflight covered a larger cap';
  exception when insufficient_privilege then null;
  end;
  insert into nestscout_private.kael_pilot_budgets
    (id,enabled,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,rates_checked_at,source_sha,stack_id)
  values (v_pilot,true,array[v_actor],clock_timestamp()+interval '3 minutes',100000,80,1,1,1,
    'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('a',40),'hosted-canary:enrnsldktcgccgsqewqv');
  update nestscout_private.kael_pilot_budgets set cap_micro_usd=50000,max_calls=40 where id=v_pilot;
  begin
    insert into nestscout_private.kael_pilot_budgets
      (id,enabled,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,rates_checked_at,source_sha,stack_id)
    values (v_second,true,array[v_actor],clock_timestamp()+interval '3 minutes',100000,80,1,1,1,
      'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('a',40),'hosted-canary:enrnsldktcgccgsqewqv');
    raise exception 'A preflight opened two windows';
  exception when insufficient_privilege then null;
  end;
  begin
    update nestscout_private.kael_pilot_budgets set cap_micro_usd=100000 where id=v_pilot;
    raise exception 'A window was widened without a preflight';
  exception when insufficient_privilege then null;
  end;
  insert into nestscout_private.kael_pilot_budgets
    (id,enabled,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,rates_checked_at,source_sha,stack_id)
  values (gen_random_uuid(),false,array[v_other],clock_timestamp()+interval '3 minutes',100000,80,1,1,1,
    'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('a',40),'hosted-canary:enrnsldktcgccgsqewqv');
  insert into nestscout_private.kael_pilot_budgets
    (id,enabled,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,rates_checked_at,source_sha,stack_id)
  values (v_second,true,array[v_other],clock_timestamp()+interval '3 minutes',100000,80,1,1,1,
    'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('a',40),'local:other');
  begin
    update nestscout_private.kael_pilot_budgets set stack_id='hosted-canary:enrnsldktcgccgsqewqv' where id=v_second;
    raise exception 'A local window was moved onto the Canary stack without a preflight';
  exception when insufficient_privilege then null;
  end;
  begin
    update nestscout_private.kael_pilot_budgets set native_model_limit=5 where id=v_pilot;
    raise exception 'A native model limit was widened without a preflight';
  exception when insufficient_privilege then null;
  end;
  begin
    update nestscout_private.kael_pilot_budgets set input_rate=0.5,cached_rate=0.5,output_rate=0.5 where id=v_pilot;
    raise exception 'A lower provider rate was accepted without a preflight';
  exception when insufficient_privilege then null;
  end;
  insert into nestscout_private.kael_acceptance_preflights (head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
    values (repeat('c',40),array[v_actor],80,12,100000,'[{"name":"fixture","status":"PASS"}]'::jsonb);
  begin
    insert into nestscout_private.kael_acceptance_preflights (head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
      values (repeat('d',40),array[v_actor],80,12,100000,'[{"name":"fixture","status":"PASS"}]'::jsonb);
    raise exception 'Two unconsumed preflights coexisted';
  exception when unique_violation then null;
  end;
end
$test$;

create function pg_temp.check_preflight_source_binding()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000006301';
  v_window uuid := gen_random_uuid();
begin
  update nestscout_private.kael_acceptance_preflights set consumed_at = clock_timestamp() where consumed_at is null;
  insert into nestscout_private.kael_acceptance_preflights (head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
    values (repeat('a',40),array[v_actor],20,8,100000,'[{"name":"fixture","status":"PASS"}]'::jsonb);
  begin
    insert into nestscout_private.kael_pilot_budgets
      (id,enabled,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,rates_checked_at,source_sha,stack_id)
    values (v_window,true,array[v_actor],clock_timestamp()+interval '3 minutes',100000,20,1,1,1,
      'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('b',40),'hosted-canary:enrnsldktcgccgsqewqv');
    raise exception 'A window built from another revision consumed the preflight';
  exception when insufficient_privilege then null;
  end;
  if not exists (select 1 from nestscout_private.kael_acceptance_preflights where head_sha = repeat('a',40) and consumed_at is null)
    then raise exception 'A rejected window consumed the preflight'; end if;
  insert into nestscout_private.kael_pilot_budgets
    (id,enabled,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,rates_checked_at,source_sha,stack_id)
  values (v_window,false,array[v_actor],clock_timestamp()+interval '3 minutes',100000,20,1,1,1,
    'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('b',40),'hosted-canary:enrnsldktcgccgsqewqv');
  begin
    update nestscout_private.kael_pilot_budgets set enabled = true where id = v_window;
    raise exception 'A window from another revision was enabled by a stale preflight';
  exception when insufficient_privilege then null;
  end;
  update nestscout_private.kael_pilot_budgets set source_sha = repeat('a',40) where id = v_window;
  update nestscout_private.kael_pilot_budgets set enabled = true where id = v_window;
  if not exists (select 1 from nestscout_private.kael_acceptance_preflights where head_sha = repeat('a',40) and consumed_at is not null)
    then raise exception 'The matching window did not consume its preflight'; end if;
  update nestscout_private.kael_pilot_budgets set search_attempts_used = 3, native_models_used = 2, native_vision_used = 1 where id = v_window;
  begin
    update nestscout_private.kael_pilot_budgets set search_attempts_used = 0 where id = v_window;
    raise exception 'An open window had its Search counter reset without a preflight';
  exception when insufficient_privilege then null;
  end;
  begin
    update nestscout_private.kael_pilot_budgets set native_models_used = 0, native_vision_used = 0 where id = v_window;
    raise exception 'An open window had its native counters reset without a preflight';
  exception when insufficient_privilege then null;
  end;
  begin
    update nestscout_private.kael_pilot_budgets set source_sha = repeat('c',40) where id = v_window;
    raise exception 'An open window changed its source revision without a preflight';
  exception when insufficient_privilege then null;
  end;
end
$test$;

create function pg_temp.check_evidence_reviewer_selection()
returns void language plpgsql as $test$
declare
  v_run text := gen_random_uuid()::text;
  v_customer uuid := '10000000-0000-4000-8000-000000006321';
  v_first uuid := '10000000-0000-4000-8000-000000006322';
  v_second uuid := '10000000-0000-4000-8000-000000006323';
  v_wrong uuid := '10000000-0000-4000-8000-000000006324';
begin
  insert into auth.users (id,aud,role,raw_app_meta_data) values
    (v_customer,'authenticated','authenticated',jsonb_build_object('test_role','customer','test_run',v_run)),
    (v_first,'authenticated','authenticated',jsonb_build_object('test_role','worker','test_run',v_run)),
    (v_second,'authenticated','authenticated',jsonb_build_object('test_role','worker','test_run',v_run)),
    (v_wrong,'authenticated','authenticated',jsonb_build_object('test_role','worker','test_run',gen_random_uuid()::text));
  insert into public.worker_access_grants (user_id) values (v_first),(v_second),(v_wrong);
  insert into nestscout_private.worker_dispatch_eligibility (user_id,basis,active) values
    (v_first,'local_fixture',true),(v_second,'local_fixture',true),(v_wrong,'local_fixture',true);
  insert into public.worker_public_profiles (worker_id,display_name,trade,area,experience_years,about,skills,service_ids,accepting_jobs) values
    (v_first,'Worker One','Plumbing','Quận 1',3,'Plumbing work',array['Plumbing'],array['water'],true),
    (v_second,'Worker Two','Plumbing','Quận 1',3,'Plumbing work',array['Plumbing'],array['water','aircon'],true),
    (v_wrong,'Worker Three','Plumbing','Quận 1',3,'Plumbing work',array['Plumbing'],array['water'],true);
  if nestscout_private.kael_evidence_reviewer(v_customer,'water',null,null,null) is distinct from v_first
    then raise exception 'The first eligible Worker was not selected'; end if;
  if nestscout_private.kael_evidence_reviewer(v_customer,'water',null,null,v_first) is distinct from v_second
    then raise exception 'The replacement Worker was not selected after exclusion'; end if;
  if nestscout_private.kael_evidence_reviewer(v_customer,'aircon',null,null,null) is distinct from v_second
    then raise exception 'A Worker without the service was selected'; end if;
  if nestscout_private.kael_evidence_reviewer(v_customer,'electric',null,null,null) is not null
    then raise exception 'A service nobody covers selected a Worker'; end if;
  update public.worker_public_profiles set accepting_jobs=false where worker_id=v_first;
  if nestscout_private.kael_evidence_reviewer(v_customer,'water',null,null,null) is distinct from v_second
    then raise exception 'A Worker not accepting jobs was selected'; end if;
  update public.worker_public_profiles set accepting_jobs=false where worker_id=v_second;
  if nestscout_private.kael_evidence_reviewer(v_customer,'water',null,null,null) is not null
    then raise exception 'A Worker from another test run was selected'; end if;
end
$test$;

select lives_ok('select pg_temp.check_search_followups()', 'A run may follow its search at most twice within the shared authorized budget');
select lives_ok('select pg_temp.check_acceptance_preflight_gate()', 'A Canary paid window opens only against one fresh preflight covering its actors and limits');
select lives_ok('select pg_temp.check_preflight_source_binding()', 'A preflight opens only a window built from the revision it attested');
select lives_ok('select pg_temp.check_evidence_reviewer_selection()', 'Evidence reviewer selection honors service, eligibility, availability, test run and exclusion');
select * from finish();
rollback;
