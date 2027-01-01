begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role) values
  ('99000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated'),
  ('99000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated'),
  ('99000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated'),
  ('99000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated');
insert into public.worker_access_grants (user_id) values
  ('99000000-0000-4000-8000-000000000002'), ('99000000-0000-4000-8000-000000000003');
insert into nestscout_private.worker_dispatch_eligibility (user_id, basis, active) values
  ('99000000-0000-4000-8000-000000000002', 'local_fixture', true),
  ('99000000-0000-4000-8000-000000000003', 'local_fixture', true);
insert into public.worker_public_profiles (worker_id, display_name, trade, area, experience_years, about, skills, service_ids, accepting_jobs) values
  ('99000000-0000-4000-8000-000000000002', 'Worker One', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true),
  ('99000000-0000-4000-8000-000000000003', 'Worker Two', 'Electrical', 'Quận 1', 3, 'Electrical work', array['Electrical'], array['electric'], true);
insert into nestscout_private.operator_grants (user_id, basis, reference, expires_at) values
  ('99000000-0000-4000-8000-000000000004', 'beta_program', 'branch-fixture', now() + interval '30 days');

insert into public.service_requests (id, owner_id, submission_key, description, location, service_id)
  select ('99100000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '99000000-0000-4000-8000-000000000001',
    ('99200000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'Branch request ' || n, 'Quận 1', 'electric'
  from generate_series(1, 11) n;
insert into public.service_quotes (id, request_id, version, scope, amount_minor, currency, expires_at, accepted_at, accepted_by)
  select ('99300000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, ('99100000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 1, 'Scope ' || n,
    300000, 'VND', now() + interval '1 day', now(), '99000000-0000-4000-8000-000000000001'
  from generate_series(1, 11) n;

update nestscout_private.booking_v3_settings set enabled = true;
update nestscout_private.auto_dispatch_settings set enabled = true, max_active_jobs_per_worker = 12;
update nestscout_private.booking_merchant_policy set enabled = true, deposit_rate_bps = 1000,
  processor_contract_id = 'fixture-contract', verified_merchant_id = 'fixture-merchant', sandbox = true,
  refund_terms_version = 'fixture-refund-v1', refund_terms = 'Fixture refund terms';

create function public.tst_as(p_sub text) returns void language sql as $$
  select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', p_sub), true);
$$;
create function public.tst_service() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true);
$$;
create function public.tst_invite(p_n integer, p_worker integer) returns uuid language plpgsql security definer as $$
declare
  v_id uuid;
begin
  insert into public.service_invitations (request_id, quote_id, worker_id, expires_at)
    values (('99100000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid, ('99300000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid,
      ('99000000-0000-4000-8000-00000000000' || p_worker)::uuid, now() + interval '2 hours') returning id into v_id;
  return v_id;
end;
$$;
create function public.tst_booked(p_n integer) returns uuid language plpgsql security definer as $$
declare
  v_invitation uuid := public.tst_invite(p_n, 2);
  v_hold uuid;
  v_state jsonb;
  v_reference uuid;
begin
  perform public.tst_as('99000000-0000-4000-8000-000000000002');
  v_hold := public.create_booking_hold(v_invitation, ('99300000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid, 1, gen_random_uuid());
  perform public.tst_as('99000000-0000-4000-8000-000000000001');
  v_state := public.prepare_service_deposit(v_hold);
  perform public.consent_to_service_deposit((v_state ->> 'id')::uuid, v_state ->> 'terms_hash', gen_random_uuid());
  select i.reference into v_reference from public.service_deposit_intents i where i.id = (v_state ->> 'id')::uuid;
  perform public.tst_service();
  perform public.record_payment_evidence('sandbox', 'br-' || p_n, repeat('d', 64), 'payment_received', 'deposit', 'fixture-contract',
    'fixture-merchant', v_reference, (v_state ->> 'amount_minor')::bigint, 'VND', now(), true);
  return (select j.id from public.service_jobs j where j.request_id = ('99100000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid);
end;
$$;
create function public.tst_step(p_job uuid, p_next text) returns void language plpgsql as $$
begin
  perform public.tst_as('99000000-0000-4000-8000-000000000002');
  perform public.advance_service_job(p_job, (select j.version from public.service_jobs j where j.id = p_job), p_next);
end;
$$;
create function public.tst_ver(p_job uuid) returns integer language sql as $$ select j.version from public.service_jobs j where j.id = p_job; $$;
grant execute on function public.tst_as(text), public.tst_service(), public.tst_invite(integer, integer), public.tst_booked(integer),
  public.tst_step(uuid, text), public.tst_ver(uuid) to authenticated, service_role;

set local role authenticated;
select set_config('test.job1', public.tst_booked(1)::text, true);
select set_config('test.job2', public.tst_booked(2)::text, true);
select set_config('test.job3', public.tst_booked(3)::text, true);
select set_config('test.job4', public.tst_booked(4)::text, true);
select set_config('test.job5', public.tst_booked(5)::text, true);
reset role;
select is((select count(*)::integer from public.service_jobs j where j.request_id::text like '99100000%'), 5, 'Five bookings were confirmed from verified deposits');

set local role authenticated;
select public.tst_step(current_setting('test.job1')::uuid, 'en_route');
select public.tst_as('99000000-0000-4000-8000-000000000002');
select ok(public.report_service_job(current_setting('test.job1')::uuid, public.tst_ver(current_setting('test.job1')::uuid), gen_random_uuid(), 'delay', 'Traffic') is not null,
  'B05: the Worker reports a delay while en route');
select set_config('test.change1', public.request_job_change(current_setting('test.job1')::uuid, 'reschedule', now() + interval '3 hours', 'Traffic delay')::text, true);
select public.tst_as('99000000-0000-4000-8000-000000000001');
select is(public.decide_job_change(current_setting('test.change1')::uuid, 'agreed'), 'agreed', 'B05: the Customer agrees to the new time');
reset role;
select ok((select r.preferred_visit_at > now() + interval '2 hours' from public.service_requests r where r.id = '99100000-0000-4000-8000-000000000001'),
  'An agreed reschedule moves the visit time');
select ok(exists (select 1 from public.service_job_events e where e.job_id = current_setting('test.job1')::uuid and e.event = 'rescheduled'), 'The reschedule is recorded as a job event');
select is((select count(*)::integer from public.service_jobs where id = current_setting('test.job1')::uuid), 1, 'A reschedule keeps the same single job');

set local role authenticated;
select public.tst_step(current_setting('test.job2')::uuid, 'en_route');
select public.tst_step(current_setting('test.job2')::uuid, 'arrived');
select public.tst_as('99000000-0000-4000-8000-000000000002');
select ok(public.report_service_job(current_setting('test.job2')::uuid, public.tst_ver(current_setting('test.job2')::uuid), gen_random_uuid(), 'customer_absent', 'Nobody answered') is not null,
  'B06: the Worker reports the Customer absent');
select throws_ok(format('select public.advance_service_job(%L, %s, %L)', current_setting('test.job2'), public.tst_ver(current_setting('test.job2')::uuid), 'working'),
  '22023', 'absence recovery policy required', 'B06: work cannot start while the absence is unresolved');
select set_config('test.change2', public.request_job_change(current_setting('test.job2')::uuid, 'reschedule', now() + interval '1 day', 'Customer back tomorrow')::text, true);
select public.tst_as('99000000-0000-4000-8000-000000000001');
select is(public.decide_job_change(current_setting('test.change2')::uuid, 'agreed'), 'agreed', 'B06: both parties agree a new time');
reset role;
select is((select stage from public.service_jobs where id = current_setting('test.job2')::uuid), 'assigned', 'The job returns to assigned for the new time');
select ok((select resolved_at is not null from public.service_job_reports where job_id = current_setting('test.job2')::uuid and kind = 'customer_absent'), 'The absence report is kept and marked resolved');
set local role authenticated;
select public.tst_step(current_setting('test.job2')::uuid, 'en_route');
select public.tst_step(current_setting('test.job2')::uuid, 'arrived');
select public.tst_step(current_setting('test.job2')::uuid, 'working');
reset role;
select is((select stage from public.service_jobs where id = current_setting('test.job2')::uuid), 'working', 'Work starts after the agreed reschedule');

set local role authenticated;
select public.tst_as('99000000-0000-4000-8000-000000000002');
select set_config('test.change3', public.request_job_change(current_setting('test.job3')::uuid, 'cancel', null, 'Cannot attend')::text, true);
select public.tst_as('99000000-0000-4000-8000-000000000001');
select is(public.decide_job_change(current_setting('test.change3')::uuid, 'agreed'), 'agreed', 'An agreed cancellation is executed');
reset role;
select is((select count(*)::integer from public.service_jobs where id = current_setting('test.job3')::uuid), 0, 'The cancelled job is removed');
select ok((select cancelled_at is not null from public.service_requests where id = '99100000-0000-4000-8000-000000000003'), 'The request is cancelled and is not dispatched again');
select is((select count(*)::integer from public.service_job_releases where request_id = '99100000-0000-4000-8000-000000000003' and reason = 'agreed_cancellation'), 1,
  'The cancelled job is archived with its reason');
select is((select r.amount_minor from nestscout_private.service_refunds r join public.service_deposit_intents i on i.id = r.intent_id
  where i.request_id = '99100000-0000-4000-8000-000000000003' and r.reason = 'booking_released'), 30000::bigint, 'The verified deposit is queued for refund in full, with no invented fee');
select is((select status from public.service_deposit_intents where request_id = '99100000-0000-4000-8000-000000000003'), 'unwound', 'The deposit intent is unwound');
select is((select count(*)::integer from public.service_invitations where request_id = '99100000-0000-4000-8000-000000000003' and state = 'open'), 0, 'No invitation stays open');
select is((select count(*)::integer from public.notifications where request_id = '99100000-0000-4000-8000-000000000003' and kind = 'change_decided'), 1, 'The counterparty is told once');

set local role authenticated;
select public.tst_step(current_setting('test.job4')::uuid, 'en_route');
select public.tst_step(current_setting('test.job4')::uuid, 'arrived');
select public.tst_step(current_setting('test.job4')::uuid, 'working');
select public.tst_as('99000000-0000-4000-8000-000000000001');
select throws_ok(format('select public.request_job_change(%L, %L, null, %L)', current_setting('test.job4'), 'cancel', 'Changed my mind'),
  '22023', 'cancellation not allowed at this stage', 'A cancellation nobody could agree to is not proposed once work started');
select throws_ok(format('select public.request_job_change(%L, %L, now() + interval ''1 day'', %L)', current_setting('test.job4'), 'reschedule', 'Changed my mind'),
  '22023', 'reschedule not allowed at this stage', 'A new time nobody could agree to is not proposed once work started');
reset role;
with left_open as (insert into public.job_change_requests (job_id, requested_by, kind, reason)
  values (current_setting('test.job4')::uuid, '99000000-0000-4000-8000-000000000001', 'cancel', 'Sent before work started') returning id)
select set_config('test.change4', id::text, true) from left_open;
select ok(not nestscout_private.kael_effect_target_valid('99000000-0000-4000-8000-000000000001', 'job_change_request',
  jsonb_build_object('job_id', current_setting('test.job4'), 'job_version', 4, 'kind', 'cancel', 'proposed_for', '', 'reason', '')), 'Kael cannot open a cancellation card once work started');
select ok(not nestscout_private.kael_effect_target_valid('99000000-0000-4000-8000-000000000002', 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.change4'), 'job_id', current_setting('test.job4'), 'job_version', 4, 'decision', 'agreed')), 'Kael cannot open an agreement the database would refuse');
select ok(nestscout_private.kael_effect_target_valid('99000000-0000-4000-8000-000000000002', 'job_change_decision',
  jsonb_build_object('change_id', current_setting('test.change4'), 'job_id', current_setting('test.job4'), 'job_version', 4, 'decision', 'declined')), 'Declining an outdated proposal stays possible');
set local role authenticated;
select public.tst_as('99000000-0000-4000-8000-000000000002');
select throws_ok(format('select public.decide_job_change(%L, %L)', current_setting('test.change4'), 'agreed'),
  '22023', 'cancellation not allowed at this stage', 'Started work cannot be cancelled by a simple agreement');
reset role;
select is((select status from public.job_change_requests where id = current_setting('test.change4')::uuid), 'pending', 'The refused agreement leaves the request pending');
select is((select count(*)::integer from public.service_jobs where id = current_setting('test.job4')::uuid), 1, 'The started job is untouched');
select is((select count(*)::integer from nestscout_private.service_refunds r join public.service_deposit_intents i on i.id = r.intent_id where i.request_id = '99100000-0000-4000-8000-000000000004'), 0,
  'No refund is created for a refused cancellation');

update public.service_jobs set created_at = now() - interval '3 days' where id = current_setting('test.job5')::uuid;
set local role authenticated;
select public.tst_as('99000000-0000-4000-8000-000000000001');
select is(public.request_service_reassignment('99100000-0000-4000-8000-000000000005', gen_random_uuid(), 'Worker never came') ->> 'outcome', 'released',
  'B05: the Customer replaces a Worker who never arrived');
reset role;
select is((select r.amount_minor from nestscout_private.service_refunds r join public.service_deposit_intents i on i.id = r.intent_id
  where i.request_id = '99100000-0000-4000-8000-000000000005' and r.reason = 'booking_released'), 30000::bigint, 'The Worker no-show queues the full deposit for refund');
select is((select count(*)::integer from public.service_jobs where request_id = '99100000-0000-4000-8000-000000000005'), 0, 'The no-show job is removed so a replacement can be booked');

create function public.tst_submit(p_job uuid) returns uuid language plpgsql as $$
begin
  perform public.tst_as('99000000-0000-4000-8000-000000000002');
  return public.submit_service_work(p_job, public.tst_ver(p_job), gen_random_uuid(), 'Evidence');
end;
$$;
create function public.tst_decide(p_submission uuid, p_decision text) returns void language plpgsql as $$
begin
  perform public.tst_as('99000000-0000-4000-8000-000000000001');
  perform public.decide_service_submission(p_submission,
    (select j.version from public.service_jobs j join public.service_submissions s on s.job_id = j.id where s.id = p_submission),
    p_decision, case when p_decision = 'accepted' then null else 'Reason' end);
end;
$$;
grant execute on function public.tst_submit(uuid), public.tst_decide(uuid, text) to authenticated;

set local role authenticated;
select set_config('test.job6', public.tst_booked(6)::text, true);
select set_config('test.job7', public.tst_booked(7)::text, true);
select set_config('test.job8', public.tst_booked(8)::text, true);
select public.tst_step(current_setting('test.job6')::uuid, 'en_route');
select public.tst_step(current_setting('test.job6')::uuid, 'arrived');
select public.tst_step(current_setting('test.job6')::uuid, 'working');
select public.tst_as('99000000-0000-4000-8000-000000000002');
select set_config('test.scope6', public.propose_service_scope(current_setting('test.job6')::uuid, public.tst_ver(current_setting('test.job6')::uuid), gen_random_uuid(),
  'Extra wiring found', 400000, 'Hidden damage behind the wall')::text, true);
select throws_ok(format('select public.submit_service_work(%L, %s, gen_random_uuid(), %L)', current_setting('test.job6'), public.tst_ver(current_setting('test.job6')::uuid), 'Evidence'),
  '22023', 'scope decision pending', 'B11: work cannot be submitted while a scope change is undecided');
select public.tst_as('99000000-0000-4000-8000-000000000001');
select lives_ok(format('select public.decide_service_scope(%L, %s, 1, %L)', current_setting('test.scope6'), public.tst_ver(current_setting('test.job6')::uuid), 'approved'),
  'B11: the Customer approves the exact revised scope and price');
select public.tst_decide(public.tst_submit(current_setting('test.job6')::uuid), 'accepted');
reset role;
select is((select agreed_minor || '/' || deposit_credit_minor || '/' || balance_due_minor from nestscout_private.job_settlements where job_id = current_setting('test.job6')::uuid),
  '400000/30000/370000', 'B11: settlement uses the approved revised price and credits the deposit');
select is((select amount_minor from public.service_quotes where request_id = '99100000-0000-4000-8000-000000000006' and version = 1), 300000::bigint,
  'B11: the original quote is preserved unchanged');
select is((select count(*)::integer from public.service_scope_changes where job_id = current_setting('test.job6')::uuid and old_amount_minor = 300000 and new_amount_minor = 400000), 1,
  'B11: the scope history records the old and new price');

set local role authenticated;
select public.tst_step(current_setting('test.job7')::uuid, 'en_route');
select public.tst_step(current_setting('test.job7')::uuid, 'arrived');
select public.tst_step(current_setting('test.job7')::uuid, 'working');
select public.tst_as('99000000-0000-4000-8000-000000000002');
select is(public.pause_service_job(current_setting('test.job7')::uuid, public.tst_ver(current_setting('test.job7')::uuid), 'safety_concern'), public.tst_ver(current_setting('test.job7')::uuid),
  'B12: the Worker pauses unsafe work');
select throws_ok(format('select public.advance_service_job(%L, %s, %L)', current_setting('test.job7'), public.tst_ver(current_setting('test.job7')::uuid), 'working'),
  '22023', 'invalid transition', 'B12: a safety pause cannot be bypassed by advancing');
select throws_ok(format('select public.release_service_job(%L, %s, gen_random_uuid(), %L, null)', current_setting('test.job7'), public.tst_ver(current_setting('test.job7')::uuid), 'unavailable'),
  '22023', 'release not allowed at this stage', 'B12: a paused started job cannot be released away');
select throws_ok(format('select public.request_service_resume(%L, %s)', current_setting('test.job7'), public.tst_ver(current_setting('test.job7')::uuid)),
  '22023', 'invalid transition', 'B12: a safety stop cannot be resumed by the Worker alone');
select public.tst_as('99000000-0000-4000-8000-000000000001');
select throws_ok(format('select public.operator_clear_safety_stop(%L, %L, gen_random_uuid())', current_setting('test.job7'), 'ok'), '42501', 'operator unavailable',
  'B12: a Customer cannot clear a safety stop');
select public.tst_as('99000000-0000-4000-8000-000000000002');
select throws_ok(format('select public.operator_clear_safety_stop(%L, %L, gen_random_uuid())', current_setting('test.job7'), 'ok'), '42501', 'operator unavailable',
  'B12: the Worker cannot clear their own safety stop');
select public.tst_as('99000000-0000-4000-8000-000000000004');
select is(public.operator_clear_safety_stop(current_setting('test.job7')::uuid, 'Hazard removed on inspection', '99900000-0000-4000-8000-000000000007') ->> 'cleared', 'true',
  'B12: an authorized operator clears the safety stop with a note');
select is(public.operator_clear_safety_stop(current_setting('test.job7')::uuid, 'Hazard removed on inspection', '99900000-0000-4000-8000-000000000007') ->> 'duplicate', 'true',
  'B12: a repeated clearance is idempotent');
select public.tst_as('99000000-0000-4000-8000-000000000002');
select ok(public.request_service_resume(current_setting('test.job7')::uuid, public.tst_ver(current_setting('test.job7')::uuid)) > 0, 'B12: after clearance the Worker may ask to resume');
select public.tst_as('99000000-0000-4000-8000-000000000001');
select is((select c.safety_cleared and c.resume_requested from public.customer_pauses() c where c.job_id = current_setting('test.job7')::uuid), true,
  'B12: the Customer sees the cleared safety stop and the resume request');
select public.tst_as('99000000-0000-4000-8000-000000000002');
select is((select w.safety_cleared and w.resume_requested from public.worker_pauses() w where w.job_id = current_setting('test.job7')::uuid), true,
  'B12: the Worker sees the same cleared safety stop');
select public.tst_as('99000000-0000-4000-8000-000000000001');
select public.consent_service_resume(current_setting('test.job7')::uuid, public.tst_ver(current_setting('test.job7')::uuid));
reset role;
select is((select stage from public.service_jobs where id = current_setting('test.job7')::uuid), 'working', 'B12: work resumes only after clearance, a request and Customer consent');
select is((select count(*)::integer from nestscout_private.service_refunds r join public.service_deposit_intents i on i.id = r.intent_id where i.request_id = '99100000-0000-4000-8000-000000000007'), 0,
  'B12: a cleared safety stop creates no refund');

set local role authenticated;
select public.tst_as('99000000-0000-4000-8000-000000000002');
select public.pause_service_job(current_setting('test.job7')::uuid, public.tst_ver(current_setting('test.job7')::uuid), 'safety_concern');
select public.tst_as('99000000-0000-4000-8000-000000000004');
select is(public.operator_terminate_safety_stop(current_setting('test.job7')::uuid, 'Site cannot be made safe', '99900000-0000-4000-8000-000000000008') ->> 'terminated', 'true',
  'B12: an operator terminates a job that cannot be made safe');
select is(public.operator_terminate_safety_stop(current_setting('test.job7')::uuid, 'Site cannot be made safe', '99900000-0000-4000-8000-000000000008') ->> 'duplicate', 'true',
  'B12: a repeated termination is idempotent');
reset role;
select is((select count(*)::integer from public.service_jobs where id = current_setting('test.job7')::uuid), 0, 'B12: the terminated job is removed and archived');
select is((select r.amount_minor from nestscout_private.service_refunds r join public.service_deposit_intents i on i.id = r.intent_id
  where i.request_id = '99100000-0000-4000-8000-000000000007' and r.reason = 'booking_released'), 30000::bigint, 'B12: termination queues the verified deposit for refund');
select is((select cancelled_at is null from public.service_requests where id = '99100000-0000-4000-8000-000000000007'), true,
  'B12: the request stays open for the Customer to decide, with no automatic dispatch');
select is((select count(*)::integer from public.service_invitations where request_id = '99100000-0000-4000-8000-000000000007' and state = 'open'), 0,
  'B12: no Worker is invited automatically after a safety termination');

set local role authenticated;
select public.tst_step(current_setting('test.job8')::uuid, 'en_route');
select public.tst_step(current_setting('test.job8')::uuid, 'arrived');
select public.tst_step(current_setting('test.job8')::uuid, 'working');
select set_config('test.sub8', public.tst_submit(current_setting('test.job8')::uuid)::text, true);
select public.tst_decide(current_setting('test.sub8')::uuid, 'revision_requested');
reset role;
select is((select stage from public.service_jobs where id = current_setting('test.job8')::uuid), 'working', 'B13: rejected work returns to the Worker');
select is((select count(*)::integer from nestscout_private.job_settlements where job_id = current_setting('test.job8')::uuid), 0, 'B13: a rejected submission opens no settlement');
set local role authenticated;
select set_config('test.sub8b', public.tst_submit(current_setting('test.job8')::uuid)::text, true);
select public.tst_decide(current_setting('test.sub8b')::uuid, 'accepted');
reset role;
select is((select count(*)::integer from public.service_submissions where job_id = current_setting('test.job8')::uuid), 2, 'B13: both submissions are preserved');
select is((select status from nestscout_private.job_settlements where job_id = current_setting('test.job8')::uuid), 'awaiting_balance', 'B13: the corrected submission opens exactly one settlement');
set local role authenticated;
select public.tst_as('99000000-0000-4000-8000-000000000004');
select throws_ok(format('select public.operator_terminate_safety_stop(%L, %L, %L)', current_setting('test.job8'), 'Not a safety matter', '99900000-0000-4000-8000-0000000000f8'),
  '22023', 'no safety stop', 'B13: an operator cannot terminate a job that has no safety stop');
reset role;
select is((select count(*)::integer from public.service_submissions where job_id = current_setting('test.job8')::uuid), 2, 'B13: the refused termination left every submission in place');

set local role authenticated;
select set_config('test.job9', public.tst_booked(9)::text, true);
select set_config('test.job10', public.tst_booked(10)::text, true);
select public.tst_step(current_setting('test.job9')::uuid, 'en_route');
select public.tst_step(current_setting('test.job9')::uuid, 'arrived');
select public.tst_step(current_setting('test.job9')::uuid, 'working');
select public.tst_as('99000000-0000-4000-8000-000000000002');
select set_config('test.scope9', public.propose_service_scope(current_setting('test.job9')::uuid, public.tst_ver(current_setting('test.job9')::uuid), gen_random_uuid(),
  'Extra wiring found', 400000, 'Hidden damage behind the wall')::text, true);
select public.tst_as('99000000-0000-4000-8000-000000000001');
select public.decide_service_scope(current_setting('test.scope9')::uuid, public.tst_ver(current_setting('test.job9')::uuid), 1, 'approved');
select public.tst_as('99000000-0000-4000-8000-000000000002');
select public.pause_service_job(current_setting('test.job9')::uuid, public.tst_ver(current_setting('test.job9')::uuid), 'safety_concern');
select public.tst_as('99000000-0000-4000-8000-000000000004');
select is(public.operator_terminate_safety_stop(current_setting('test.job9')::uuid, 'Wiring cannot be made safe', '99900000-0000-4000-8000-000000000009') ->> 'terminated', 'true',
  'B11/B12: a safety stop is terminated even after an approved scope change');
reset role;
select is((select count(*)::integer from public.service_jobs where id = current_setting('test.job9')::uuid), 0, 'B11/B12: the job with scope history is removed');
select is((select count(*)::integer from public.service_scope_changes where job_id = current_setting('test.job9')::uuid), 0, 'B11/B12: no live scope row outlives its job');
select is((select jsonb_array_length(h.scope_changes) || '/' || jsonb_array_length(h.submissions) || '/' || (h.scope_changes -> 0 ->> 'decision') || '/' || (h.scope_changes -> 0 ->> 'new_amount_minor')
  from nestscout_private.service_job_release_history h where h.job_id = current_setting('test.job9')::uuid), '1/0/approved/400000',
  'B11/B12: the approved scope change and price are preserved in the private archive');
select is((select count(*)::integer from public.service_job_releases where job_id = current_setting('test.job9')::uuid and reason = 'safety_termination'), 1,
  'B11/B12: the termination is still archived with its reason');
select is((select r.amount_minor from nestscout_private.service_refunds r join public.service_deposit_intents i on i.id = r.intent_id
  where i.request_id = '99100000-0000-4000-8000-000000000009' and r.reason = 'booking_released'), 30000::bigint, 'B11/B12: the verified deposit is still queued for refund');
select is((select cancelled_at is null from public.service_requests where id = '99100000-0000-4000-8000-000000000009'), true,
  'B11/B12: the request stays open with no automatic dispatch');

set local role authenticated;
select public.tst_step(current_setting('test.job10')::uuid, 'en_route');
select public.tst_step(current_setting('test.job10')::uuid, 'arrived');
select public.tst_step(current_setting('test.job10')::uuid, 'working');
select set_config('test.sub10', public.tst_submit(current_setting('test.job10')::uuid)::text, true);
select public.tst_decide(current_setting('test.sub10')::uuid, 'revision_requested');
select public.tst_as('99000000-0000-4000-8000-000000000002');
select public.pause_service_job(current_setting('test.job10')::uuid, public.tst_ver(current_setting('test.job10')::uuid), 'safety_concern');
select public.tst_as('99000000-0000-4000-8000-000000000004');
select is(public.operator_terminate_safety_stop(current_setting('test.job10')::uuid, 'Site cannot be made safe', '99900000-0000-4000-8000-00000000000a') ->> 'terminated', 'true',
  'B13/B12: a safety stop is terminated even after a rejected submission');
reset role;
select is((select count(*)::integer from public.service_submissions where job_id = current_setting('test.job10')::uuid), 0, 'B13/B12: no live submission outlives its job');
select is((select jsonb_array_length(h.submissions) || '/' || (h.submissions -> 0 ->> 'decision') from nestscout_private.service_job_release_history h where h.job_id = current_setting('test.job10')::uuid),
  '1/revision_requested', 'B13/B12: the rejected submission is preserved in the private archive');
select ok(not has_table_privilege('authenticated', 'nestscout_private.service_job_release_history', 'select')
  and not has_table_privilege('anon', 'nestscout_private.service_job_release_history', 'select'),
  'The termination history archive is not readable by clients');

select throws_ok($$update nestscout_private.service_job_release_history set scope_changes = '[]'::jsonb$$, '42501', 'evidence is append-only',
  'B13: the termination archive cannot be rewritten');
select throws_ok($$delete from nestscout_private.service_job_release_history$$, '42501', 'evidence is append-only', 'B13: the termination archive cannot be deleted');
select throws_ok($$update public.service_job_releases set note = 'edited'$$, '42501', 'evidence is append-only', 'B13: a release record cannot be rewritten');
select throws_ok($$delete from public.service_job_releases$$, '42501', 'evidence is append-only', 'B13: a release record cannot be deleted');
select throws_ok($$truncate public.service_job_releases$$, '42501', 'evidence is append-only', 'B13: release records cannot be truncated');

set local role authenticated;
select set_config('test.job11', public.tst_booked(11)::text, true);
select public.tst_step(current_setting('test.job11')::uuid, 'en_route');
select public.tst_step(current_setting('test.job11')::uuid, 'arrived');
select public.tst_as('99000000-0000-4000-8000-000000000002');
select ok(public.report_service_job(current_setting('test.job11')::uuid, public.tst_ver(current_setting('test.job11')::uuid), gen_random_uuid(), 'customer_absent', 'Nobody answered') is not null,
  'B06: a second absence is reported');
select set_config('test.change11', public.request_job_change(current_setting('test.job11')::uuid, 'reschedule', now() + interval '1 day', 'Customer back tomorrow')::text, true);
select public.tst_as('99000000-0000-4000-8000-000000000001');
select is(public.decide_job_change(current_setting('test.change11')::uuid, 'declined'), 'declined', 'B06: the Customer declines the proposed time');
reset role;
select is((select status from public.job_change_requests where id = current_setting('test.change11')::uuid), 'declined', 'B06: the declined proposal is kept as declined');
select is((select stage from public.service_jobs where id = current_setting('test.job11')::uuid), 'arrived', 'B06: a declined reschedule leaves the job where it was');
select is((select count(*)::integer from public.service_job_events where job_id = current_setting('test.job11')::uuid and event = 'rescheduled'), 0, 'B06: a declined reschedule records no move');
select ok((select resolved_at is null from public.service_job_reports where job_id = current_setting('test.job11')::uuid and kind = 'customer_absent'), 'B06: the absence stays unresolved after a declined reschedule');
set local role authenticated;
select public.tst_as('99000000-0000-4000-8000-000000000002');
select throws_ok(format('select public.advance_service_job(%L, %s, %L)', current_setting('test.job11'), public.tst_ver(current_setting('test.job11')::uuid), 'working'),
  '22023', 'absence recovery policy required', 'B06: work still cannot start after a declined reschedule');
reset role;

select * from finish();
rollback;
