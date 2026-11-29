begin;
create extension if not exists pgtap with schema extensions;
select plan(1);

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
select * from finish();
rollback;
