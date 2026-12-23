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

insert into auth.users (id, aud, role, email, email_confirmed_at, is_anonymous)
select ('b0510000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'authenticated', 'authenticated', 'bulk' || g || '@example.invalid', now(), false
from generate_series(1, 51) g;
insert into nestscout_private.worker_qualifications (user_id, status)
select u.id, 'suspended' from auth.users u where u.email like 'bulk%@example.invalid';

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
select is((public.admin_worker_qualifications('pending_review', 0) -> 'items' -> 0 ->> 'worker_id'), 'b0500000-0000-4000-8000-000000000002',
  'The designated Admin lists pending applications');
select is((public.admin_worker_qualifications('suspended', 0) ->> 'total')::integer, 51, 'The list reports the full count');
select is(jsonb_array_length(public.admin_worker_qualifications('suspended', 0) -> 'items'), 50, 'A page holds fifty applications');
select is((public.admin_worker_qualifications('suspended', 0) ->> 'next_offset')::integer, 50, 'The first page points at the next page');
select is(jsonb_array_length(public.admin_worker_qualifications('suspended', 50) -> 'items'), 1, 'The next page returns the remainder');
select is((public.admin_worker_qualifications('suspended', 50) -> 'next_offset'), 'null'::jsonb, 'The last page has no next offset');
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
  'Approval creates the commercial grant when none exists');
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


select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');
select throws_ok($$select public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', 1, 'approve', null)$$,
  '22023', 'decision not allowed', 'A suspended worker cannot be approved without a reinstatement');
select throws_ok($$select public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', 1, 'reinstate', null)$$,
  '22023', 'invalid request', 'A reinstatement needs a reason');
select throws_ok($$select public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', 99, 'reinstate', 'Cleared')$$,
  '22023', 'stale submission', 'A stale profile cannot be reinstated');
select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', (public.admin_worker_qualification_detail('b0500000-0000-4000-8000-000000000002') ->> 'profile_version')::integer,
  'request_correction', 'Upload a current licence') ->> 'status'), 'incomplete', 'A suspended worker can be sent back for correction');
reset role;
select is((select status from public.worker_access_grants where user_id = 'b0500000-0000-4000-8000-000000000002'), 'revoked', 'A correction request keeps the commercial grant revoked');
select pg_temp.act_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');
select is((public.my_worker_qualification() ->> 'can_submit')::boolean, true, 'The corrected worker can submit again');
select is((public.submit_worker_qualification() ->> 'status'), 'pending_review', 'The corrected worker is re-reviewed');
reset role;
select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');
select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', (public.admin_worker_qualification_detail('b0500000-0000-4000-8000-000000000002') ->> 'submitted_version')::integer,
  'approve', null) ->> 'status'), 'approved', 'The re-review approves the worker');
reset role;
select is((select status from public.worker_access_grants where user_id = 'b0500000-0000-4000-8000-000000000002'), 'active', 'A grant revoked by qualification is restored by re-approval');
select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');
select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', 1, 'suspend', 'Second complaint') ->> 'status'), 'suspended', 'An approved worker can be suspended again');
select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', (public.admin_worker_qualification_detail('b0500000-0000-4000-8000-000000000002') ->> 'profile_version')::integer,
  'reinstate', 'Complaint cleared') ->> 'status'), 'approved', 'A suspended worker can be reinstated');
reset role;
select is((select status from public.worker_access_grants where user_id = 'b0500000-0000-4000-8000-000000000002'), 'active', 'Reinstatement restores the grant that suspension revoked');
select ok(nestscout_private.worker_operationally_eligible('b0500000-0000-4000-8000-000000000002'), 'A reinstated worker is operationally eligible');
update public.worker_access_grants set status = 'revoked', revoked_at = now() where user_id = 'b0500000-0000-4000-8000-000000000002';
select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');
select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', 1, 'suspend', 'Third complaint') ->> 'status'), 'suspended', 'A worker with an unrelated revocation can be suspended');
select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', (public.admin_worker_qualification_detail('b0500000-0000-4000-8000-000000000002') ->> 'profile_version')::integer,
  'reinstate', 'Complaint cleared') ->> 'status'), 'approved', 'The same worker can be reinstated');
reset role;
select is((select status from public.worker_access_grants where user_id = 'b0500000-0000-4000-8000-000000000002'), 'revoked', 'Approval never overrides an unrelated revocation');
select ok(not nestscout_private.worker_operationally_eligible('b0500000-0000-4000-8000-000000000002'), 'A qualified worker without an active grant is not operationally eligible');
update public.worker_access_grants set status = 'active', revoked_at = null where user_id = 'b0500000-0000-4000-8000-000000000002';
select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');
select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', 1, 'suspend', 'Fourth complaint') ->> 'status'), 'suspended', 'A worker can be suspended after the grant is reactivated');
reset role;
select is((select status from public.worker_access_grants where user_id = 'b0500000-0000-4000-8000-000000000002'), 'revoked', 'Suspension revoked the grant again');
update public.worker_access_grants set status = 'revoked', revoked_at = now() + interval '1 second' where user_id = 'b0500000-0000-4000-8000-000000000002';
select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');
select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', (public.admin_worker_qualification_detail('b0500000-0000-4000-8000-000000000002') ->> 'profile_version')::integer,
  'reinstate', 'Cleared') ->> 'status'), 'approved', 'Reinstatement succeeds after an operator re-revoked the grant');
reset role;
select is((select status from public.worker_access_grants where user_id = 'b0500000-0000-4000-8000-000000000002'), 'revoked', 'Re-approval never overrides an operator revocation made after the qualification revoked the grant');
select ok(not nestscout_private.worker_operationally_eligible('b0500000-0000-4000-8000-000000000002'), 'The operator revocation keeps the worker ineligible');
select ok(nestscout_private.worker_qualified('b0500000-0000-4000-8000-000000000002'), 'The qualification itself stays approved');
delete from public.worker_access_grants where user_id = 'b0500000-0000-4000-8000-000000000002';
select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');
select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', 1, 'suspend', 'Fifth complaint') ->> 'status'), 'suspended', 'A worker whose grant an operator deleted can be suspended');
select is((public.admin_decide_worker_qualification('b0500000-0000-4000-8000-000000000002', (public.admin_worker_qualification_detail('b0500000-0000-4000-8000-000000000002') ->> 'profile_version')::integer,
  'reinstate', 'Cleared') ->> 'status'), 'approved', 'Reinstatement succeeds after an operator deleted the grant');
reset role;
select is((select count(*) from public.worker_access_grants where user_id = 'b0500000-0000-4000-8000-000000000002')::integer, 0, 'Re-approval never recreates a grant an operator deleted');
insert into public.worker_access_grants (user_id, status) values ('b0500000-0000-4000-8000-000000000002', 'active');
select ok(nestscout_private.worker_operationally_eligible('b0500000-0000-4000-8000-000000000002'), 'An operator can restore the grant independently');
select is((select count(*) from nestscout_private.worker_grant_claims where user_id = 'b0500000-0000-4000-8000-000000000002' and revoked)::integer, 0, 'An independent restoration leaves no qualification claim');

create function pg_temp.claims_as(p_user uuid, p_session uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated', 'is_anonymous', false, 'session_id', p_session)::text, true);
end;
$$;
select pg_temp.claims_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');
select ok(nestscout_private.current_worker_eligible(), 'A live session passes the eligibility boundary');
select is(nestscout_private.lock_current_worker(), 'b0500000-0000-4000-8000-000000000002'::uuid, 'A live session locks the eligible worker');
select pg_temp.claims_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000199');
select ok(not nestscout_private.current_worker_eligible(), 'A token without a session fails the eligibility boundary');
select throws_ok($$select nestscout_private.lock_current_worker()$$, '42501', 'worker unavailable', 'A token without a session cannot lock the worker');
update auth.sessions set not_after = now() - interval '1 second' where id = 'b0500000-0000-4000-8000-000000000102';
select pg_temp.claims_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');
select ok(not nestscout_private.current_worker_eligible(), 'An expired session fails the eligibility boundary');
select throws_ok($$select nestscout_private.lock_current_worker()$$, '42501', 'worker unavailable', 'An expired session cannot lock the worker');
update auth.sessions set not_after = null where id = 'b0500000-0000-4000-8000-000000000102';
update auth.users set banned_until = now() + interval '1 day' where id = 'b0500000-0000-4000-8000-000000000002';
select ok(not nestscout_private.current_worker_eligible(), 'A banned account fails the eligibility boundary');
select throws_ok($$select nestscout_private.lock_current_worker()$$, '42501', 'worker unavailable', 'A banned account cannot lock the worker');
update auth.users set banned_until = null where id = 'b0500000-0000-4000-8000-000000000002';
select ok(nestscout_private.current_worker_eligible(), 'A restored account passes the eligibility boundary again');
select pg_temp.act_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000199');
select throws_ok($$select public.set_worker_accepting(false)$$, '42501', 'worker unavailable', 'A token whose session never existed cannot reach the worker workspace');
reset role;
delete from auth.sessions where id = 'b0500000-0000-4000-8000-000000000102';
select pg_temp.act_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');
select throws_ok($$select public.set_worker_accepting(false)$$, '42501', 'worker unavailable', 'A token whose session was revoked cannot reach the worker workspace');
reset role;
select pg_temp.claims_as('b0500000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000102');
select ok(not nestscout_private.current_worker_eligible(), 'A revoked session fails the eligibility boundary');
delete from auth.users where id = 'b0500000-0000-4000-8000-000000000001';
select ok(nestscout_private.worker_qualified('b0500000-0000-4000-8000-000000000002'), 'Approval survives deletion of the approving Admin account');
select ok((select count(*) from nestscout_private.worker_qualification_decisions where worker_id = 'b0500000-0000-4000-8000-000000000002' and actor_id = 'b0500000-0000-4000-8000-000000000001') > 0,
  'The decision history keeps the deleted approver identifier');

reset role;
insert into auth.users (id, aud, role, email, email_confirmed_at, is_anonymous) values
  ('b0500000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'qual-admin@example.invalid', now(), false);
insert into nestscout_private.admin_read_grants (user_id) values ('b0500000-0000-4000-8000-000000000001') on conflict do nothing;
insert into nestscout_private.admin_access_identity (user_id, email) values ('b0500000-0000-4000-8000-000000000001', 'qual-admin@example.invalid') on conflict do nothing;
insert into nestscout_private.admin_qualification_grants (user_id) values ('b0500000-0000-4000-8000-000000000001') on conflict do nothing;
insert into auth.sessions (id, user_id, created_at, not_after) values
  ('b0500000-0000-4000-8000-000000000101', 'b0500000-0000-4000-8000-000000000001', now(), now() + interval '1 hour') on conflict (id) do nothing;
insert into public.service_requests (id, owner_id, submission_key, description) values
  ('b0520000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000003', gen_random_uuid(), 'Conduct review');
insert into nestscout_private.conduct_events (id, user_id, role, kind, points, job_id, request_id, appeal_note, appealed_at) values
  ('b0530000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000002', 'worker', 'no_show', 2, gen_random_uuid(), 'b0520000-0000-4000-8000-000000000001', 'I was there', now()),
  ('b0530000-0000-4000-8000-000000000002', 'b0500000-0000-4000-8000-000000000002', 'worker', 'no_show', 2, gen_random_uuid(), 'b0520000-0000-4000-8000-000000000001', null, null),
  ('b0530000-0000-4000-8000-000000000003', 'b0500000-0000-4000-8000-000000000002', 'worker', 'late_withdrawal', 1, gen_random_uuid(), 'b0520000-0000-4000-8000-000000000001', null, null),
  ('b0530000-0000-4000-8000-000000000004', 'b0500000-0000-4000-8000-000000000001', 'worker', 'late_withdrawal', 1, gen_random_uuid(), 'b0520000-0000-4000-8000-000000000001', null, null),
  ('b0530000-0000-4000-8000-000000000005', 'b0500000-0000-4000-8000-000000000003', 'customer', 'late_cancel', 0, gen_random_uuid(), 'b0520000-0000-4000-8000-000000000001', null, null);
select pg_temp.act_as('b0500000-0000-4000-8000-000000000003', 'b0500000-0000-4000-8000-000000000103');
select throws_ok($$select public.admin_quality_review()$$, '42501', 'admin access required', 'A customer cannot open the quality review');
reset role;
select pg_temp.act_as('b0500000-0000-4000-8000-000000000001', 'b0500000-0000-4000-8000-000000000101');
select set_config('test.review', public.admin_quality_review()::text, true);
select is(current_setting('test.review')::jsonb -> 'appeals' -> 0 ->> 'note', 'I was there', 'The Admin sees the pending appeal');
select results_eq($$select w ->> 'points', w ->> 'review_required' from jsonb_array_elements(current_setting('test.review')::jsonb -> 'workers') w
  where w ->> 'worker_id' = 'b0500000-0000-4000-8000-000000000002'$$, $$values ('5', 'true')$$, 'Five points ask for an Admin review');
select is(current_setting('test.review')::jsonb -> 'customers' -> 0 ->> 'late_cancels', '1', 'The Admin sees late customer cancellations');
select results_eq($$select m ->> 'worker_no_shows', m ->> 'customer_late_cancels' from jsonb_array_elements(current_setting('test.review')::jsonb -> 'months') m limit 1$$,
  $$values ('2', '1')$$, 'The current month counts both sides');
select throws_ok($$select public.admin_decide_conduct_event('b0530000-0000-4000-8000-000000000004', 'voided', 'Mine')$$, '42501', 'self review not allowed', 'An Admin cannot clear their own points');
select throws_ok($$select public.admin_decide_conduct_event('b0530000-0000-4000-8000-000000000002', 'kept', 'No appeal')$$, '22023', 'decision not allowed', 'Points without an appeal need no confirmation');
select is(public.admin_decide_conduct_event('b0530000-0000-4000-8000-000000000001', 'voided', 'Photo proves arrival'), 'voided', 'The Admin removes the points');
select throws_ok($$select public.admin_decide_conduct_event('b0530000-0000-4000-8000-000000000001', 'kept', 'Changed')$$, '22023', 'decision not allowed', 'A decision is final');
reset role;
select is(nestscout_private.worker_conduct_points('b0500000-0000-4000-8000-000000000002', clock_timestamp()), 3, 'Removed points no longer count');
select is((select count(*)::integer from public.notifications where kind = 'conduct_notice' and recipient_id = 'b0500000-0000-4000-8000-000000000002'), 1, 'The Worker is told the decision');


select * from finish();
rollback;
