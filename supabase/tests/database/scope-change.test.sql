begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000c3', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values ('00000000-0000-4000-8000-0000000000b2');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values ('00000000-0000-4000-8000-0000000000b2', 'local_fixture', true);
insert into public.service_requests (id, owner_id, submission_key, description) values
  ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-0000000000a1','20000000-0000-4000-8000-000000000001','Scope fixture');
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by) values
  ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',1,'Original fixture',100,'VND',now()+interval '1 day',now(),'00000000-0000-4000-8000-0000000000a1');
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state) values
  ('40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-0000000000b2',now()+interval '1 day','accepted');
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, version) values
  ('50000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-0000000000b2','working',1);

select ok(not has_table_privilege('authenticated', 'public.service_scope_changes', 'update'), 'Clients cannot edit proposals directly');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);
select lives_ok($$select public.propose_service_scope('50000000-0000-4000-8000-000000000001',1,'60000000-0000-4000-8000-000000000001','New fixture scope',150,'Fixture rationale')$$,
  'Worker proposes local fixture terms');
select set_config('test.scope_id', (select id::text from public.service_scope_changes), true);
select lives_ok($$select public.propose_service_scope('50000000-0000-4000-8000-000000000001',1,'60000000-0000-4000-8000-000000000001','New fixture scope',150,'Fixture rationale')$$,
  'The same proposal retry is safe');
select throws_ok($$select public.propose_service_scope('50000000-0000-4000-8000-000000000001',1,'60000000-0000-4000-8000-000000000001','Altered',150,'Fixture rationale')$$,
  '22023', 'proposal key conflict', 'The key binds exact proposed terms');
select throws_ok($$select public.submit_service_work('50000000-0000-4000-8000-000000000001',2,'70000000-0000-4000-8000-000000000001','Evidence')$$,
  '22023', 'scope decision pending', 'Work cannot be submitted while new terms await consent');
select is((select scope from public.worker_jobs()), 'Original fixture', 'Unapproved scope is not active');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c3","role":"authenticated"}', true);
select throws_ok($$select public.decide_service_scope(current_setting('test.scope_id')::uuid,2,1,'approved')$$,
  '42501', 'proposal unavailable', 'Another Customer cannot approve the real proposal');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select public.decide_service_scope((select id from public.service_scope_changes),2,2,'approved')$$,
  'PGRST', nestscout_private.conflict_body('stale proposal'), 'Customer cannot approve a different proposal version');
select lives_ok($$select public.decide_service_scope((select id from public.service_scope_changes),2,1,'approved')$$,
  'Customer explicitly approves the exact proposal');
select lives_ok($$select public.decide_service_scope((select id from public.service_scope_changes),2,1,'approved')$$,
  'Approval replay is safe');
select is((select scope from public.service_quotes), 'Original fixture', 'Original agreement remains unchanged');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);
select is((select scope from public.worker_jobs()), 'New fixture scope', 'Approved scope becomes the Worker projection');
select is((select amount_minor from public.worker_jobs()), 150::bigint, 'Approved fixture amount is projected exactly');
select lives_ok($$select public.propose_service_scope('50000000-0000-4000-8000-000000000001',3,'60000000-0000-4000-8000-000000000002','Another fixture',180,'Second rationale')$$,
  'Worker can propose another revision');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select lives_ok($$select public.decide_service_scope((select id from public.service_scope_changes where sequence=2),4,2,'rejected')$$,
  'Customer rejects the second proposal');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);
select is((select scope from public.worker_jobs()), 'New fixture scope', 'Rejected terms do not replace the accepted scope');
select lives_ok($$select public.submit_service_work('50000000-0000-4000-8000-000000000001',5,'70000000-0000-4000-8000-000000000002','Evidence')$$,
  'Work can be submitted after the pending proposal is resolved');
reset role;

insert into public.service_requests (id, owner_id, submission_key, description) values
  ('10000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-0000000000a1','20000000-0000-4000-8000-000000000002','Itemized scope');
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by) values
  ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002',1,'Visit',300000,'VND',now()+interval '1 day',now(),'00000000-0000-4000-8000-0000000000a1');
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state) values
  ('40000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-0000000000b2',now()+interval '1 day','accepted');
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, version) values
  ('50000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-0000000000b2','en_route',1);
create function public.scope_test_actor(p_suffix text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', '00000000-0000-4000-8000-0000000000' || p_suffix, 'role', 'authenticated')::text, true);
$$;
create function public.scope_test_propose(p_version integer, p_key text, p_labour bigint, p_materials jsonb) returns uuid language sql as $$
  select public.propose_itemized_scope('50000000-0000-4000-8000-000000000002', p_version, ('60000000-0000-4000-8000-0000000000' || p_key)::uuid,
    'Replace the pump', p_labour, p_materials, 'The old pump leaks');
$$;

set local role authenticated;
select public.scope_test_actor('b2');
select throws_ok($$select public.scope_test_propose(1, '11', 600000, '[{"name":"Pump","quantity":1,"unit_price":350000}]')$$,
  '22023', 'invalid transition', 'Extra work cannot be proposed before the Worker arrives');
reset role;
update public.service_jobs set stage = 'arrived' where id = '50000000-0000-4000-8000-000000000002';
set local role authenticated;
select public.scope_test_actor('c3');
select throws_ok($$select public.scope_test_propose(1, '11', 600000, '[]')$$, '42501', null, 'Only an eligible Worker can itemize extra work');
select public.scope_test_actor('b2');
select throws_ok(format('select public.scope_test_propose(1, %L, 600000, %L)', '11', bad.materials), '22023', 'invalid proposal', bad.label)
from (values ('[{"name":"Pump","quantity":0,"unit_price":350000}]', 'A material needs a positive quantity'),
  ('[{"name":" ","quantity":1,"unit_price":350000}]', 'A material needs a name'),
  ('[{"name":"Pump","quantity":1.5,"unit_price":350000}]', 'A material quantity is a whole number'),
  ('[{"name":"Pump","quantity":1}]', 'A material needs a unit price'),
  ('{"name":"Pump"}', 'Materials are an itemized list')) bad(materials, label);
select set_config('test.itemized', public.scope_test_propose(1, '11', 600000,
  '[{"name":" Pump ","quantity":1,"unit_price":350000},{"name":"Pipe","quantity":2,"unit_price":25000}]')::text, true);
select is(public.scope_test_propose(1, '11', 600000,
  '[{"name":"Pump","quantity":1,"unit_price":350000},{"name":"Pipe","quantity":2,"unit_price":25000}]')::text,
  current_setting('test.itemized'), 'Retrying the same itemized proposal returns the original');
select throws_ok($$select public.scope_test_propose(1, '11', 600000, '[{"name":"Pump","quantity":1,"unit_price":400000}]')$$,
  '22023', 'proposal key conflict', 'A retry cannot change the materials behind the same total');
select results_eq($$select new_amount_minor, labour_minor, basis, decision from public.service_scope_changes where id = current_setting('test.itemized')::uuid$$,
  $$values (1000000::bigint, 600000::bigint, 'worker_itemized'::text, 'pending'::text)$$, 'The new total is labour plus every material line');
select throws_ok($$select public.decide_service_scope(current_setting('test.itemized')::uuid, 2, 1, 'approved')$$,
  '42501', 'proposal unavailable', 'The Worker cannot approve their own materials');
select throws_ok($$select public.advance_service_job('50000000-0000-4000-8000-000000000002', 2, 'working')$$,
  '22023', null, 'Work cannot start while the materials await the Customer');
select throws_ok($$insert into public.service_scope_materials (scope_change_id, position, name, quantity, unit_price_minor)
  values (current_setting('test.itemized')::uuid, 9, 'Hidden', 1, 1)$$, '42501', null, 'Clients cannot add a material directly');
select throws_ok($$select public.attach_material_receipt(current_setting('test.itemized')::uuid, '{1}', 'x')$$,
  '42501', 'receipt unavailable', 'A receipt cannot be attached before the Customer approves');
select public.scope_test_actor('c3');
select is((select count(*) from public.service_scope_materials), 0::bigint, 'Another account sees no materials');
select throws_ok($$select public.decide_service_scope(current_setting('test.itemized')::uuid, 2, 1, 'approved')$$,
  '42501', 'proposal unavailable', 'Another Customer cannot approve the materials');
select public.scope_test_actor('a1');
select is((select count(*) from public.service_scope_materials), 2::bigint, 'The Customer reviews each material before approval');
select lives_ok($$select public.decide_service_scope(current_setting('test.itemized')::uuid, 2, 1, 'approved')$$,
  'The Customer approves the itemized work before it starts');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('material-receipts',
  '00000000-0000-4000-8000-0000000000a1/' || current_setting('test.itemized') || '/receipt.jpg')$$,
  '42501', null, 'The Customer cannot upload a material receipt');
reset role;
insert into auth.sessions (id, user_id, created_at) values
  ('00000000-0000-4000-8000-0000000001a1', '00000000-0000-4000-8000-0000000000a1', now()),
  ('00000000-0000-4000-8000-0000000001b2', '00000000-0000-4000-8000-0000000000b2', now()),
  ('00000000-0000-4000-8000-0000000001c3', '00000000-0000-4000-8000-0000000000c3', now());
create or replace function public.scope_test_actor(p_suffix text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', '00000000-0000-4000-8000-0000000000' || p_suffix, 'role', 'authenticated',
    'is_anonymous', false, 'session_id', '00000000-0000-4000-8000-0000000001' || p_suffix)::text, true);
$$;
select set_config('test.receipt', '00000000-0000-4000-8000-0000000000b2/' || current_setting('test.itemized') || '/receipt.jpg', true);
set local role authenticated;
select public.scope_test_actor('b2');
select throws_ok($$select public.attach_material_receipt(current_setting('test.itemized')::uuid, '{1}', current_setting('test.receipt'))$$,
  '22023', 'invalid receipt', 'A receipt must be an uploaded file');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('material-receipts', current_setting('test.receipt'))$$,
  'The Worker uploads a receipt for approved materials');
select throws_ok($$select public.attach_material_receipt(current_setting('test.itemized')::uuid, '{1,7}', current_setting('test.receipt'))$$,
  '22023', 'invalid receipt', 'A receipt can only cover materials on the approved list');
select public.scope_test_actor('a1');
select is((select count(*) from storage.objects where bucket_id = 'material-receipts'), 0::bigint, 'An unattached upload stays private to the Worker');
select public.scope_test_actor('b2');
select is(public.attach_material_receipt(current_setting('test.itemized')::uuid, '{1}', current_setting('test.receipt')), 1,
  'The Worker attaches the receipt to one material');
select public.scope_test_actor('a1');
select is((select count(*) from storage.objects where bucket_id = 'material-receipts'), 1::bigint, 'The Customer can open the attached receipt');
select public.scope_test_actor('c3');
select is((select count(*) from storage.objects where bucket_id = 'material-receipts'), 0::bigint, 'Another account cannot open the receipt');
select public.scope_test_actor('b2');
select public.pause_service_job('50000000-0000-4000-8000-000000000002',
  (select version from public.service_jobs where id = '50000000-0000-4000-8000-000000000002'), 'safety_concern');
reset role;
select lives_ok($$select nestscout_private.release_job('50000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000c3',
  'operator', 'safety_termination', null, gen_random_uuid(), 1)$$, 'A safety termination closes a job that has itemized materials');
select is((select count(*) from public.service_scope_materials), 0::bigint, 'No material row outlives its proposal');
select is((select jsonb_array_length(scope_changes -> 0 -> 'materials') from nestscout_private.service_job_release_history
  where job_id = '50000000-0000-4000-8000-000000000002'), 2, 'The release history keeps every material line');

select * from finish();
rollback;
