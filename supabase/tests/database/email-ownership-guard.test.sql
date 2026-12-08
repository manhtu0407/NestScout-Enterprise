begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role, email, email_confirmed_at, is_anonymous, encrypted_password, phone, phone_confirmed_at) values
  ('b0600000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'victim@example.invalid', now(), false, 'attacker-hash', '+84900000001', now()),
  ('b0600000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'provider-first@example.invalid', now(), false, null, null, null),
  ('b0600000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'recover@example.invalid', now(), false, 'attacker-hash', '+84900000003', now()),
  ('b0600000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'proven@example.invalid', now(), false, 'owner-hash', null, null);
insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('b0600000-0000-4000-8000-000000000001', 'b0600000-0000-4000-8000-000000000001', '{"sub":"b0600000-0000-4000-8000-000000000001","email":"victim@example.invalid"}', 'email'),
  ('b0600000-0000-4000-8000-000000000003', 'b0600000-0000-4000-8000-000000000003', '{"sub":"b0600000-0000-4000-8000-000000000003","email":"recover@example.invalid"}', 'email'),
  ('b0600000-0000-4000-8000-000000000004', 'b0600000-0000-4000-8000-000000000004', '{"sub":"b0600000-0000-4000-8000-000000000004","email":"proven@example.invalid"}', 'email'),
  ('attacker-github', 'b0600000-0000-4000-8000-000000000001', '{"sub":"attacker-github","email":"attacker@evil.invalid"}', 'github'),
  ('attacker-github-3', 'b0600000-0000-4000-8000-000000000003', '{"sub":"attacker-github-3","email":"attacker3@evil.invalid"}', 'github');
insert into auth.sessions (id, user_id, created_at) values
  ('b0600000-0000-4000-8000-000000000101', 'b0600000-0000-4000-8000-000000000001', now()),
  ('b0600000-0000-4000-8000-000000000103', 'b0600000-0000-4000-8000-000000000003', now()),
  ('b0600000-0000-4000-8000-000000000104', 'b0600000-0000-4000-8000-000000000004', now());
insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at) values
  ('b0600000-0000-4000-8000-000000000201', 'b0600000-0000-4000-8000-000000000001', 'totp', 'verified', now(), now()),
  ('b0600000-0000-4000-8000-000000000203', 'b0600000-0000-4000-8000-000000000003', 'totp', 'verified', now(), now());
insert into auth.one_time_tokens (id, user_id, token_type, token_hash, relates_to) values
  ('b0600000-0000-4000-8000-000000000301', 'b0600000-0000-4000-8000-000000000001', 'phone_change_token', 'attacker-otp-1', '+84900000009'),
  ('b0600000-0000-4000-8000-000000000303', 'b0600000-0000-4000-8000-000000000003', 'phone_change_token', 'attacker-otp-3', '+84900000009');
update auth.users set email_change = 'attacker@evil.invalid', email_change_token_new = 'attacker-change-' || right(id::text, 1) where id in ('b0600000-0000-4000-8000-000000000001', 'b0600000-0000-4000-8000-000000000003');
insert into nestscout_private.worker_qualifications (user_id, status, reviewed, decided_at, decided_by) values
  ('b0600000-0000-4000-8000-000000000001', 'approved', true, now(), 'b0600000-0000-4000-8000-000000000004');

select is((select count(*)::integer from nestscout_private.email_ownership_proofs where user_id = 'b0600000-0000-4000-8000-000000000001'), 0,
  'A password account created after the migration has no ownership proof');

select throws_ok($$insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('google-sub-0', 'b0600000-0000-4000-8000-000000000001', '{"sub":"google-sub-0","email":"victim@example.invalid"}', 'google')$$,
  '42501', 'email ownership unproven', 'A provider that does not vouch for the email cannot link onto an unproven password account');
select is((select count(*)::integer from auth.sessions where user_id = 'b0600000-0000-4000-8000-000000000001'), 1,
  'A refused link leaves the account untouched');

select lives_ok($$insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('google-sub-2', 'b0600000-0000-4000-8000-000000000001', '{"sub":"google-sub-2","email":"someone-else@example.invalid"}', 'google')$$,
  'A provider identity with a different email does not claim the account');
select is((select count(*)::integer from auth.sessions where user_id = 'b0600000-0000-4000-8000-000000000001'), 1,
  'A different email leaves the sessions untouched');

select lives_ok($$insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('google-sub-1', 'b0600000-0000-4000-8000-000000000001', '{"sub":"google-sub-1","email":"Victim@example.invalid","email_verified":"true"}', 'google')$$,
  'A verified provider email claims an unproven password account');
select is((select encrypted_password from auth.users where id = 'b0600000-0000-4000-8000-000000000001'), null,
  'The claim removes the pre-registered password');
select is((select phone from auth.users where id = 'b0600000-0000-4000-8000-000000000001'), null, 'The claim removes the pre-registered phone');
select is((select count(*)::integer from auth.sessions where user_id = 'b0600000-0000-4000-8000-000000000001'), 0, 'The claim ends every earlier session');
select is((select count(*)::integer from auth.mfa_factors where user_id = 'b0600000-0000-4000-8000-000000000001'), 0, 'The claim removes earlier second factors');
select is((select string_agg(provider_id, ',' order by provider_id) from auth.identities where user_id = 'b0600000-0000-4000-8000-000000000001'),
  'b0600000-0000-4000-8000-000000000001,google-sub-1', 'The claim removes earlier provider identities and keeps the claiming one');
select is((select count(*)::integer from auth.one_time_tokens where user_id = 'b0600000-0000-4000-8000-000000000001'), 0, 'The claim voids pending one-time tokens');
select is((select email_change || email_change_token_new from auth.users where id = 'b0600000-0000-4000-8000-000000000001'), '', 'The claim voids a pending email change');
select is((select method from nestscout_private.email_ownership_proofs where user_id = 'b0600000-0000-4000-8000-000000000001'), 'provider',
  'The verified provider is recorded as the proof');
select is((select status from nestscout_private.worker_qualifications where user_id = 'b0600000-0000-4000-8000-000000000001'), 'incomplete',
  'The claim withdraws a qualification granted to the earlier holder');

select lives_ok($$insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('google-sub-3', 'b0600000-0000-4000-8000-000000000002', '{"sub":"google-sub-3","email":"provider-first@example.invalid"}', 'google')$$,
  'A provider-created account is unaffected');
select is((select count(*)::integer from nestscout_private.email_ownership_proofs where user_id = 'b0600000-0000-4000-8000-000000000002'), 0,
  'An unverified provider email proves nothing');

update auth.users set recovery_token = 'pending-token' where id = 'b0600000-0000-4000-8000-000000000003';
select is((select count(*)::integer from nestscout_private.email_ownership_proofs where user_id = 'b0600000-0000-4000-8000-000000000003'), 0,
  'Requesting recovery proves nothing');
select is((select count(*)::integer from auth.sessions where user_id = 'b0600000-0000-4000-8000-000000000003'), 1,
  'Requesting recovery keeps the sessions');
update auth.users set recovery_token = '' where id = 'b0600000-0000-4000-8000-000000000003';
select is((select method from nestscout_private.email_ownership_proofs where user_id = 'b0600000-0000-4000-8000-000000000003'), 'recovery',
  'Completing recovery proves mailbox ownership');
select is((select encrypted_password from auth.users where id = 'b0600000-0000-4000-8000-000000000003'), null, 'Recovery removes the earlier password');
select is((select count(*)::integer from auth.sessions where user_id = 'b0600000-0000-4000-8000-000000000003'), 0, 'Recovery ends every earlier session');
select is((select count(*)::integer from auth.identities where user_id = 'b0600000-0000-4000-8000-000000000003' and provider <> 'email'), 0,
  'Recovery removes earlier provider identities');
select is((select count(*)::integer from auth.mfa_factors where user_id = 'b0600000-0000-4000-8000-000000000003'), 0, 'Recovery removes earlier second factors');
select is((select count(*)::integer from auth.one_time_tokens where user_id = 'b0600000-0000-4000-8000-000000000003'), 0, 'Recovery voids pending one-time tokens');
select is((select email_change || email_change_token_new from auth.users where id = 'b0600000-0000-4000-8000-000000000003'), '', 'Recovery voids a pending email change');
select lives_ok($$insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('google-sub-4', 'b0600000-0000-4000-8000-000000000003', '{"sub":"google-sub-4","email":"recover@example.invalid"}', 'google')$$,
  'A provider can link after ownership is proven');

insert into nestscout_private.email_ownership_proofs (user_id, email, method) values ('b0600000-0000-4000-8000-000000000004', 'proven@example.invalid', 'confirmation');
update auth.users set recovery_token = 'x' where id = 'b0600000-0000-4000-8000-000000000004';
update auth.users set recovery_token = '' where id = 'b0600000-0000-4000-8000-000000000004';
select is((select encrypted_password from auth.users where id = 'b0600000-0000-4000-8000-000000000004'), 'owner-hash',
  'Recovery does not disturb an account whose mailbox was already proven');
select is((select count(*)::integer from auth.sessions where user_id = 'b0600000-0000-4000-8000-000000000004'), 1,
  'A proven account keeps its sessions through recovery');

update auth.users set email_change = 'new-owner@example.invalid', email_change_token_new = 'change-token' where id = 'b0600000-0000-4000-8000-000000000004';
update auth.users set email = 'new-owner@example.invalid', email_change = '', email_change_token_new = '' where id = 'b0600000-0000-4000-8000-000000000004';
select is((select string_agg(email, ',' order by email) from nestscout_private.email_ownership_proofs where user_id = 'b0600000-0000-4000-8000-000000000004'),
  'new-owner@example.invalid,proven@example.invalid', 'A confirmed email change proves the new address and keeps the old proof separate');
update auth.users set email = 'unconfirmed@example.invalid' where id = 'b0600000-0000-4000-8000-000000000004';
select is((select count(*)::integer from nestscout_private.email_ownership_proofs where user_id = 'b0600000-0000-4000-8000-000000000004' and email = 'unconfirmed@example.invalid'), 0,
  'An email set without a mailbox round trip is not proven');

select ok(not has_table_privilege('authenticated', 'nestscout_private.email_ownership_proofs', 'select')
  and not has_table_privilege('service_role', 'nestscout_private.email_ownership_proofs', 'insert'),
  'Clients and the service role cannot read or forge proofs');

select * from finish();
rollback;
