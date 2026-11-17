begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000a2', 'authenticated', 'authenticated');
update nestscout_private.auto_dispatch_settings set enabled = true;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);

select throws_ok($$select public.submit_service_request('10000000-0000-4000-8000-000000000001', '   ', 'Quận 1', 'electric')$$,
  '22023', 'invalid request', 'B01: a request without a description is refused');
select throws_ok($$select public.submit_service_request('10000000-0000-4000-8000-000000000001', null, 'Quận 1', 'electric')$$,
  '22023', 'invalid request', 'B01: a request with a missing description is refused');
select throws_ok($$select public.submit_service_request(null, 'Sửa ổ cắm', 'Quận 1', 'electric')$$,
  '22023', 'invalid request', 'B01: a request without a submission key is refused');
reset role;
select is((select count(*)::integer from public.service_requests where owner_id = '00000000-0000-4000-8000-0000000000a1'), 0,
  'B01: the refused submissions stored nothing');
select is((select count(*)::integer from public.service_quotes q join public.service_requests r on r.id = q.request_id where r.owner_id = '00000000-0000-4000-8000-0000000000a1'), 0,
  'B01: no quote exists before the Customer supplies the missing information');
select is((select count(*)::integer from public.service_deposit_intents i join public.service_requests r on r.id = i.request_id where r.owner_id = '00000000-0000-4000-8000-0000000000a1'), 0,
  'B01: no deposit exists for a request that needs information');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select set_config('test.fixed', public.submit_service_request('10000000-0000-4000-8000-000000000001', 'Sửa ổ cắm bị cháy', 'Quận 1', 'electric')::text, true);
select is((select r.description || '/' || r.service_id || '/' || r.owner_id::text from public.service_requests r where r.id = current_setting('test.fixed')::uuid),
  'Sửa ổ cắm bị cháy/electric/00000000-0000-4000-8000-0000000000a1', 'B01: only the Customer resubmitting with the missing information creates the request, with the corrected content');
select is(public.submit_service_request('10000000-0000-4000-8000-000000000001', 'Sửa ổ cắm bị cháy', 'Quận 1', 'electric')::text, current_setting('test.fixed'),
  'B01: repeating the corrected submission returns the same request');
select throws_ok($$select public.submit_service_request('10000000-0000-4000-8000-000000000001', 'Sửa ổ cắm khác', 'Quận 1', 'electric')$$,
  '22023', 'submission key conflict', 'B01: the same key cannot carry different content');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select public.submit_service_request('10000000-0000-4000-8000-000000000002', 'Cần người xem giúp', 'Quận 1', 'plumber')$$,
  '22023', 'invalid request', 'B02: a service the platform does not offer is refused');
select set_config('test.open', public.submit_service_request('10000000-0000-4000-8000-000000000003', 'Cần người xem giúp', 'Quận 1')::text, true);
reset role;
select is((select count(*)::integer from public.service_requests where owner_id = '00000000-0000-4000-8000-0000000000a1' and submission_key = '10000000-0000-4000-8000-000000000002'), 0,
  'B02: the unsupported service stored nothing');
select is((select count(*)::integer from public.service_quotes where request_id = current_setting('test.open')::uuid), 0,
  'B02: an unclassified request gets no automatic price');
select is((select count(*)::integer from public.service_invitations where request_id = current_setting('test.open')::uuid), 0,
  'B02: an unclassified request invites no Worker');
select is((select count(*)::integer from public.service_dispatch_rounds where request_id = current_setting('test.open')::uuid), 0,
  'B02: an unclassified request starts no dispatch round');
select is((select count(*)::integer from public.service_booking_holds where request_id = current_setting('test.open')::uuid), 0,
  'B02: an unclassified request holds no Worker');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a2","role":"authenticated"}', true);
select throws_ok(format('select public.set_request_service(%L, %L)', current_setting('test.open'), 'water'),
  '42501', 'request unavailable', 'B02: another account cannot classify the Customer''s request');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select is(public.set_request_service(current_setting('test.open')::uuid, 'electric'), 'electric', 'B02: only the owner classifies the request');
reset role;

select * from finish();
rollback;
