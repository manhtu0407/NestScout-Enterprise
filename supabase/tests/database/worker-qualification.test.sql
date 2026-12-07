begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role, email, email_confirmed_at, is_anonymous) values
  ('b0500000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'qual-admin@example.invalid', now(), false),
  ('b0500000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'qual-worker@example.invalid', now(), false),
  ('b0500000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'qual-other@example.invalid', now(), false),
  ('b0500000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'qual-readonly@example.invalid', now(), false);
insert into nestscout_private.admin_read_grants (user_id) values
  ('b0500000-0000-4000-8000-000000000001'), ('b0500000-0000-4000-8000-000000000004');
insert into nestscout_private.admin_access_identity (user_id, email)
values ('b0500000-0000-4000-8000-000000000001', 'qual-admin@example.invalid');
insert into nestscout_private.admin_qualification_grants (user_id) values ('b0500000-0000-4000-8000-000000000001');
insert into auth.sessions (id, user_id, created_at, not_after) values
  ('b0500000-0000-4000-8000-000000000101', 'b0500000-0000-4000-8000-000000000001', now(), now() + interval '1 hour'),
  ('b0500000-0000-4000-8000-000000000102', 'b0500000-0000-4000-8000-000000000002', now(), null),
  ('b0500000-0000-4000-8000-000000000103', 'b0500000-0000-4000-8000-000000000003', now(), null);

create function pg_temp.act_as(p_user uuid, p_session uuid, p_password boolean default true) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated', 'is_anonymous', false,
    'session_id', p_session, 'amr', case when p_password then jsonb_build_array(jsonb_build_object('method', 'password')) else '[]'::jsonb end)::text, true);
  set local role authenticated;
end;
$$;
grant execute on function pg_temp.act_as(uuid, uuid, boolean) to public;

select pg_temp.act_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');

select is((public.my_worker_qualification() ->> 'status'), 'incomplete', 'A signed-in user without a grant enters the workspace as incomplete');
select lives_ok($$select public.save_worker_profile('Qual Worker', 'Electrician', 'District 1', 3, 'About', array['wiring'])$$,
  'An unapproved worker can create a profile');
select lives_ok($$select public.save_worker_coverage(5, array['electric'])$$, 'An unapproved worker can set coverage');
select is((public.my_worker_qualification() ->> 'can_submit')::boolean, false, 'Identity document is still required to submit');
select throws_ok($$select public.submit_worker_qualification()$$, '22023', 'profile incomplete', 'An incomplete profile cannot be submitted');
select throws_ok($$select public.set_worker_accepting(true)$$, '42501', 'worker unavailable', 'An unapproved worker cannot accept work');
select is_empty($$select * from public.worker_offers()$$, 'An unapproved worker sees no offers');
select throws_ok($$select public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', 1, 'approve', null)$$,
  '42501', 'admin access required', 'A worker cannot approve themselves');

reset role;
insert into storage.objects (bucket_id, name, owner) values
  ('worker-documents', 'b0500000-0000-4000-8000-000000000002/id.jpg', 'b0500000-0000-4000-8000-000000000002');
select pg_temp.act_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');
select lives_ok($$select public.add_worker_document('identity', 'b0500000-0000-4000-8000-000000000002/id.jpg', 'Identity card')$$,
  'An unapproved worker can upload documents');
select is((public.my_worker_qualification() ->> 'can_submit')::boolean, true, 'A complete profile can be submitted');
select is((public.submit_worker_qualification() ->> 'status'), 'pending_review', 'Submission becomes pending review');
select throws_ok($$select public.submit_worker_qualification()$$, '22023', 'submission not allowed', 'A pending submission cannot be repeated');
select throws_ok($$select public.set_worker_accepting(true)$$, '42501', 'worker unavailable', 'A pending worker cannot accept work');
reset role;
select is((select count(*)::integer from public.worker_access_grants where user_id = 'b0500000-0000-4000-8000-000000000002'), 0, 'Pending leaves no commercial grant');
select pg_temp.act_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');

select pg_temp.act_as('b0500000-0000-4000-8000-000000000003', 'b0500000-0000-4000-8000-000000000103');
select throws_ok($$select public.admin_worker_qualifications('pending_review', 0)$$, '42501', 'admin access required', 'A customer cannot list applications');

reset role;
select pg_temp.act_as('b0500000-0000-4000-8000-000000000004', 'b0500000-0000-4000-8000-000000000101');
select throws_ok($$select public.admin_worker_qualifications('pending_review', 0)$$, '42501', 'admin access required', 'A read-only identity cannot manage qualifications');

reset role;
select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');
select is((public.admin_worker_qualifications('pending_review', 0) -> 0 ->> 'worker_id'), 'b0500000-0000-4000-8000-000000000002',
  'The designated Admin lists pending applications');
select is((public.admin_worker_qualification_detail('b0500000-0000-4000-8000-000000000002') ->> 'submitted_version')::integer,
  (public.admin_worker_qualification_detail('b0500000-0000-4000-8000-000000000002') ->> 'profile_version')::integer,
  'The review shows the exact submitted version');
select throws_ok($$select public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', 1, 'reject', null)$$,
  '22023', 'invalid request', 'A rejection needs a reason');
select throws_ok($$select public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', 99, 'approve', null)$$,
  '22023', 'stale submission', 'A stale version cannot be approved');
select throws_ok($$select public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000001', 1, 'approve', null)$$,
  '42501', 'self review not allowed', 'The Admin cannot approve their own application');

select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002',
  (public.admin_worker_qualification_detail('b0500000-0000-4000-8000-000000000002') ->> 'submitted_version')::integer,
  'reject', 'Photo unclear') ->> 'status'), 'rejected', 'Rejection records the status');

reset role;
select pg_temp.act_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');
select is((public.my_worker_qualification() ->> 'reason'), 'Photo unclear', 'The worker sees the rejection reason');
select is((public.submit_worker_qualification() ->> 'status'), 'pending_review', 'A rejected worker can resubmit');

reset role;
select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');
select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002',
  (public.admin_worker_qualification_detail('b0500000-0000-4000-8000-000000000002') ->> 'submitted_version')::integer,
  'approve', null) ->> 'status'), 'approved', 'Approval records the status');
reset role;
select is((select status from public.worker_access_grants where user_id = 'b0500000-0000-4000-8000-000000000002'), 'active',
  'Approval activates the existing commercial grant');
select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');
select is(jsonb_array_length(public.admin_worker_qualification_detail('b0500000-0000-4000-8000-000000000002') -> 'history'), 4,
  'The history keeps every decision');

reset role;
select pg_temp.act_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');
select is((public.my_worker_qualification() ->> 'work_available')::boolean, true,
  'An approved worker with a complete profile and identity is operationally eligible without fixture metadata');
select is(public.set_worker_accepting(true), true, 'An approved worker can accept work');
reset role;
select ok(nestscout_private.fixture_worker_dispatchable('b0500000-0000-4000-8000-000000000002'),
  'An approved accepting worker is dispatchable');
select ok(not exists (select 1 from nestscout_private.worker_dispatch_eligibility where user_id = 'b0500000-0000-4000-8000-000000000002'),
  'Dispatch eligibility did not depend on fixture metadata');
select pg_temp.act_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');
select lives_ok($$select public.save_worker_profile('Qual Worker', 'Electrician', 'District 1', 3, 'About', array['wiring'])$$,
  'An approved worker can save an unchanged profile');
select is((public.my_worker_qualification() ->> 'status'), 'approved', 'An unchanged save keeps the approval');
select lives_ok($$select public.save_worker_profile('Qual Worker', 'Electrician', 'District 2', 3, 'About', array['wiring'])$$,
  'An approved worker can edit the profile');
select is((public.my_worker_qualification() ->> 'status'), 'incomplete', 'A material change invalidates the approval');
reset role;
select is((select status from public.worker_access_grants where user_id = 'b0500000-0000-4000-8000-000000000002'), 'revoked',
  'The commercial grant is revoked until re-review');
select pg_temp.act_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');

select is((public.submit_worker_qualification() ->> 'status'), 'pending_review', 'The worker resubmits after the change');

reset role;
select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');
select throws_ok($$select public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', 1, 'suspend', 'Complaint')$$,
  '22023', 'decision not allowed', 'Only an approved worker can be suspended');
select public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002',
  (public.admin_worker_qualification_detail('b0500000-0000-4000-8000-000000000002') ->> 'submitted_version')::integer, 'approve', null);
select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', 1, 'suspend', 'Complaint') ->> 'status'),
  'suspended', 'An approved worker can be suspended');
reset role;
select is((select status from public.worker_access_grants where user_id = 'b0500000-0000-4000-8000-000000000002'), 'revoked',
  'Suspension revokes the commercial grant');
select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');

reset role;
select pg_temp.act_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');
select throws_ok($$select public.submit_worker_qualification()$$, '22023', 'submission not allowed', 'A suspended worker cannot resubmit');
select is((public.my_worker_qualification() ->> 'status'), 'suspended', 'The suspended status persists');
select is((public.my_worker_qualification() ->> 'work_available')::boolean, false, 'A suspended worker is not operationally eligible');
reset role;
select ok(not nestscout_private.fixture_worker_dispatchable('b0500000-0000-4000-8000-000000000002'), 'A suspended worker is not dispatchable');
select pg_temp.act_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');
reset role;
select is((select count(*)::integer from public.worker_documents where worker_id = 'b0500000-0000-4000-8000-000000000002'), 1,
  'Suspension keeps the worker documents');


reset role;
select * from finish();
rollback;
