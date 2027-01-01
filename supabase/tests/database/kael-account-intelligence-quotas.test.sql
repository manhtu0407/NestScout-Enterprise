begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

insert into auth.users (id,aud,role) values
  ('10000000-0000-4000-8000-000000007401','authenticated','authenticated'),
  ('10000000-0000-4000-8000-000000007402','authenticated','authenticated');
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000007401","role":"authenticated"}', true);
select public.set_consent('ai_sharing', true, '2026-11-09');
select set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000007402","role":"authenticated"}', true);
select public.set_consent('ai_sharing', true, '2026-11-09');

create function pg_temp.leased_run(p_actor uuid, p_conversation uuid)
returns uuid language plpgsql as $test$
declare
  v_run uuid := gen_random_uuid();
begin
  insert into public.kael_conversations (id,owner_id,mode) values (p_conversation,p_actor,'client') on conflict (id) do nothing;
  insert into public.kael_runs (id,conversation_id,owner_id,request_id,status) values (v_run,p_conversation,p_actor,gen_random_uuid(),'running');
  insert into nestscout_private.kael_durable_runs (run_id,owner_id,conversation_id,mode,epoch,holder,lease_expires_at)
    values (v_run,p_actor,p_conversation,'client',1,'meter',clock_timestamp()+interval '5 minutes');
  return v_run;
end
$test$;

select is(
  array[nestscout_private.kael_quota_month('2026-11-30 16:59:59+00'), nestscout_private.kael_quota_month('2026-11-30 17:00:00+00'),
    nestscout_private.kael_quota_month('2026-12-31 17:00:00+00')],
  array['2026-11-01'::date, '2026-12-01'::date, '2027-01-01'::date],
  'Quota months turn over at midnight in Asia/Ho_Chi_Minh');

create function pg_temp.check_disabled_policy()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000007401';
  v_run uuid;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.headers', '{"x-kael-lease":"meter:1"}', true);
  if (select enabled from nestscout_private.kael_intelligence_policy) then raise exception 'Policy starts enabled'; end if;
  if public.kael_edge_start_account_run(v_actor,gen_random_uuid(),null,'client','Máy lạnh không mát.','edge-'||gen_random_uuid())->>'status'
    is distinct from 'unavailable' then raise exception 'Disabled policy admitted a run'; end if;
  v_run := pg_temp.leased_run(v_actor, gen_random_uuid());
  if public.kael_account_model_attempt(v_actor,v_run,gen_random_uuid(),'reserve','deepseek-flash','review',900,64) is distinct from 'denied'
    or public.kael_account_search(v_actor,v_run,'reserve') is distinct from false
    or public.kael_technical_search(v_actor,v_run,'reserve',1) is distinct from false
    then raise exception 'Disabled policy metered a provider call'; end if;
end
$test$;
select lives_ok('select pg_temp.check_disabled_policy()', 'A disabled environment admits no account run, model or Search');

update nestscout_private.kael_intelligence_policy set enabled = true;

create function pg_temp.check_admission()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000007401';
  v_request uuid := gen_random_uuid();
  v_holder text := 'edge-'||gen_random_uuid();
  v_start jsonb;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  if public.kael_edge_start_account_run(v_actor,v_request,null,'client','Máy lạnh không mát.','worker-holder')->>'status'
    is distinct from 'invalid' then raise exception 'A non-edge holder was admitted'; end if;
  v_start := public.kael_edge_start_account_run(v_actor,v_request,null,'client','Máy lạnh không mát.',v_holder);
  if v_start->>'status' is distinct from 'started' or v_start->>'runtime' is distinct from 'edge_wasm'
    or v_start->'quota_exhausted' is distinct from 'false'::jsonb then raise exception 'Account admission failed: %', v_start; end if;
  if not exists (select 1 from nestscout_private.kael_durable_runs where run_id=(v_start->>'run_id')::uuid and journal_state='purged')
    then raise exception 'Account run did not take an edge lease'; end if;
  if public.kael_edge_start_account_run(v_actor,v_request,null,'client','Máy lạnh không mát.','edge-'||gen_random_uuid())->>'status'
    is distinct from 'replay' then raise exception 'A retried request was admitted twice'; end if;
  update nestscout_private.kael_durable_runs set lease_expires_at=clock_timestamp()+interval '5 seconds' where run_id=(v_start->>'run_id')::uuid;
  if public.kael_edge_start_account_run(v_actor,v_request,null,'client','Máy lạnh không mát.',v_holder) is distinct from v_start
    then raise exception 'The same attempt did not get its own late start back'; end if;
  if (select count(*) from public.kael_messages where run_id=(v_start->>'run_id')::uuid)<>1
    or not exists (select 1 from nestscout_private.kael_durable_runs where run_id=(v_start->>'run_id')::uuid and lease_expires_at>clock_timestamp()+interval '100 seconds')
    then raise exception 'A resumed start repeated the message or kept a short lease'; end if;
  update public.kael_runs set status='completed',finished_at=clock_timestamp() where id=(v_start->>'run_id')::uuid;
  if public.kael_edge_start_account_run(v_actor,v_request,null,'client','Máy lạnh không mát.',v_holder)->>'status'
    is distinct from 'replay' then raise exception 'A finished run was started again'; end if;
end
$test$;
select lives_ok('select pg_temp.check_admission()', 'Any consented account is admitted through the existing durable run limits and replays once');

create function pg_temp.check_rate_limits()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000007402';
  v_conversation uuid := gen_random_uuid();
  v_index integer;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  insert into public.kael_conversations (id,owner_id,mode) values (v_conversation,v_actor,'client');
  for v_index in 1..12 loop
    insert into public.kael_runs (conversation_id,owner_id,request_id,status,finished_at)
      values (v_conversation,v_actor,gen_random_uuid(),'completed',clock_timestamp());
  end loop;
  if public.kael_edge_start_account_run(v_actor,gen_random_uuid(),null,'client','Vòi nước rỉ.','edge-'||gen_random_uuid())->>'status'
    is distinct from 'rate_limited' then raise exception 'The per-minute run limit was bypassed'; end if;
  update public.kael_runs set started_at = clock_timestamp() - interval '2 hours' where owner_id = v_actor;
  insert into public.kael_runs (conversation_id,owner_id,request_id,status,finished_at,started_at)
    select v_conversation,v_actor,gen_random_uuid(),'completed',clock_timestamp(),clock_timestamp()-interval '2 hours'
    from generate_series(1,288);
  if public.kael_edge_start_account_run(v_actor,gen_random_uuid(),null,'client','Vòi nước rỉ.','edge-'||gen_random_uuid())->>'status'
    is distinct from 'rate_limited' then raise exception 'The daily run limit was bypassed'; end if;
  if public.kael_edge_start_leased_run(v_actor,gen_random_uuid(),gen_random_uuid(),null,'client','Vòi nước rỉ.','edge-'||gen_random_uuid())->>'status'
    is distinct from 'unavailable' then raise exception 'A Production account reached the Canary pilot route'; end if;
  delete from public.kael_runs where owner_id = v_actor;
end
$test$;
select lives_ok('select pg_temp.check_rate_limits()', 'Account admission inherits 12 runs per minute and 300 per day');

create function pg_temp.check_token_quota()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000007401';
  v_other uuid := '10000000-0000-4000-8000-000000007402';
  v_run uuid;
  v_attempt uuid := gen_random_uuid();
  v_rescue uuid := gen_random_uuid();
  v_month date := nestscout_private.kael_quota_month(clock_timestamp());
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.headers', '{"x-kael-lease":"meter:1"}', true);
  v_run := pg_temp.leased_run(v_actor, gen_random_uuid());
  if public.kael_account_model_attempt(v_actor,v_run,v_attempt,'reserve','deepseek-flash','review',60001,64) is distinct from 'denied'
    or public.kael_account_model_attempt(v_actor,v_run,v_attempt,'reserve','deepseek-pro','review',900,64) is distinct from 'denied'
    or public.kael_account_model_attempt(v_other,v_run,v_attempt,'reserve','deepseek-flash','review',900,64) is distinct from 'denied'
    then raise exception 'An invalid or foreign reservation was accepted'; end if;
  perform set_config('request.headers', '{"x-kael-lease":"meter:2"}', true);
  if public.kael_account_model_attempt(v_actor,v_run,v_attempt,'reserve','deepseek-flash','review',900,64) is distinct from 'denied'
    then raise exception 'A stale lease reserved tokens'; end if;
  perform set_config('request.headers', '{"x-kael-lease":"meter:1"}', true);
  if public.kael_account_model_attempt(v_actor,v_run,v_attempt,'reserve','deepseek-flash','review',900,64) is distinct from 'reserved'
    or public.kael_account_model_attempt(v_actor,v_run,v_attempt,'reserve','deepseek-flash','review',900,64) is distinct from 'denied'
    then raise exception 'Reservation or replay failed'; end if;
  if (select charged_tokens from nestscout_private.kael_account_token_usage where actor_id=v_actor and month=v_month) <> 964
    then raise exception 'The conservative bound was not charged'; end if;
  if public.kael_account_model_attempt(v_actor,v_run,v_attempt,'settle',p_served_model=>'gpt-4o',p_input=>300,p_output=>20) is distinct from 'denied'
    or public.kael_account_model_attempt(v_actor,v_run,v_attempt,'settle',p_served_model=>'DeepSeek-V4.1-Flash-1017',p_input=>300,p_output=>20) is distinct from 'denied'
    or public.kael_account_model_attempt(v_actor,v_run,v_attempt,'settle',p_served_model=>'DeepSeek-V4.1-Flash-1214',p_input=>300,p_output=>20) is distinct from 'settled'
    or public.kael_account_model_attempt(v_actor,v_run,v_attempt,'settle',p_served_model=>'deepseek-flash',p_input=>1,p_output=>1) is distinct from 'denied'
    then raise exception 'Settlement was not exact and unique'; end if;
  if (select charged_tokens from nestscout_private.kael_account_token_usage where actor_id=v_actor and month=v_month) <> 320
    then raise exception 'Actual usage was not settled'; end if;
  perform public.kael_account_model_attempt(v_actor,v_run,gen_random_uuid(),'reserve','deepseek-flash','fallback',900,100);
  if (select charged_tokens from nestscout_private.kael_account_token_usage where actor_id=v_actor and month=v_month) <> 1320
    then raise exception 'An unsettled fallback lost its reservation'; end if;
  if public.kael_account_model_attempt(v_actor,v_run,gen_random_uuid(),'reserve','claude-haiku-5-5','generation',900,100) is distinct from 'denied'
    or public.kael_account_model_attempt(v_actor,v_run,v_rescue,'reserve','claude-haiku-5-5','fallback',900,100) is distinct from 'reserved'
    or public.kael_account_model_attempt(v_actor,v_run,gen_random_uuid(),'reserve','claude-haiku-5-5','fallback',900,100) is distinct from 'denied'
    or public.kael_account_model_attempt(v_actor,v_run,v_rescue,'settle',p_served_model=>'deepseek-flash',p_input=>300,p_output=>20) is distinct from 'denied'
    or public.kael_account_model_attempt(v_actor,v_run,v_rescue,'settle',p_served_model=>'claude-haiku-5-5',p_input=>300,p_output=>20) is distinct from 'settled'
    then raise exception 'Haiku answered more than one refused turn or was charged under another name'; end if;
  update nestscout_private.kael_account_token_usage set charged_tokens = 500000 - 1000 where actor_id=v_actor and month=v_month;
  if public.kael_account_model_attempt(v_actor,v_run,gen_random_uuid(),'reserve','deepseek-flash','generation',901,100) is distinct from 'quota_exhausted'
    then raise exception 'A reservation crossed the monthly quota'; end if;
  if public.kael_account_model_attempt(v_actor,v_run,gen_random_uuid(),'reserve','deepseek-flash','generation',900,100) is distinct from 'reserved'
    then raise exception 'A reservation that exactly fits was refused'; end if;
  if public.kael_account_model_attempt(v_actor,v_run,gen_random_uuid(),'reserve','deepseek-flash','review',1,1) is distinct from 'quota_exhausted'
    then raise exception 'An exhausted month reserved more tokens'; end if;
  if (select charged_tokens from nestscout_private.kael_account_token_usage where actor_id=v_actor and month=v_month) <> 500000
    then raise exception 'A refused reservation was counted'; end if;
  if public.kael_edge_start_account_run(v_actor,gen_random_uuid(),null,'client','Máy lạnh không mát.','edge-'||gen_random_uuid())->'quota_exhausted'
    is distinct from 'true'::jsonb then raise exception 'Admission did not report the exhausted month'; end if;
  insert into nestscout_private.kael_account_token_usage (actor_id,month,charged_tokens) values (v_other,(v_month - interval '1 month')::date,500000);
  v_run := pg_temp.leased_run(v_other, gen_random_uuid());
  if public.kael_account_model_attempt(v_other,v_run,gen_random_uuid(),'reserve','deepseek-flash','review',900,64) is distinct from 'reserved'
    then raise exception 'A previous month or another account consumed this quota'; end if;
end
$test$;
select lives_ok('select pg_temp.check_token_quota()', 'Monthly tokens reserve conservatively, settle once, fail closed and isolate accounts and months');

create function pg_temp.check_search_limit()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000007401';
  v_conversation uuid := gen_random_uuid();
  v_index integer;
  v_run uuid;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.headers', '{"x-kael-lease":"meter:1"}', true);
  v_run := pg_temp.leased_run(v_actor, v_conversation);
  if public.kael_account_search(v_actor,v_run,'reserve') is distinct from true
    or public.kael_account_search(v_actor,v_run,'reserve') is distinct from false
    then raise exception 'A Search reservation replay was charged twice'; end if;
  if public.kael_account_search(v_actor,v_run,'complete','ok','req_1') is distinct from true
    or public.kael_account_search(v_actor,v_run,'complete','ok','req_1') is distinct from false
    then raise exception 'Search completion was not unique'; end if;
  for v_index in 1..3 loop
    update public.kael_runs set status='completed', finished_at=clock_timestamp() where id=v_run;
    v_run := pg_temp.leased_run(v_actor, v_conversation);
    if public.kael_account_search(v_actor,v_run,'reserve') is distinct from (v_index < 3)
      then raise exception 'Search % in one conversation was decided wrongly', v_index + 1; end if;
  end loop;
  update public.kael_runs set status='completed', finished_at=clock_timestamp() where id=v_run;
  if (select count(*) from nestscout_private.kael_pilot_search_attempts s join public.kael_runs r on r.id=s.run_id
      where r.conversation_id=v_conversation) <> 3 then raise exception 'A blocked Search was counted'; end if;
  if exists (select 1 from nestscout_private.kael_pilot_search_attempts s join public.kael_runs r on r.id=s.run_id
      where r.conversation_id=v_conversation and s.pilot_id is not null) then raise exception 'An account Search used a pilot'; end if;
  v_run := pg_temp.leased_run(v_actor, gen_random_uuid());
  if public.kael_account_search('10000000-0000-4000-8000-000000007402',v_run,'reserve') is distinct from false
    or public.kael_account_search(v_actor,v_run,'reserve') is distinct from true
    then raise exception 'A new conversation did not get its own Search allowance'; end if;
  v_conversation := gen_random_uuid();
  v_run := pg_temp.leased_run(v_actor, v_conversation);
  if public.kael_account_search(v_actor,v_run,'follow') is distinct from false
    or public.kael_account_search(v_actor,v_run,'reserve') is distinct from true
    or public.kael_account_search(v_actor,v_run,'follow') is distinct from false
    or public.kael_account_search(v_actor,v_run,'complete','ok','req_a') is distinct from true
    or public.kael_account_search(v_actor,v_run,'follow') is distinct from true
    or public.kael_account_search(v_actor,v_run,'complete','network') is distinct from true
    then raise exception 'An account follow-up was decided wrongly'; end if;
  if not exists (select 1 from nestscout_private.kael_pilot_search_attempts where run_id=v_run and outcome='ok' and provider_request_id='req_a' and not followup_open)
    then raise exception 'A failed account follow-up discarded the first Search'; end if;
  if public.kael_account_search(v_actor,v_run,'follow') is distinct from true
    or public.kael_account_search(v_actor,v_run,'complete','ok','req_c') is distinct from true
    or public.kael_account_search(v_actor,v_run,'follow') is distinct from false
    then raise exception 'Account follow-ups were not bounded at two'; end if;
  update public.kael_runs set status='completed', finished_at=clock_timestamp() where id=v_run;
  v_run := pg_temp.leased_run(v_actor, v_conversation);
  if public.kael_account_search(v_actor,v_run,'reserve') is distinct from false
    then raise exception 'Follow-ups did not use the conversation Search allowance'; end if;
end
$test$;
select lives_ok('select pg_temp.check_search_limit()', 'Each conversation reaches at most three Searches; blocked and replayed attempts are not counted');

create function pg_temp.check_technical_search()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000007401';
  v_conversation uuid := gen_random_uuid();
  v_index integer;
  v_run uuid;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.headers', '{"x-kael-lease":"meter:1"}', true);
  v_run := pg_temp.leased_run(v_actor, v_conversation);
  if public.kael_technical_search(v_actor,v_run,'reserve',2) is distinct from false
    or public.kael_technical_search(v_actor,v_run,'reserve',1) is distinct from true
    or public.kael_technical_search(v_actor,v_run,'reserve',1) is distinct from false
    or public.kael_technical_search(v_actor,v_run,'reserve',2) is distinct from false
    then raise exception 'The second round did not wait for the first'; end if;
  if public.kael_technical_search('10000000-0000-4000-8000-000000007402',v_run,'complete',1,null,'ok','req_t') is distinct from false
    or public.kael_technical_search(v_actor,v_run,'complete',1) is distinct from false
    or public.kael_technical_search(v_actor,v_run,'complete',1,null,'ok','req_t') is distinct from true
    or public.kael_technical_search(v_actor,v_run,'complete',1,null,'ok','req_t') is distinct from false
    or public.kael_technical_search(v_actor,v_run,'reserve',2) is distinct from true
    or public.kael_technical_search(v_actor,v_run,'reserve',3) is distinct from false
    or public.kael_technical_search(v_actor,v_run,'complete',2,null,'network') is distinct from true
    then raise exception 'A technical search round was decided wrongly'; end if;
  if exists (select 1 from nestscout_private.kael_pilot_search_attempts where run_id=v_run)
    or public.kael_account_search(v_actor,v_run,'reserve') is distinct from true
    then raise exception 'A technical search used the price allowance'; end if;
  for v_index in 3..7 loop
    update public.kael_runs set status='completed', finished_at=clock_timestamp() where id=v_run;
    v_run := pg_temp.leased_run(v_actor, v_conversation);
    if public.kael_technical_search(v_actor,v_run,'reserve',1) is distinct from (v_index < 7)
      then raise exception 'Technical search % in one conversation was decided wrongly', v_index; end if;
  end loop;
  update public.kael_runs set status='completed', finished_at=clock_timestamp() where id=v_run;
  if public.kael_technical_search(v_actor,v_run,'reserve',1) is distinct from false then raise exception 'A finished run searched'; end if;
  perform set_config('request.headers', '{"x-kael-lease":"other:1"}', true);
  v_run := pg_temp.leased_run(v_actor, gen_random_uuid());
  if public.kael_technical_search(v_actor,v_run,'reserve',1) is distinct from false then raise exception 'A run leased elsewhere searched'; end if;
end
$test$;
select lives_ok('select pg_temp.check_technical_search()', 'Technical searches have two ordered rounds, their own allowance and one owner');

create function pg_temp.check_consent_revocation()
returns void language plpgsql as $test$
declare
  v_actor uuid := '10000000-0000-4000-8000-000000007402';
  v_run uuid;
begin
  perform set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000007402","role":"authenticated"}', true);
  perform public.set_consent('ai_sharing', false, '2026-11-09');
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.headers', '{"x-kael-lease":"meter:1"}', true);
  v_run := pg_temp.leased_run(v_actor, gen_random_uuid());
  if public.kael_edge_start_account_run(v_actor,gen_random_uuid(),null,'client','Máy lạnh không mát.','edge-'||gen_random_uuid())->>'status'
      is distinct from 'consent_required'
    or public.kael_account_model_attempt(v_actor,v_run,gen_random_uuid(),'reserve','deepseek-flash','review',900,64) is distinct from 'denied'
    or public.kael_account_search(v_actor,v_run,'reserve') is distinct from false
    or public.kael_technical_search(v_actor,v_run,'reserve',1) is distinct from false
    then raise exception 'Revoked AI sharing still reached a provider'; end if;
end
$test$;
select lives_ok('select pg_temp.check_consent_revocation()', 'Revoked AI-sharing consent stops admission, models and Search');

select ok(not has_table_privilege('authenticated','nestscout_private.kael_account_token_usage','select')
  and not has_table_privilege('service_role','nestscout_private.kael_account_token_usage','update')
  and not has_function_privilege('authenticated','public.kael_account_model_attempt(uuid,uuid,uuid,text,text,text,integer,integer,text,integer,integer)','execute')
  and not has_function_privilege('authenticated','public.kael_account_search(uuid,uuid,text,text,text,jsonb)','execute')
  and not has_function_privilege('authenticated','public.kael_technical_search(uuid,uuid,text,integer,uuid,text,text)','execute')
  and not has_table_privilege('service_role','nestscout_private.kael_technical_searches','select')
  and not has_function_privilege('authenticated','public.kael_edge_start_account_run(uuid,uuid,uuid,text,text,text)','execute'),
  'Clients can neither read nor spend account quotas directly');

select ok(has_function_privilege('service_role','public.kael_account_model_attempt(uuid,uuid,uuid,text,text,text,integer,integer,text,integer,integer)','execute')
  and not has_function_privilege('service_role','nestscout_private.kael_edge_begin_run(uuid,uuid,uuid,text,text,text)','execute')
  and not has_function_privilege('service_role','nestscout_private.kael_search_attempt_finish(uuid,uuid,uuid,text,text,text,jsonb)','execute'),
  'Only the reviewed quota entry points are server operations');

select * from finish();
rollback;
