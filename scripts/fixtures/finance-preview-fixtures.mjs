import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canaryAccountIdentity, canaryDatabaseQuery } from '../canary-environment.mjs';
import { localKnowledgeDatabase, sqlLiteral } from '../kael-knowledge.mjs';
import { validateRun, withAccountLock } from '../local-test-accounts.mjs';
import { localRuntime } from '../supabase-local.mjs';
import { root } from '../tool-path.mjs';

const scenarios = new Map([
  ['cash', { amount: 1000000, count: 1 }],
  ['cash-review', { amount: 1000000, count: 1 }],
  ['customer-introduction', { amount: 1000000, count: 1, referred: true }],
  ['inviter-redemption', { amount: 1000000, count: 1, role: 'operator' }],
  ['inviter-repeat', { amount: 1000000, count: 1, role: 'operator' }],
  ['worker-introduction', { amount: 1000000, count: 1, role: 'operator', referred: true }],
  ['refund-full', { amount: 200000, count: 1 }],
  ['refund-partial', { amount: 200000, count: 1 }],
  ['refund-direct', { amount: 200000, count: 1 }],
  ['qr-exception', { amount: 200000, count: 3 }],
  ['debt-active', { amounts: [14000000, 666667, 100], count: 3, active: true }],
  ['debt-race', { amount: 4000000, count: 2, active: true }],
  ['rewards', { amount: 20000, count: 101 }],
]);

const [environment, run, name, ...extra] = process.argv.slice(2);
if (!['local', 'hosted-canary'].includes(environment) || !/^[a-f0-9-]{36}$/u.test(run ?? '') || !scenarios.has(name) || extra.length) {
  throw new Error('Use finance-preview-fixtures.mjs local|hosted-canary <owned-run-id> <fixture-scenario>');
}
const hosted = environment === 'hosted-canary';
const selected = scenarios.get(name);
const stage = selected.active ? 'assigned' : 'completed';
const event = selected.active ? 'assigned' : 'accepted';
const amount = selected.amounts ? `(array[${selected.amounts.join(',')}])[n]` : selected.amount;
const runId = sqlLiteral(run);
const fixtureLabel = sqlLiteral('THỬ NGHIỆM TÀI CHÍNH · ' + name);
const reference = `md5(${runId} || ${sqlLiteral('finance-preview-' + name + '-')} || n::text)::uuid`;

await withAccountLock(() => {
  const identity = hosted ? canaryAccountIdentity() : localRuntime().verify();
  const directory = join(root, '.cache', hosted ? 'canary-test-runs' : 'local-test-runs');
  const fixture = validateRun(JSON.parse(readFileSync(join(directory, run + '.json'), 'utf8')), identity);
  const ownerEmail = sqlLiteral(fixture.accounts.find(account => account.role === (selected.role ?? 'customer')).email);
  const workerEmail = sqlLiteral(fixture.accounts.find(account => account.role === 'worker').email);
  const database = hosted ? null : localKnowledgeDatabase();
  if (database && database.identity !== identity.id) throw new Error('Local database identity changed');
  const seed = `do $fixture$
declare
  v_customer uuid;
  v_worker uuid;
  v_request uuid;
  v_quote uuid;
  v_invitation uuid;
  v_job uuid;
  v_key uuid;
begin
  select id into strict v_customer from auth.users where email=${ownerEmail} and raw_app_meta_data->>'test_run'=${runId}
    and raw_app_meta_data->>'test_role'=${sqlLiteral(selected.role ?? 'customer')} and coalesce(banned_until, now()) <= now();
  select id into strict v_worker from auth.users where email=${workerEmail} and raw_app_meta_data->>'test_run'=${runId}
    and raw_app_meta_data->>'test_role'='worker' and coalesce(banned_until, now()) <= now();
  if not exists (select 1 from nestscout_private.finance_policy_for_actor(v_customer,v_worker) p
    where p.policy_revision=2 and p.test_run=${runId} and p.test_expires_at>statement_timestamp())
    or not exists (select 1 from public.worker_access_grants g join nestscout_private.worker_dispatch_eligibility e on e.user_id=g.user_id
      where g.user_id=v_worker and g.status='active' and e.active and e.basis='local_fixture') then
    raise exception 'Active isolated finance policy and eligible Worker required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(${runId}, 0));
  if ${selected.referred ? 'true' : 'false'} and not exists (
    select 1 from nestscout_private.finance_referral_attributions where customer_id=v_customer
  ) then raise exception 'Record the referral through the product before seeding this case'; end if;
  for n in 1..${selected.count} loop
    v_key := ${reference};
    if exists (select 1 from public.service_requests where owner_id=v_customer and submission_key=v_key) then continue; end if;
    insert into public.service_requests (owner_id, submission_key, description, location, service_id)
    values (v_customer,v_key,${fixtureLabel} || ' ' || n,'Địa điểm mô phỏng','electric') returning id into v_request;
    insert into public.service_quotes (request_id,version,scope,amount_minor,currency,expires_at,accepted_at,accepted_by,basis)
    values (v_request,1,${fixtureLabel},${amount},'VND',clock_timestamp()+interval '1 hour',clock_timestamp(),v_customer,'local_fixture')
    returning id into v_quote;
    insert into public.service_invitations (request_id,quote_id,worker_id,expires_at)
    values (v_request,v_quote,v_worker,clock_timestamp()+interval '1 hour') returning id into v_invitation;
    insert into public.service_jobs (request_id,quote_id,invitation_id,worker_id,stage)
    values (v_request,v_quote,v_invitation,v_worker,'${stage}') returning id into v_job;
    insert into public.service_job_events (job_id,actor_id,event,version)
    values (v_job,${selected.active ? 'v_worker' : 'v_customer'},'${event}',1);
  end loop;
end;
$fixture$;`;
  const readback = `select n as ordinal, j.id as fixture_job, j.stage, q.basis, q.amount_minor from generate_series(1,${selected.count}) n
    join public.service_requests r on r.submission_key=${reference}
    join auth.users u on u.id=r.owner_id and u.email=${ownerEmail} and u.raw_app_meta_data->>'test_run'=${runId}
    join public.service_jobs j on j.request_id=r.id
    join public.service_quotes q on q.id=j.quote_id and q.basis='local_fixture' order by n;`;
  if (hosted) canaryDatabaseQuery(seed);
  else database.query(seed);
  const rows = hosted ? canaryDatabaseQuery(readback) : JSON.parse(database.query(`select coalesce(json_agg(f), '[]') from (${readback.trimEnd().slice(0,-1)}) f;`));
  if (rows.length !== selected.count) throw new Error('Fixture provenance readback did not match the requested scenario');
  console.log(JSON.stringify({ environment, scenario: name, provenance: 'fixture-derived', orders: rows }));
});
