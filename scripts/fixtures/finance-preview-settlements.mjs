import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { canary, canaryAccountIdentity, canaryDatabaseQuery, canaryKeys } from '../canary-environment.mjs';
import { sqlLiteral } from '../kael-knowledge.mjs';
import { validateRun } from '../local-test-accounts.mjs';
import { root } from '../tool-path.mjs';

const [run, first, last, ...extra] = process.argv.slice(2);
const start = Number(first);
const stop = Number(last);
if (!/^[a-f0-9-]{36}$/u.test(run ?? '') || !/^\d{1,3}$/u.test(first ?? '') || !/^\d{1,3}$/u.test(last ?? '')
  || start < 1 || stop > 101 || start > stop || extra.length) throw new Error('Use finance-preview-settlements.mjs <owned-canary-run> <first-reward-fixture> <last-reward-fixture>');
const fixture = validateRun(JSON.parse(readFileSync(join(root, '.cache', 'canary-test-runs', run + '.json'), 'utf8')), canaryAccountIdentity());
const account = fixture.accounts.find(actor => actor.role === 'customer');
const runId = sqlLiteral(run);
const jobs = canaryDatabaseQuery(`select n as ordinal, j.id as fixture_job from generate_series(${start},${stop}) n
  join public.service_requests r on r.submission_key=md5(${runId} || 'finance-preview-rewards-' || n::text)::uuid
  join public.service_jobs j on j.request_id=r.id and j.stage='completed'
  join public.service_quotes q on q.id=j.quote_id and q.basis='local_fixture' and q.amount_minor=20000
  join auth.users c on c.id=r.owner_id and c.email=${sqlLiteral(account.email)}
  cross join lateral nestscout_private.finance_policy_for_actor(c.id,j.worker_id) p
  where p.policy_revision=2 and p.test_run=${runId} and r.description like 'THỬ NGHIỆM TÀI CHÍNH · rewards %' order by n`);
if (jobs.length !== stop-start+1) throw new Error('Requested batch does not exclusively contain eligible Canary reward fixtures');

const { publishable } = canaryKeys(false);
const client = createClient(canary.origin, publishable, { auth: { persistSession: false, autoRefreshToken: false } });
const signedIn = await client.auth.signInWithPassword({ email: account.email, password: account.password });
if (signedIn.error || signedIn.data.user.app_metadata.test_run !== run || signedIn.data.user.app_metadata.test_role !== 'customer') {
  throw new Error('Canary Customer authentication did not match the owned fixture');
}
async function rpc(name, data) {
  const result = await client.rpc(name, data);
  if (result.error) throw new Error(name + ' failed: ' + result.error.code);
  return result.data;
}
async function finance(payload) {
  const response = await fetch(canary.origin + '/functions/v1/finance', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { apikey: publishable, authorization: 'Bearer ' + signedIn.data.session.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error('Synthetic finance request returned ' + response.status);
  const data = await response.json();
  if (data.sandbox !== true) throw new Error('Finance response did not identify a synthetic transaction');
  return data;
}

try {
  for (const { ordinal, fixture_job: job } of jobs) {
    const current = await rpc('finance_checkout_read', { p_job:job });
    if (current.state === 'settled' && current.sandbox === true && current.method === 'enterprise_qr') continue;
    if (current.state === 'signature_required') {
      await rpc('finance_request_signature', { p_job:job });
      await rpc('sign_job_completion', { p_job_id:job, p_strokes:[[[10,20],[300,200],[640,120]]] });
    }
    const opened = await finance({ job_id:job, method:'enterprise_qr' });
    if (opened.state !== 'awaiting_payment' || !opened.qr_payload?.startsWith('NS-SYNTHETIC:')) {
      throw new Error('Reward fixture did not open an isolated QR intent at ordinal ' + ordinal);
    }
    const paid = await finance({ job_id:job, action:'simulate_qr' });
    if (paid.state !== 'settled' || paid.reference !== opened.reference) throw new Error('Fixture receipt could not be reconciled at ordinal ' + ordinal);
  }
  console.log(JSON.stringify({ environment:'hosted-canary', evidence:'authenticated fixture settlement API', first:start, last:stop }));
} finally {
  await client.auth.signOut({ scope:'local' });
}
