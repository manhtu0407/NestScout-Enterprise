begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, aud, role, email, email_confirmed_at, is_anonymous) values
  ('b0600000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'victim@example.invalid', now(), false),
  ('b0600000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'provider-first@example.invalid', now(), false);
insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('b0600000-0000-4000-8000-000000000001', 'b0600000-0000-4000-8000-000000000001',
    '{"sub":"b0600000-0000-4000-8000-000000000001","email":"victim@example.invalid"}', 'email');

select is((select count(*)::integer from nestscout_private.email_ownership_proofs where user_id = 'b0600000-0000-4000-8000-000000000001'), 0,
  'A password account created after the migration has no ownership proof');

select throws_ok($$insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('google-sub-1', 'b0600000-0000-4000-8000-000000000001', '{"sub":"google-sub-1","email":"Victim@example.invalid"}', 'google')$$,
  '42501', 'email ownership unproven', 'A provider cannot link by email onto an unproven password account');
select throws_ok($$insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('apple-sub-1', 'b0600000-0000-4000-8000-000000000001', '{"sub":"apple-sub-1","email":"victim@example.invalid"}', 'apple')$$,
  '42501', 'email ownership unproven', 'Apple is guarded the same way');
select lives_ok($$insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('google-sub-2', 'b0600000-0000-4000-8000-000000000001', '{"sub":"google-sub-2","email":"someone-else@example.invalid"}', 'google')$$,
  'A provider identity with a different email does not merge by email');
select lives_ok($$insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('google-sub-3', 'b0600000-0000-4000-8000-000000000002', '{"sub":"google-sub-3","email":"provider-first@example.invalid"}', 'google')$$,
  'A provider-created account is unaffected');

update auth.users set recovery_token = 'pending-token' where id = 'b0600000-0000-4000-8000-000000000001';
select is((select count(*)::integer from nestscout_private.email_ownership_proofs where user_id = 'b0600000-0000-4000-8000-000000000001'), 0,
  'Requesting recovery proves nothing');
update auth.users set recovery_token = '' where id = 'b0600000-0000-4000-8000-000000000001';
select is((select method from nestscout_private.email_ownership_proofs where user_id = 'b0600000-0000-4000-8000-000000000001'), 'recovery',
  'Completing recovery proves mailbox ownership');
select lives_ok($$insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('google-sub-4', 'b0600000-0000-4000-8000-000000000001', '{"sub":"google-sub-4","email":"victim@example.invalid"}', 'google')$$,
  'A provider can link after ownership is proven');
select ok(not has_table_privilege('authenticated', 'nestscout_private.email_ownership_proofs', 'select')
  and not has_table_privilege('service_role', 'nestscout_private.email_ownership_proofs', 'insert'),
  'Clients and the service role cannot read or forge proofs');

select * from finish();
rollback;
