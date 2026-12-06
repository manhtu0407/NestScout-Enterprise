begin;
create extension if not exists pgtap with schema extensions;
select plan(1);

select lives_ok($fixture$
do $body$
declare
  customer uuid := gen_random_uuid();
  worker uuid := gen_random_uuid();
  fixture_run uuid := gen_random_uuid();
  conversation uuid := gen_random_uuid();
  market_run uuid := gen_random_uuid();
  unit_run uuid := gen_random_uuid();
  task_version integer;
  probe_request uuid;
  active_run uuid := gen_random_uuid();
  task uuid := gen_random_uuid();
  approval uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
  pilot uuid := gen_random_uuid();
  source_id text := 'air_conditioning.deep-clean';
  scheduled text := 'Tomorrow morning';
  description text := 'Clean one standard air conditioner';
  scope text := 'Clean one standard air conditioner';
  price bigint := 200000;
  price_fingerprint text := repeat('b', 64);
  source_ref text;
  snapshot jsonb;
  result jsonb;
  urls jsonb := '["https://one.example.com/price","https://two.example.net/price"]';
begin
  assert has_function_privilege('service_role', 'public.kael_issue_evidence_quote(uuid,uuid,uuid,integer,uuid,uuid,bigint,text,jsonb)', 'execute')
    and not has_function_privilege('authenticated', 'public.kael_issue_evidence_quote(uuid,uuid,uuid,integer,uuid,uuid,bigint,text,jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.kael_issue_evidence_quote(uuid,uuid,uuid,integer,uuid,uuid,bigint,text,jsonb)', 'execute'), 'Quote issuance must remain service-role only';
  assert has_function_privilege('authenticated', 'public.kael_open_conversation(uuid,text)', 'execute')
    and not has_function_privilege('anon', 'public.kael_open_conversation(uuid,text)', 'execute'), 'Conversation recovery must remain authenticated';
  source_ref := 'kael:' || source_id || '@1#' || repeat('a',64);
  insert into auth.users(id,aud,role,raw_app_meta_data)
  values (customer,'authenticated','authenticated',jsonb_build_object('test_run',fixture_run,'test_role','customer')),
    (worker,'authenticated','authenticated',jsonb_build_object('test_run',fixture_run,'test_role','worker'));
  insert into public.worker_access_grants(user_id) values(worker);
  insert into nestscout_private.worker_dispatch_eligibility(user_id,basis,active) values(worker,'local_fixture',true);
  insert into public.worker_public_profiles(worker_id,display_name,trade,area,experience_years,about,skills,service_ids,accepting_jobs)
  values (worker,'Test Worker','AC','District 7',5,'Test cooling technician',array['Cleaning'],array['aircon'],true);
  insert into public.consent_events(user_id,purpose,granted,policy_version) values(customer,'ai_sharing',true,'2026-11-09');
  insert into public.kael_knowledge_sources(source_id,revision,source_kind,publication,visibility,locale,region,provenance,review_state,effective_at,content_hash,corpus_version,source,normalized_text,normalized_aliases)
  values(source_id,1,'synthetic_case','published','public','vi-VN','Ho Chi Minh City','synthetic_seed','agent_validated_provisional',clock_timestamp()-interval '1 minute',
    repeat('a',64),'test',jsonb_build_object('source_uri',null,'case_data',jsonb_build_object('case_id',source_id,'revision',1,
      'provenance_type','synthetic_seed','review_state','agent_validated_provisional','safety_tags',jsonb_build_array('routine_caution'))),'clean air conditioner',array[]::text[]);
  insert into public.kael_conversations(id,owner_id,mode) values(conversation,customer,'client');
  insert into public.kael_runs(id,conversation_id,owner_id,request_id,status,finished_at)
  values(market_run,conversation,customer,gen_random_uuid(),'completed',clock_timestamp()),
    (active_run,conversation,customer,gen_random_uuid(),'running',null);
  insert into nestscout_private.kael_durable_runs(run_id,owner_id,conversation_id,mode,holder,lease_expires_at)
  values(active_run,customer,conversation,'client','test-edge',clock_timestamp()+interval '2 minutes');
  insert into nestscout_private.kael_pilot_budgets(id,actors,expires_at,cap_micro_usd,max_calls,input_rate,cached_rate,output_rate,rate_source,rates_checked_at,source_sha,stack_id)
  values(pilot,array[customer],clock_timestamp()+interval '10 minutes',608290,20,.30,.006,1.20,'https://api-docs.deepseek.com/quick_start/pricing/',clock_timestamp(),repeat('a',40),'hosted-canary:enrnsldktcgccgsqewqv');
  insert into nestscout_private.kael_pilot_search_attempts(run_id,pilot_id,actor_id,outcome,provider_request_id,market_evidence)
  values(market_run,pilot,customer,'ok','local-test',jsonb_build_object('kind','market_estimate','binding',false,'currency','VND',
    'scope',scope,'units',1,'exclusions','No gas','min_vnd',price,'max_vnd',price,'perplexity_id','local-test','formula','hcm-labor-v2','knowledge_ref',source_ref,'case_id',source_id,
    'selected',jsonb_build_array(jsonb_build_object('url',urls->>0,'min_vnd',price,'max_vnd',price),
      jsonb_build_object('url',urls->>1,'min_vnd',price,'max_vnd',price))));
  insert into public.service_requests(id,owner_id,submission_key,service_id,description,location)
  values(request_id,customer,approval,'aircon',description || E'\nThời gian mong muốn: ' || scheduled,'District 7');
  insert into public.kael_tasks(id,conversation_id,owner_id,title,kind,status,artifact)
  values(task,conversation,customer,'Scheduled AC cleaning','service_request','completed',jsonb_build_object(
    'draft',jsonb_build_object('description',description,'preferred_time',scheduled,'location','District 7'),
    'effect_result',jsonb_build_object('status','succeeded','resource_kind','service_request','resource_id',request_id),
    'price_offer',jsonb_build_object('kind','kael_price_proposal','algorithm','comparable-labor-v1','binding',false,'amount_minor',price,
      'scope',scope,'research_run_id',market_run,'draft_fingerprint',price_fingerprint,'rationale','Two independent published service prices support this exact request.',
      'comparable_urls',urls),
    'diagnostic_readiness',jsonb_build_object('research_run_id',market_run,'draft_fingerprint',price_fingerprint,'market_evidence_persisted',true,'comparable_market_evidence',true,
      'scope',scope,'units',1,'min_vnd',price,'max_vnd',price,'price_rule','hcm-labor-v2','knowledge_ref',source_ref,'provider_request_id','local-test','case_id',source_id)));
  insert into nestscout_private.kael_approvals(id,owner_id,task_id,run_id,tool,args,fingerprint,summary,task_version,status,outcome,result,expires_at,decided_at,effect_run_id,effect_task_version)
  values(approval,customer,task,market_run,'service_request_submit',jsonb_build_object('description',description,'preferred_time',scheduled,'location','District 7'),
    repeat('c',64),'Gửi yêu cầu dịch vụ',1,'consumed','succeeded',jsonb_build_object('resource_kind','service_request','resource_id',request_id),
    clock_timestamp()+interval '15 minutes',clock_timestamp(),market_run,1);

  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',worker)::text,true);
  assert jsonb_array_length(public.kael_conversation_state('client')->'approvals')=0, 'Worker must not see Customer reconciliation';
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',customer)::text,true);
  update nestscout_private.kael_pilot_search_attempts set pilot_id=null where run_id=market_run;
  assert jsonb_array_length(public.kael_open_conversation(conversation,'client')->'approvals')=0, 'Ordinary account research must not enable Canary recovery';
  update nestscout_private.kael_pilot_search_attempts set pilot_id=pilot where run_id=market_run;
  update auth.users set raw_app_meta_data='{}'::jsonb where id=customer;
  assert jsonb_array_length(public.kael_open_conversation(conversation,'client')->'approvals')=0, 'A non-fixture Customer must not see Canary recovery';
  update auth.users set raw_app_meta_data=jsonb_build_object('test_run',fixture_run,'test_role','customer') where id=customer;
  snapshot := public.kael_open_conversation(conversation,'client');
  assert snapshot #>> '{approvals,0,kind}'='reconcile' and snapshot #>> '{approvals,0,id}'=approval::text, 'Confirmed submission with missing quote should be recoverable';

  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  perform set_config('request.headers','{"x-kael-lease":"test-edge:1"}',true);
  update public.service_requests r set description=r.description || ' changed' where r.id=request_id;
  result := public.kael_issue_evidence_quote(customer,active_run,task,1,request_id,market_run,price,scope);
  assert result->>'status'='stale_draft', 'No unrelated description differences are accepted';
  update public.service_requests r set description='Clean one standard air conditioner' || E'\nThời gian mong muốn: ' || scheduled where r.id=request_id;
  result := public.kael_issue_evidence_quote(customer,active_run,task,1,request_id,market_run,price,scope);
  assert result->>'status'='proposed' and result->>'version'='1', result::text;
  assert public.kael_issue_evidence_quote(customer,active_run,task,1,request_id,market_run,price,scope)=result, 'Exact retry must not create a duplicate quote';
  probe_request := request_id;
  assert (select count(*) from public.service_quotes q where q.request_id=probe_request)=1, 'Exact retry must leave one quote';

  insert into public.kael_runs(id,conversation_id,owner_id,request_id,status,finished_at)
  values(unit_run,conversation,customer,gen_random_uuid(),'completed',clock_timestamp());
  insert into nestscout_private.kael_pilot_search_attempts(run_id,pilot_id,actor_id,outcome,provider_request_id,market_evidence)
  values(unit_run,pilot,customer,'ok','local-test',jsonb_build_object('kind','market_estimate','binding',false,'currency','VND',
    'scope',scope,'units',3,'exclusions','No gas','min_vnd',450000,'max_vnd',750000,'perplexity_id','local-test','formula','hcm-labor-v2','knowledge_ref',source_ref,'case_id',source_id,
    'selected',jsonb_build_array(jsonb_build_object('url',urls->>0,'min_vnd',150000,'max_vnd',250000),
      jsonb_build_object('url',urls->>1,'min_vnd',150000,'max_vnd',250000))));
  update public.kael_tasks k set artifact = k.artifact
    || jsonb_build_object('price_offer', k.artifact->'price_offer' || jsonb_build_object('amount_minor',200000,'research_run_id',unit_run),
      'diagnostic_readiness', k.artifact->'diagnostic_readiness' || jsonb_build_object('research_run_id',unit_run,'units',3,'min_vnd',450000,'max_vnd',750000))
    where k.id=task;
  select k.version into task_version from public.kael_tasks k where k.id=task;
  result := public.kael_issue_evidence_quote(customer,active_run,task,task_version,request_id,unit_run,200000,scope);
  assert result->>'status'='insufficient_comparables', 'A single-unit amount must not satisfy three units: ' || result::text;
  update public.kael_tasks k set artifact = jsonb_set(k.artifact,'{price_offer,amount_minor}','600000') where k.id=task;
  result := public.kael_issue_evidence_quote(customer,active_run,task,task_version,request_id,unit_run,600000,scope);
  assert result->>'status'='proposed' and result->>'version'='2', 'Three units are priced against three times each comparable range: ' || result::text;
  assert (select q.amount_minor from public.service_quotes q where q.request_id=probe_request and q.version=2)=600000, 'The persisted quote carries the proposed amount';
  assert public.kael_issue_evidence_quote(customer,active_run,task,task_version,request_id,unit_run,600000,scope)=result, 'Exact retry of the unit quote returns the same quote';
  assert (select count(*) from public.service_quotes q where q.request_id=probe_request)=2, 'Retries create no further quote';
  update public.kael_tasks k set artifact = jsonb_set(k.artifact,'{price_offer,amount_minor}','650000') where k.id=task;
  result := public.kael_issue_evidence_quote(customer,active_run,task,task_version,request_id,unit_run,650000,scope);
  assert result->>'status'='stale_proposal', 'The same request with a different amount must not return the earlier quote as proposed: ' || result::text;
  assert (select count(*) from public.service_quotes q where q.request_id=probe_request)=2, 'A stale replay creates no quote';
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',customer)::text,true);
  assert jsonb_array_length(public.kael_open_conversation(conversation,'client')->'approvals')=0, 'Issued quote clears the recovery control';
end
$body$;
$fixture$, 'Scheduled approved requests can recover their evidence quote without weakening exact terms or creating duplicates');
select * from finish();
rollback;
