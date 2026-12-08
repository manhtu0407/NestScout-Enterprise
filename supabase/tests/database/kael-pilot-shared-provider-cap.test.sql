begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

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
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.headers', '{"x-kael-lease":"meter:2"}', true);
  insert into public.kael_conversations (id,owner_id,mode) values(v_conversation,v_actor,'client');
  insert into public.kael_runs (id,conversation_id,owner_id,request_id,status)
    values(v_run,v_conversation,v_actor,gen_random_uuid(),'running');
  insert into nestscout_private.kael_durable_runs(run_id,owner_id,conversation_id,mode,epoch,holder,lease_expires_at)
    values(v_run,v_actor,v_conversation,'client',1,'meter',clock_timestamp()+interval '5 minutes');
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
  update nestscout_private.kael_pilot_budgets set cap_micro_usd=350000 where id=v_pilot;
  if public.kael_native_model_attempt(v_actor,v_pilot,v_run,v_fallback,'reserve','deepseek-flash','fallback',24) is distinct from true
    then raise exception 'Fallback did not reserve after capacity became available'; end if;
  if not exists (select from nestscout_private.kael_pilot_budgets where id=v_pilot and native_models_used=2
    and native_vision_used=1 and search_attempts_used=1 and native_charged_micro_usd>314000)
    then raise exception 'An unsettled attempt lost its reservation'; end if;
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
  update nestscout_private.kael_pilot_budgets set search_max_attempts=3 where id=v_pilot;
  update nestscout_private.kael_pilot_search_attempts set followups=1 where run_id=v_run;
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'follow') is distinct from false
    then raise exception 'A follow-up exceeded the authorized search count'; end if;
  update nestscout_private.kael_pilot_budgets set search_max_attempts=4 where id=v_pilot;
  update nestscout_private.kael_pilot_budgets set cap_micro_usd=10000 where id=v_pilot;
  if public.kael_pilot_search(v_actor,v_pilot,v_run,'follow') is distinct from false
    then raise exception 'A follow-up exceeded the shared provider cap'; end if;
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

select lives_ok('select pg_temp.check_search_followups()', 'A run may follow its search at most twice within the shared authorized budget');
select * from finish();
rollback;
