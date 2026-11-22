begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-0000000000b2', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values ('00000000-0000-4000-8000-0000000000b2');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active)
values ('00000000-0000-4000-8000-0000000000b2', 'local_fixture', true);
insert into public.service_requests (id, owner_id, submission_key, description) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000001', 'Pending quote'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000002', 'Offer fixture'),
  ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-000000000003', 'Scope fixture');
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by) values
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 1, 'Fixture terms', 100, 'VND', now() + interval '1 day', null, null),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 1, 'Fixture offer', 100, 'VND', now() + interval '1 day', now(), '00000000-0000-4000-8000-0000000000a1'),
  ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003', 1, 'Old scope', 100, 'VND', now() + interval '1 day', now(), '00000000-0000-4000-8000-0000000000a1');
insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state) values
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000b2', now() + interval '1 day', 'open'),
  ('40000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000b2', now() + interval '1 day', 'accepted');
insert into public.service_jobs (id, request_id, quote_id, invitation_id, worker_id, stage, version)
values ('50000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', '30000000-0000-4000-8000-000000000003',
  '40000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000b2', 'working', 1);
insert into public.service_scope_changes (id, job_id, proposed_by, proposal_key, proposed_from_version, sequence, old_scope, old_amount_minor,
  new_scope, new_amount_minor, currency, rationale, basis)
values ('60000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b2',
  '70000000-0000-4000-8000-000000000001', 1, 1, 'Old scope', 100, 'New scope', 150, 'VND', 'Fixture rationale', 'local_fixture');
update nestscout_private.booking_v3_settings set enabled = true where singleton;
grant insert on nestscout_private.kael_approvals to service_role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
reset role;
set role service_role;
select throws_ok($$update public.service_quotes set accepted_at = now(), accepted_by = '00000000-0000-4000-8000-0000000000a1'
  where id = '30000000-0000-4000-8000-000000000001'$$,
  '22023', 'production pricing unavailable', 'The database refuses fixture-priced quote acceptance');
select throws_ok($$insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
  values ('30000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001', 3, 'Fixture terms', 100, 'VND',
    now() + interval '1 day', now(), '00000000-0000-4000-8000-0000000000a1')$$,
  '22023', 'production pricing unavailable', 'The database refuses a directly inserted accepted quote');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select is((select accepted_at from public.service_quotes where id = '30000000-0000-4000-8000-000000000001'), null::timestamptz,
  'A rejected fixture quote acceptance leaves the quote pending');
select lives_ok($$select public.reject_service_quote('30000000-0000-4000-8000-000000000001', 1)$$,
  'The Customer can reject the same fixture-priced quote');
reset role;
set role service_role;
select throws_ok($$update public.service_scope_changes set decision = 'approved'
  where id = '60000000-0000-4000-8000-000000000001'$$,
  '22023', 'production pricing unavailable', 'The database refuses fixture-priced scope approval');
select throws_ok($$insert into public.service_scope_changes (id, job_id, proposed_by, proposal_key, proposed_from_version, sequence, old_scope, old_amount_minor,
    new_scope, new_amount_minor, currency, rationale, basis, decision)
  values ('60000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b2',
    '70000000-0000-4000-8000-000000000002', 1, 2, 'Old scope', 100, 'New scope', 150, 'VND', 'Fixture rationale', 'local_fixture', 'approved')$$,
  '22023', 'production pricing unavailable', 'The database refuses a directly inserted approved scope proposal');
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select is((select decision from public.service_scope_changes where id = '60000000-0000-4000-8000-000000000001'), 'pending',
  'Rejected scope approval leaves the proposal pending');
select lives_ok($$select public.decide_service_scope('60000000-0000-4000-8000-000000000001', 1, 1, 'rejected')$$,
  'The Customer can reject fixture-priced scope');
reset role;
set role service_role;
select throws_ok($$insert into public.service_scope_changes (job_id, proposed_by, proposal_key, proposed_from_version, sequence, old_scope, old_amount_minor,
    new_scope, new_amount_minor, currency, rationale, basis)
  values ('50000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b2',
    gen_random_uuid(), 2, 2, 'Old scope', 100, 'New scope', 150, 'VND', 'Fixture rationale', 'local_fixture')$$,
  '22023', 'production pricing unavailable', 'The database refuses a directly inserted pending fixture-priced scope proposal');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', true);
select lives_ok($$select public.decline_service_invitation('40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 1)$$,
  'The Worker can decline the fixture-priced offer');
reset role;

set role service_role;
select throws_ok($$update public.service_invitations set state = 'accepted' where id = '40000000-0000-4000-8000-000000000001'$$,
  '22023', 'production pricing unavailable', 'The database refuses a fixture-priced Worker acceptance');
select throws_ok($$insert into public.service_invitations (id, request_id, quote_id, worker_id, expires_at, state)
  values ('40000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-0000000000b2', now() + interval '1 day', 'accepted')$$,
  '22023', 'production pricing unavailable', 'The database refuses a directly inserted accepted Worker invitation');
select throws_ok($$insert into public.service_booking_holds (request_id, invitation_id, quote_id, quote_version, owner_id, worker_id, hold_key, expires_at)
  values ('10000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 1,
    '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000b2', gen_random_uuid(), now() + interval '1 day')$$,
  '22023', 'production pricing unavailable', 'The database refuses to create a fixture-priced booking hold');
select throws_ok($$insert into public.service_booking_holds (request_id, invitation_id, quote_id, quote_version, owner_id, worker_id, hold_key, state, expires_at, resolved_at)
  values ('10000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 1,
    '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000b2', gen_random_uuid(), 'confirmed', now() + interval '1 day', now())$$,
  '22023', 'production pricing unavailable', 'The database refuses a directly inserted confirmed fixture-priced booking hold');
reset role;

select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'service_quote_decision',
  jsonb_build_object('quote_id', '30000000-0000-4000-8000-000000000001', 'quote_version', 1, 'decision', 'accepted', 'pricing_basis', 'local_fixture')),
  'Database Kael policy refuses affirmative quote effects');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000b2', 'worker_offer_decision',
  jsonb_build_object('invitation_id', '40000000-0000-4000-8000-000000000001', 'quote_id', '30000000-0000-4000-8000-000000000002',
    'quote_version', 1, 'decision', 'accept', 'pricing_basis', 'local_fixture')),
  'Database Kael policy refuses affirmative Worker offer effects');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'scope_change_decision',
  jsonb_build_object('proposal_id', '60000000-0000-4000-8000-000000000001', 'job_id', '50000000-0000-4000-8000-000000000001',
    'job_version', 1, 'sequence', 1, 'old_amount_minor', 100, 'new_amount_minor', 150, 'currency', 'VND', 'decision', 'approved',
    'pricing_basis', 'local_fixture', 'terms_digest', encode(sha256(convert_to('Old scope' || E'\n' || 'New scope' || E'\n' || 'Fixture rationale', 'UTF8')), 'hex'))),
  'Database Kael policy refuses fixture-priced scope approvals');
select ok(not nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'scope_change_decision',
  jsonb_build_object('proposal_id', '60000000-0000-4000-8000-000000000001', 'job_id', '50000000-0000-4000-8000-000000000001',
    'job_version', 1, 'sequence', 1, 'old_amount_minor', 100, 'new_amount_minor', 150, 'currency', 'VND', 'decision', 'rejected',
    'pricing_basis', 'missing', 'terms_digest', encode(sha256(convert_to('Old scope' || E'\n' || 'New scope' || E'\n' || 'Fixture rationale', 'UTF8')), 'hex'))),
  'A modified or missing basis cannot be substituted into a Kael scope fingerprint');
insert into public.service_scope_changes (id, job_id, proposed_by, proposal_key, proposed_from_version, sequence, old_scope, old_amount_minor,
  new_scope, new_amount_minor, currency, rationale, basis)
values ('60000000-0000-4000-8000-000000000000', '50000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000b2',
  '70000000-0000-4000-8000-000000000000', 2, 2, 'Old scope', 100, 'Retained scope', 150, 'VND', 'Fixture rationale', 'local_fixture');

select ok(nestscout_private.kael_effect_target_valid('00000000-0000-4000-8000-0000000000a1', 'scope_change_decision',
  jsonb_build_object('proposal_id', '60000000-0000-4000-8000-000000000000', 'job_id', '50000000-0000-4000-8000-000000000001',
    'job_version', 2, 'sequence', 2, 'old_amount_minor', 100, 'new_amount_minor', 150, 'currency', 'VND', 'decision', 'rejected',
    'pricing_basis', 'local_fixture', 'terms_digest', encode(sha256(convert_to('Old scope' || E'\n' || 'Retained scope' || E'\n' || 'Fixture rationale', 'UTF8')), 'hex'))),
  'Kael can still target a rejection when the basis and terms match');

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set role service_role;
select throws_ok($$insert into nestscout_private.kael_approvals (owner_id, task_id, run_id, tool, args, fingerprint, summary, details, task_version, expires_at)
  values ('00000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001',
    'scope_change_decision', '{"decision":"approved","proposal_id":"60000000-0000-4000-8000-000000000001","pricing_basis":"local_fixture"}',
    repeat('a', 64), 'Approve fixture scope', '{}'::jsonb, 1, now() + interval '10 minutes')$$,
  '22023', 'production pricing unavailable', 'The Kael approval table rejects fixture-priced affirmative effects independently');
reset role;

select * from finish();
rollback;
