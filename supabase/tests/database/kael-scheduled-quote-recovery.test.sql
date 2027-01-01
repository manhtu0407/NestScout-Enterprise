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
  unpriced_request uuid := gen_random_uuid();
  unpriced_task uuid := gen_random_uuid();
  unpriced_approval uuid := gen_random_uuid();
  recovery_task uuid;
  continued_run uuid := gen_random_uuid();
  fresh_market_run uuid := gen_random_uuid();
  other_conversation uuid := gen_random_uuid();
  other_run uuid := gen_random_uuid();
  other_market_run uuid := gen_random_uuid();
  source_artifact jsonb;
  recovery_artifact jsonb;
  recovered_quote uuid;
  priced_artifact jsonb;
  invitation uuid;
  job jsonb;
  area_task uuid := gen_random_uuid();
  area_request uuid := gen_random_uuid();
  area_run uuid := gen_random_uuid();
  area_scope text := 'Clean one home by floor area';
  area_ref text := 'kael:cleaning.whole-home@1#' || repeat('a',64);
  area_evidence jsonb;
  area_artifact jsonb;
  probe record;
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
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',customer)::text,true);
  request_id := public.submit_service_request(approval,description || E'\nThời gian mong muốn: ' || scheduled,'District 7','aircon');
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
  begin
    update nestscout_private.kael_intelligence_policy set enabled=true, account_quotes_enabled=true where id;
    update auth.users set raw_app_meta_data='{}'::jsonb where id=customer;
    result := public.kael_issue_evidence_quote(customer,active_run,task,1,request_id,market_run,price,scope);
    assert result->>'status'='evidence_unavailable', 'Pilot research must not price ordinary requests';
    assert public.kael_edge_start_account_run(customer,gen_random_uuid(),null,'client','Check pricing','edge-'||gen_random_uuid())->'account_quotes_enabled' = 'true'::jsonb,
      'Account admission exposes the enabled quote policy';
    update nestscout_private.kael_pilot_search_attempts set pilot_id=null where run_id=market_run;
    result := public.kael_issue_evidence_quote(customer,active_run,task,1,request_id,market_run,price,scope);
    assert result->>'status'='proposed', 'An ordinary customer receives a price before any worker is found: ' || result::text;
    recovered_quote := (result->>'quote_id')::uuid;
    begin
      perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',customer)::text,true);
      assert public.accept_service_quote(recovered_quote,1)=recovered_quote, 'The customer accepts while no paired worker exists';
      assert not exists(select 1 from public.service_invitations i where i.quote_id=recovered_quote), 'A test worker must not receive an ordinary job';
      raise sqlstate 'PRA05';
    exception when sqlstate 'PRA05' then
      null;
    end;
    perform set_config('request.jwt.claims','{"role":"service_role"}',true);
    update auth.users set raw_app_meta_data='{}'::jsonb where id=worker;
    update nestscout_private.kael_intelligence_policy set account_quotes_enabled=false where id;
    result := public.kael_issue_evidence_quote(customer,active_run,task,1,request_id,market_run,price,scope);
    assert result->>'status'='evidence_unavailable', 'The account pricing switch must fail closed';
    update nestscout_private.kael_intelligence_policy set account_quotes_enabled=true where id;
    result := public.kael_issue_evidence_quote(customer,active_run,task,1,request_id,market_run,price,scope);
    assert result->>'status'='proposed' and (result->>'quote_id')::uuid=recovered_quote, 'Reissuing returns the same price: ' || result::text;
    perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',customer)::text,true);
    assert public.kael_evidence_quote_ready(recovered_quote,1), 'The customer can decide without waiting for a worker';
    assert not exists(select 1 from public.service_invitations i where i.quote_id=recovered_quote), 'No worker is asked before the customer accepts';
    assert public.accept_service_quote(recovered_quote,1)=recovered_quote, 'The customer accepts the issued version';
    update nestscout_private.kael_intelligence_policy set account_quotes_enabled=false where id;
    perform set_config('request.jwt.claims','{"role":"service_role"}',true);
    assert public.kael_edge_start_account_run(customer,gen_random_uuid(),null,'client','Check availability','edge-'||gen_random_uuid())->'account_quotes_enabled' = 'false'::jsonb,
      'A new turn cannot offer a price while issuance is disabled';
    assert nestscout_private.kael_quote_pair(customer,worker), 'Disabling issuance must preserve account handoff eligibility';
    select id into strict invitation from public.service_invitations i where i.quote_id=recovered_quote and i.worker_id=worker;
    perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',worker)::text,true);
    job := public.accept_or_hold_service_invitation(invitation,recovered_quote,1,recovered_quote);
    assert job->>'kind'='job' and public.accept_or_hold_service_invitation(invitation,recovered_quote,1,recovered_quote)=job, job::text;
    assert (select count(*) from public.service_jobs j where j.quote_id=recovered_quote)=1, 'One ordinary assignment survives replay';
    raise exception using errcode='PRA04';
  exception when sqlstate 'PRA04' then
    null;
  end;
  result := public.kael_issue_evidence_quote(customer,active_run,task,1,request_id,market_run,price,scope);
  assert result->>'status'='proposed' and result->>'version'='1', result::text;
  assert public.kael_issue_evidence_quote(customer,active_run,task,1,request_id,market_run,price,scope)=result, 'Exact retry must not create a duplicate quote';
  select k.artifact into priced_artifact from public.kael_tasks k where k.id=task;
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
  assert (select q.scope from public.service_quotes q where q.request_id=probe_request and q.version=2)=scope || ' · 3 máy. No gas', 'A quote counts in the unit its price was given for';
  assert public.kael_issue_evidence_quote(customer,active_run,task,task_version,request_id,unit_run,600000,scope)=result, 'Exact retry of the unit quote returns the same quote';
  assert (select count(*) from public.service_quotes q where q.request_id=probe_request)=2, 'Retries create no further quote';
  update public.kael_tasks k set artifact = jsonb_set(k.artifact,'{price_offer,amount_minor}','650000') where k.id=task;
  result := public.kael_issue_evidence_quote(customer,active_run,task,task_version,request_id,unit_run,650000,scope);
  assert result->>'status'='stale_proposal', 'The same request with a different amount must not return the earlier quote as proposed: ' || result::text;
  assert (select count(*) from public.service_quotes q where q.request_id=probe_request)=2, 'A stale replay creates no quote';

  assert (select count(*) from nestscout_private.kael_priced_jobs())=13
    and (select array_agg(distinct j.service_id order by j.service_id) from nestscout_private.kael_priced_jobs() j)
      = array['aircon','electric','house-cleaning','minor-repair','sofa','water'], 'Thirteen jobs in six categories may carry a price';
  begin
    insert into public.kael_knowledge_sources(source_id,revision,source_kind,publication,visibility,locale,region,provenance,review_state,effective_at,content_hash,corpus_version,source,normalized_text,normalized_aliases)
    select 'cleaning.whole-home',k.revision,k.source_kind,k.publication,k.visibility,k.locale,k.region,k.provenance,k.review_state,k.effective_at,k.content_hash,k.corpus_version,
      jsonb_set(k.source,'{case_data,case_id}','"cleaning.whole-home"'),'whole home cleaning',array[]::text[]
      from public.kael_knowledge_sources k where k.source_id='air_conditioning.deep-clean' and k.is_current;
    insert into public.kael_runs(id,conversation_id,owner_id,request_id,status,finished_at)
    values(area_run,conversation,customer,gen_random_uuid(),'completed',clock_timestamp());
    area_evidence := jsonb_build_object('kind','market_estimate','binding',false,'currency','VND','scope',area_scope,'units',60,'exclusions','No sofa',
      'min_vnd',720000,'max_vnd',900000,'perplexity_id','area-test','formula','hcm-labor-v2','knowledge_ref',area_ref,'case_id','cleaning.whole-home',
      'selected',jsonb_build_array(jsonb_build_object('url',urls->>0,'min_vnd',12000,'max_vnd',15000),jsonb_build_object('url',urls->>1,'min_vnd',15000,'max_vnd',15000)));
    insert into nestscout_private.kael_pilot_search_attempts(run_id,pilot_id,actor_id,outcome,provider_request_id,market_evidence)
    values(area_run,pilot,customer,'ok','area-test',area_evidence);
    insert into public.service_requests(id,owner_id,submission_key,service_id,description,location)
    values(area_request,customer,gen_random_uuid(),'house-cleaning','Clean one home of 60 m2','District 7');
    area_artifact := jsonb_build_object('draft',jsonb_build_object('description','Clean one home of 60 m2','preferred_time','','location','District 7'),
      'effect_result',jsonb_build_object('status','succeeded','resource_kind','service_request','resource_id',area_request),
      'price_offer',jsonb_build_object('kind','kael_price_proposal','algorithm','comparable-labor-v1','binding',false,'amount_minor',900000,'scope',area_scope,
        'research_run_id',area_run,'draft_fingerprint',price_fingerprint,'rationale','Two independent published prices per square metre support this exact area.','comparable_urls',urls),
      'diagnostic_readiness',jsonb_build_object('research_run_id',area_run,'draft_fingerprint',price_fingerprint,'market_evidence_persisted',true,'comparable_market_evidence',true,
        'scope',area_scope,'units',60,'min_vnd',720000,'max_vnd',900000,'price_rule','hcm-labor-v2','knowledge_ref',area_ref,'provider_request_id','area-test','case_id','cleaning.whole-home'));
    insert into public.kael_tasks(id,conversation_id,owner_id,title,kind,status,artifact)
    values(area_task,conversation,customer,'Whole home cleaning','service_request','completed',area_artifact);
    for probe in select * from (values
      ('water',60,15000,'cleaning.whole-home',null,'stale_evidence','A cleaning price cannot attach to a plumbing request'),
      ('house-cleaning',60,15000,'cleaning.weekly-floor',null,'stale_evidence','A job outside the priced list cannot carry a price'),
      ('house-cleaning',301,15000,'cleaning.whole-home',null,'insufficient_comparables','The area is limited to 300 square metres'),
      ('house-cleaning',19,15000,'cleaning.whole-home',null,'insufficient_comparables','The area starts at 20 square metres'),
      ('house-cleaning',60,1500,'cleaning.whole-home',null,'insufficient_comparables','A price below the square metre floor is not a comparable'),
      ('house-cleaning',60,250000,'cleaning.whole-home',null,'insufficient_comparables','A price above the square metre ceiling is not a comparable'),
      ('house-cleaning',60,15000,'cleaning.whole-home','Large','evidence_unavailable','A price researched for one size cannot serve another'),
      ('house-cleaning',60,15000,'cleaning.whole-home','Small','proposed','Sixty square metres are priced against sixty times each comparable')
    ) as probes(service_id,units,unit_vnd,case_id,variant,expected,reason) loop
      update public.service_requests set service_id=probe.service_id where id=area_request;
      update nestscout_private.kael_pilot_search_attempts set market_evidence=area_evidence || jsonb_build_object('units',probe.units,'case_id',probe.case_id,'variant',probe.variant,
        'selected',jsonb_build_array(jsonb_build_object('url',urls->>0,'min_vnd',probe.unit_vnd,'max_vnd',probe.unit_vnd),
          jsonb_build_object('url',urls->>1,'min_vnd',probe.unit_vnd,'max_vnd',probe.unit_vnd))) where run_id=area_run;
      update public.kael_tasks set artifact=area_artifact || jsonb_build_object(
        'price_offer',area_artifact->'price_offer' || jsonb_build_object('amount_minor',probe.units*probe.unit_vnd),
        'diagnostic_readiness',area_artifact->'diagnostic_readiness' || jsonb_build_object('units',probe.units,'case_id',probe.case_id,'variant',case when probe.variant is not null then 'Small' end)) where id=area_task;
      select k.version into task_version from public.kael_tasks k where k.id=area_task;
      result := public.kael_issue_evidence_quote(customer,active_run,area_task,task_version,area_request,area_run,probe.units*probe.unit_vnd,area_scope);
      assert result->>'status'=probe.expected, probe.reason || ': ' || result::text;
    end loop;
    assert (select q.amount_minor=900000 and q.scope=area_scope || ' (Small) · 60 m². No sofa' from public.service_quotes q where q.request_id=area_request),
      'The quote names the size and the area and carries its total';
    raise sqlstate 'PRA04';
  exception when sqlstate 'PRA04' then
    null;
  end;
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',customer)::text,true);
  assert jsonb_array_length(public.kael_open_conversation(conversation,'client')->'approvals')=0, 'Issued quote clears the recovery control';

  insert into public.service_requests(id,owner_id,submission_key,service_id,description,location)
  values(unpriced_request,customer,unpriced_approval,'aircon',description,'District 7');
  insert into public.kael_tasks(id,conversation_id,owner_id,title,kind,status,artifact)
  values(unpriced_task,conversation,customer,'Unpriced AC assessment','service_request','completed',jsonb_build_object(
    'draft',jsonb_build_object('description',description,'preferred_time','','location','District 7','service_id','aircon','missing','[]'::jsonb),
    'effect_required',true,'effect_result',jsonb_build_object('status','succeeded','resource_kind','service_request','resource_id',unpriced_request)))
  returning artifact into source_artifact;
  insert into nestscout_private.kael_approvals(id,owner_id,task_id,run_id,tool,args,fingerprint,summary,task_version,status,outcome,result,expires_at,decided_at,effect_run_id,effect_task_version)
  values(unpriced_approval,customer,unpriced_task,market_run,'service_request_submit',source_artifact->'draft',
    repeat('d',64),'Gửi yêu cầu dịch vụ',1,'consumed','succeeded',jsonb_build_object('resource_kind','service_request','resource_id',unpriced_request),
    clock_timestamp()+interval '15 minutes',clock_timestamp(),market_run,1);
  assert not has_function_privilege('authenticated','public.kael_pricing_recovery(uuid,uuid,uuid,text,integer)','execute')
    and not has_function_privilege('anon','public.kael_pricing_recovery(uuid,uuid,uuid,text,integer)','execute'),
    'Pricing recovery must not be callable by customers or guests directly';
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  assert public.kael_pricing_recovery(worker,active_run,unpriced_task,'start',1)->>'status'='unavailable', 'The Worker cannot start recovery';
  assert public.kael_pricing_recovery(customer,active_run,unpriced_task,'start',1)->>'status'='dependency_unavailable', 'A disabled budget cannot start recovery';
  insert into nestscout_private.kael_acceptance_preflights(head_sha,actors,max_calls,search_max_attempts,cap_micro_usd,checks)
  values(repeat('a',40),array[customer],200,40,1000000,'[{"name":"fixture","status":"PASS"}]'::jsonb);
  update nestscout_private.kael_pilot_budgets set enabled=true where id=pilot;
  update auth.users set raw_app_meta_data='{}'::jsonb where id=customer;
  assert public.kael_pricing_recovery(customer,active_run,unpriced_task,'start',1)->>'status'='access_denied', 'Ordinary accounts cannot use the Canary commercial adapter';
  update auth.users set raw_app_meta_data=jsonb_build_object('test_run',fixture_run,'test_role','customer') where id=customer;
  update public.kael_tasks t set artifact=jsonb_set(t.artifact,'{draft,service_id}','"aircon"') where t.id=task;
  result := public.kael_pricing_recovery(customer,active_run,task,'start',1);
  assert result->>'status'='quoted', 'A request whose price still stands is not priced again: ' || result::text;
  begin
    perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',customer)::text,true);
    assert public.cancel_service_request(unpriced_request)=unpriced_request, 'Fixture cancellation was accepted';
    perform set_config('request.jwt.claims','{"role":"service_role"}',true);
    assert public.kael_pricing_recovery(customer,active_run,unpriced_task,'start',1)->>'status'='unavailable', 'Cancelled requests cannot start recovery';
    raise sqlstate 'PRA02';
  exception when sqlstate 'PRA02' then
    null;
  end;
  update public.service_requests set location='Different location' where id=unpriced_request;
  assert public.kael_pricing_recovery(customer,active_run,unpriced_task,'start',1)->>'status'='unavailable', 'An incompatible request cannot recover';
  update public.service_requests set location='District 7' where id=unpriced_request;
  update public.kael_tasks set updated_at=clock_timestamp()-interval '2 days' where id=unpriced_task;
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',customer)::text,true);
  assert exists(select 1 from jsonb_array_elements(public.kael_context_tasks(conversation,'client')) t where t->>'id'=unpriced_task::text),
    'An eligible older assessment remains visible to recovery';
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  update public.kael_tasks set artifact=artifact||'{"photo_danger":"scorch"}' where id=unpriced_task;
  result := public.kael_pricing_recovery(customer,active_run,unpriced_task,'start',1);
  assert result #>> '{task,artifact,photo_danger}'='scorch', 'A danger seen in the photos follows the request into a new pricing attempt';
  update public.kael_tasks set artifact=artifact-'photo_danger' where id=unpriced_task;
  assert result->>'status'='ready' and result #>> '{task,artifact,pricing_recovery,attempt_version}'='1', result::text;
  assert result #>> '{task,artifact,pricing_recovery,request_id}'=unpriced_request::text
    and not (result #> '{task,artifact}' ?| array['price_offer','diagnostic_readiness','effect_result']), 'Attempt starts on the same request without prior proof or approvals';
  assert public.kael_pricing_recovery(customer,active_run,unpriced_task,'start',1)=result, 'Retry must resume the exact attempt';
  recovery_task := (result #>> '{task,id}')::uuid;
  begin
    insert into nestscout_private.kael_approvals(owner_id,task_id,run_id,tool,args,fingerprint,summary,task_version,expires_at)
    values(customer,recovery_task,active_run,'service_request_submit',source_artifact->'draft',repeat('e',64),'Do not duplicate',1,clock_timestamp()+interval '1 minute');
    raise exception 'Recovery task allowed a second submission';
  exception when check_violation then
    assert sqlerrm='pricing recovery cannot submit a service request', sqlerrm;
  end;
  recovery_artifact := result #> '{task,artifact}';
  result := public.kael_save_task(customer,recovery_task,conversation,active_run,1,'Cancel pricing only','service_request','cancelled','Pricing paused by customer',recovery_artifact,'status_cancelled');
  assert result->>'status'='ok', result::text;
  assert public.kael_pricing_recovery(customer,active_run,recovery_task,'issue',2)->>'status'='stale_draft', 'A cancelled attempt cannot issue';
  update public.kael_runs set status='interrupted', finished_at=clock_timestamp() where id=active_run;
  insert into public.kael_runs(id,conversation_id,owner_id,request_id,status)
  values(continued_run,conversation,customer,gen_random_uuid(),'running');
  insert into nestscout_private.kael_durable_runs(run_id,owner_id,conversation_id,mode,holder,lease_expires_at)
  values(continued_run,customer,conversation,'client','test-edge',clock_timestamp()+interval '2 minutes');
  result := public.kael_pricing_recovery(customer,continued_run,unpriced_task,'start',1);
  assert result->>'status'='ready' and result #>> '{task,artifact,pricing_recovery,attempt_version}'='2'
    and result #>> '{task,id}'<>recovery_task::text, 'New turn increments the version after cancellation';
  recovery_task := (result #>> '{task,id}')::uuid;
  recovery_artifact := result #> '{task,artifact}';
  update public.kael_tasks t set artifact=recovery_artifact || jsonb_build_object('price_offer', priced_artifact->'price_offer',
    'diagnostic_readiness', priced_artifact->'diagnostic_readiness') where t.id=recovery_task;
  assert public.kael_pricing_recovery(customer,continued_run,recovery_task,'issue',1)->>'status'='fresh_evidence_required',
    'Previous evidence is ineligible even when it was comparable';
  assert public.kael_pricing_recovery(customer,continued_run,recovery_task,'evidence',1)->>'status'='fresh_evidence_required',
    'Reload cannot restore evidence collected before the attempt';
  assert public.kael_pricing_recovery(customer,continued_run,recovery_task,'issue',0)->>'status'='stale_draft', 'Stale task versions cannot issue';
  insert into public.kael_runs(id,conversation_id,owner_id,request_id,status,finished_at)
  values(fresh_market_run,conversation,customer,gen_random_uuid(),'completed',clock_timestamp());
  insert into nestscout_private.kael_pilot_search_attempts(run_id,pilot_id,actor_id,outcome,provider_request_id,market_evidence)
  select fresh_market_run,pilot,customer,'ok','fresh-fixture',p.market_evidence || jsonb_build_object('perplexity_id','fresh-fixture')
    from nestscout_private.kael_pilot_search_attempts p where p.run_id=market_run;
  update public.kael_tasks t set artifact=t.artifact || jsonb_build_object(
    'price_offer',t.artifact->'price_offer' || jsonb_build_object('research_run_id',fresh_market_run,'comparable_urls',jsonb_build_array(urls->>0,urls->>0)),
    'diagnostic_readiness',t.artifact->'diagnostic_readiness' || jsonb_build_object('research_run_id',fresh_market_run,'provider_request_id','fresh-fixture'))
    where t.id=recovery_task;
  assert public.kael_pricing_recovery(customer,continued_run,recovery_task,'evidence',1)->>'research_run_id'=fresh_market_run::text,
    'A later run can resume with fresh evidence already saved to the same attempt';
  update nestscout_private.kael_pilot_search_attempts set pilot_id=null where run_id=fresh_market_run;
  assert public.kael_pricing_recovery(customer,continued_run,recovery_task,'evidence',1)->>'status'='fresh_evidence_required',
    'Account-backed research cannot be loaded into the Canary quote flow';
  update nestscout_private.kael_pilot_search_attempts set pilot_id=pilot where run_id=fresh_market_run;
  result := public.kael_pricing_recovery(customer,continued_run,recovery_task,'issue',1);
  assert result->>'status'='insufficient_comparables', result::text;
  assert exists(select 1 from public.kael_tasks where id=recovery_task and status='running' and not (artifact ? 'effect_result')),
    'A guard refusal rolls back completion';
  update public.kael_tasks t set artifact=jsonb_set(t.artifact,'{price_offer,comparable_urls}',urls) where t.id=recovery_task;
  result := public.kael_pricing_recovery(customer,continued_run,recovery_task,'issue',1);
  assert result->>'status'='proposed' and result->>'version'='1', result::text;
  recovered_quote := (result->>'quote_id')::uuid;
  assert public.kael_pricing_recovery(customer,continued_run,recovery_task,'issue',1)=result, 'An interrupted response reconciles to the original proposal';
  assert (select count(*) from public.service_quotes q where q.request_id=unpriced_request)=1
    and (select count(*) from public.service_requests where owner_id=customer)=2
    and exists(select 1 from public.kael_tasks where id=unpriced_task and artifact=source_artifact and version=1)
    and exists(select 1 from nestscout_private.kael_approvals where id=unpriced_approval and status='consumed' and outcome='succeeded'),
    'Only one quote is issued and the request and submission audit remain intact';
  begin
    insert into public.kael_conversations(id,owner_id,mode) values(other_conversation,customer,'client');
    insert into public.kael_runs(id,conversation_id,owner_id,request_id,status) values(other_run,other_conversation,customer,gen_random_uuid(),'running');
    insert into nestscout_private.kael_durable_runs(run_id,owner_id,conversation_id,mode,holder,lease_expires_at)
    values(other_run,customer,other_conversation,'client','test-edge',clock_timestamp()+interval '2 minutes');
    assert public.kael_pricing_recovery(customer,other_run,unpriced_task,'start',1)->>'status'='quoted', 'A waiting price is shown instead of being looked up again';
    perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',customer)::text,true);
    assert public.kael_context_tasks(other_conversation,'client')='[]'::jsonb, 'A request with a waiting price stays out of other conversations';
    assert public.reject_service_quote(recovered_quote,1)=recovered_quote, 'The customer turns the price down';
    assert public.kael_context_tasks(other_conversation,'client') #>> '{0,id}'=unpriced_task::text, 'A request without a valid price can be found from another conversation';
    perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',worker)::text,true);
    assert public.kael_context_tasks(other_conversation,'client')='[]'::jsonb, 'Another account never sees the request';
    perform set_config('request.jwt.claims','{"role":"service_role"}',true);
    insert into public.service_quotes(request_id,version,scope,amount_minor,currency,expires_at,basis,issue_key,price_provenance)
      select q.request_id,2,q.scope,q.amount_minor,q.currency,clock_timestamp()+interval '1 second',q.basis,gen_random_uuid(),q.price_provenance
      from public.service_quotes q where q.id=recovered_quote;
    assert public.kael_pricing_recovery(customer,other_run,unpriced_task,'start',1)->>'status'='quoted', 'The newest price still stands until it expires';
    perform pg_sleep(1.1);
    result := public.kael_pricing_recovery(customer,other_run,unpriced_task,'start',1);
    assert result->>'status'='ready' and result #>> '{task,conversation_id}'=other_conversation::text
      and result #>> '{task,artifact,pricing_recovery,attempt_version}'='3', 'An expired price is looked up again where the customer asks: ' || result::text;
    recovery_task := (result #>> '{task,id}')::uuid;
    insert into public.kael_runs(id,conversation_id,owner_id,request_id,status,finished_at)
    values(other_market_run,other_conversation,customer,gen_random_uuid(),'completed',clock_timestamp());
    insert into nestscout_private.kael_pilot_search_attempts(run_id,pilot_id,actor_id,outcome,provider_request_id,market_evidence)
    select other_market_run,pilot,customer,'ok','other-fixture',p.market_evidence || jsonb_build_object('perplexity_id','other-fixture')
      from nestscout_private.kael_pilot_search_attempts p where p.run_id=market_run;
    update public.kael_tasks t set artifact=t.artifact || jsonb_build_object(
      'price_offer',priced_artifact->'price_offer' || jsonb_build_object('research_run_id',other_market_run),
      'diagnostic_readiness',priced_artifact->'diagnostic_readiness' || jsonb_build_object('research_run_id',other_market_run,'provider_request_id','other-fixture'))
      where t.id=recovery_task;
    result := public.kael_pricing_recovery(customer,other_run,recovery_task,'issue',1);
    assert result->>'status'='proposed' and result->>'version'='3', 'The new price replaces the old ones on the same request: ' || result::text;
    raise sqlstate 'PRA05';
  exception when sqlstate 'PRA05' then
    null;
  end;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',customer)::text,true);
  assert not exists(select 1 from public.service_dispatch_rounds d where d.request_id=unpriced_request), 'An issued price does not start the search';
  assert public.kael_evidence_quote_ready(recovered_quote,1), 'The exact quote is ready for Customer approval';
  assert public.accept_service_quote(recovered_quote,1)=recovered_quote
    and public.accept_service_quote(recovered_quote,1)=recovered_quote, 'Customer approval is explicit and idempotent';
  select id into strict invitation from public.service_invitations i where i.request_id=unpriced_request;
  assert (select count(*) from nestscout_private.service_order_references r where r.request_id=unpriced_request)=1,
    'The invitation adds no second Order Reference';
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',worker)::text,true);
  job := public.accept_or_hold_service_invitation(invitation,recovered_quote,1,recovered_quote);
  assert job->>'kind'='job' and public.accept_or_hold_service_invitation(invitation,recovered_quote,1,recovered_quote)=job, job::text;
  assert (select count(*) from public.service_jobs j where j.request_id=unpriced_request)=1
    and (select j.order_reference from public.service_jobs j where j.request_id=unpriced_request)=(select r.order_reference from public.service_requests r where r.id=unpriced_request),
    'Final Worker confirmation assigns one job under the reference the request was sent with';
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  assert public.kael_pricing_recovery(customer,continued_run,unpriced_task,'start',1)->>'status'='unavailable'
    and public.kael_pricing_recovery(customer,continued_run,recovery_task,'issue',1)->>'status'='unavailable',
    'Confirmed bookings cannot be repriced through recovery';
end
$body$;
$fixture$, 'Scheduled and unpriced requests recover on their original IDs with fresh evidence, separate approvals and one confirmed assignment');
select * from finish();
rollback;
