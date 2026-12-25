import { readKaelConfig, readKaelEdgeEnvironment, readPerplexityConfig } from '../../../services/kael-core/src/config.ts';
import { createCommunityScreener, createEdgeVisionDomain, createEdgeVisionNormalizer, createEdgeVisionPhotosBuilder, createEdgeVisionRequestBuilder, createKaelHandler } from '../../../services/kael-core/src/gateway.ts';
import type { Sql } from 'postgres';
import { searchWeb } from '../../../services/kael-core/src/perplexity.ts';
import { createServerRpc } from '../../../services/kael-core/src/store.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  readFile(path: URL): Promise<Uint8Array<ArrayBuffer>>;
  serve(handler: (request: Request) => Promise<Response>): unknown;
};
declare const EdgeRuntime: { waitUntil(task: Promise<unknown>): void };

const deployment = Deno.env.get('DENO_DEPLOYMENT_ID');
const canaryDeployment = Deno.env.get('KAEL_EDGE_VISION_CANARY_DEPLOYMENT');
const canaryUser = Deno.env.get('KAEL_EDGE_VISION_CANARY_USER');
const session = Deno.env.get('KAEL_EDGE_VISION_CANARY_SESSION');
const signingKey = Deno.env.get('KAEL_EDGE_VISION_CANARY_SIGNING_KEY');
const priceCheckedAt = Deno.env.get('KAEL_EDGE_VISION_PRICE_CHECKED_AT');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const checkedAt = priceCheckedAt && /^\d{1,12}$/.test(priceCheckedAt) ? Number(priceCheckedAt) : 0;
const loadWasm = () => Deno.readFile(new URL('./edge_vision.wasm', import.meta.url));
const edgeVision = deployment && deployment === canaryDeployment && canaryUser && uuid.test(canaryUser)
  && session && uuid.test(session) && signingKey && /^[0-9a-f]{64}$/.test(signingKey) && checkedAt > 0
  ? { userId: canaryUser.toLowerCase(), normalize: createEdgeVisionNormalizer(loadWasm),
    inference: { sessionId: session.toLowerCase(), signingKey: Uint8Array.from(signingKey.match(/../g) ?? [], part => parseInt(part, 16)),
      checkedAt, build: createEdgeVisionRequestBuilder(loadWasm) } } : undefined;

const env = readKaelEdgeEnvironment(name => Deno.env.get(name));
const standardConfig = readKaelConfig(env);
const officialVision = {
  userId: standardConfig?.canaryVisionActor,
  normalize: createEdgeVisionNormalizer(loadWasm),
  inference: {
    checkedAt: 0,
    domain: createEdgeVisionDomain(loadWasm),
    build: createEdgeVisionRequestBuilder(loadWasm),
    photos: createEdgeVisionPhotosBuilder(loadWasm),
    authorize: async (actor: string, run: string, media: string, payloadHash?: string): Promise<number | null> => {
      if (!standardConfig) return null;
      const response = await createServerRpc(standardConfig)('kael_vision_authorize', {
        p_actor: actor, p_run_id: run, p_media_id: media, p_payload_hash: payloadHash ?? null,
      }, AbortSignal.timeout(8000));
      if (!response.ok) return null;
      const result = await response.json() as { price_checked_at?: unknown } | null;
      return typeof result?.price_checked_at === 'number' && Number.isSafeInteger(result.price_checked_at)
        ? result.price_checked_at : null;
    },
  },
};
const community = createCommunityScreener({ env, domain: officialVision.inference.domain });
const standard = createKaelHandler({ env: { ...env, KAEL_MODEL_ROUTE: 'deepseek', KAEL_DEEPSEEK_MODEL: 'deepseek-flash' }, edgeVision: officialVision });
const dbUrl = Deno.env.get('SUPABASE_DB_URL');
const canaryInference = edgeVision?.inference;
let readinessDatabase: Promise<Sql> | undefined;
const canaryReservationStatus = canaryInference && dbUrl ? async () => {
  const { sessionId, signingKey: key } = canaryInference;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', key));
  const fingerprint = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  readinessDatabase ??= import('postgres').then(({ default: postgres }) => postgres(dbUrl, {
    prepare: false, max: 1, connect_timeout: 4, idle_timeout: 5,
  }));
  const sql = await readinessDatabase;
  return sql.begin('read only', async transaction => {
    await transaction`set local statement_timeout = '3000ms'`;
    const [row] = await transaction<{ key_matches: boolean; expired: boolean; remaining: number }[]>`
      select extensions.digest(signing_key, 'sha256') = decode(${fingerprint}, 'hex') as key_matches,
        expires_at <= clock_timestamp() as expired, 3 - calls_used as remaining
      from nestscout_private.kael_vision_canary_sessions where id = ${sessionId}::uuid`;
    if (!row || !row.key_matches) return { status: 'disabled' as const };
    if (row.expired) return { status: 'expired' as const };
    return { status: 'active' as const, remaining: row.remaining };
  });
} : undefined;
const canary = createKaelHandler({ env, edgeVision, canaryOnly: true, canaryReservationStatus });

const cleanupKey = Deno.env.get('KAEL_MEDIA_CLEANUP_SIGNING_KEY');
const cleanupConfig = readKaelConfig(env);
const hexBytes = (value: string) => Uint8Array.from(value.match(/../g) ?? [], part => parseInt(part, 16));

async function cleanupMedia(request: Request): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  const timestamp = request.headers.get('x-kael-cleanup-time') ?? '';
  const signature = request.headers.get('x-kael-cleanup-signature') ?? '';
  const mode = request.headers.get('x-kael-cleanup-mode') ?? '';
  if (!cleanupKey || !/^[a-f0-9]{64}$/.test(cleanupKey) || !cleanupConfig || !/^\d{10}$/.test(timestamp)
    || Math.abs(Date.now() / 1000 - Number(timestamp)) > 45 || !/^[a-f0-9]{64}$/.test(signature)
    || (mode !== '' && mode !== 'background')) {
    return new Response(null, { status: 403 });
  }
  const key = await crypto.subtle.importKey('raw', hexBytes(cleanupKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const payload = 'kael-media-cleanup:' + (mode ? mode + ':' : '') + timestamp;
  if (!await crypto.subtle.verify('HMAC', key, hexBytes(signature), new TextEncoder().encode(payload))) {
    return new Response(null, { status: 403 });
  }
  if (mode === 'background') {
    if (typeof EdgeRuntime === 'undefined') return new Response(null, { status: 503 });
    EdgeRuntime.waitUntil(Promise.all([runMediaCleanup(cleanupConfig), community.sweep()]));
    return new Response(null, { status: 202 });
  }
  return runMediaCleanup(cleanupConfig);
}

async function runMediaCleanup({ supabaseUrl, supabaseServiceKey }: NonNullable<typeof cleanupConfig>): Promise<Response> {
  const headers = { apikey: supabaseServiceKey, 'content-type': 'application/json',
    ...(!supabaseServiceKey.startsWith('sb_secret_') ? { authorization: 'Bearer ' + supabaseServiceKey } : {}) };
  const call = (path: string, body: unknown, method = 'POST') => fetch(supabaseUrl + path, {
    method, headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  try {
    const queue = await call('/rest/v1/rpc/kael_media_cleanup_queue', { p_limit: 5 });
    if (!queue.ok) throw new Error('queue unavailable');
    const rows = await queue.json() as { id: string; path: string }[];
    const outcomes = await Promise.all(rows.map(async ({ id, path }) => {
      const [folder, file, extra] = path.split('/');
      if (!uuid.test(id) || !folder || (folder !== 'scene' && !uuid.test(folder)) || file !== id + '.png' || extra !== undefined) return 'operator';
      const failure = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429 ? 'operator' : 'retry';
      try {
        const removed = await call('/storage/v1/object/kael-media', { prefixes: [path] }, 'DELETE');
        if (!removed.ok) return failure(removed.status);
        const checked = await call('/storage/v1/object/list/kael-media', { prefix: folder, search: file, limit: 1 });
        if (!checked.ok) return failure(checked.status);
        const objects: unknown = await checked.json();
        if (!Array.isArray(objects) || objects.length !== 0) return 'retry';
        const ack = await call('/rest/v1/rpc/kael_media_cleanup_done', { p_id: id });
        if (!ack.ok) return failure(ack.status);
        return await ack.json() === true ? 'completed' : 'retry';
      } catch {
        return 'retry';
      }
    }));
    const completed = outcomes.filter(outcome => outcome === 'completed').length;
    const operatorFailures = outcomes.filter(outcome => outcome === 'operator').length;
    const retry = outcomes.length - completed - operatorFailures;
    if (outcomes.length) console.info(JSON.stringify({ event: 'kael_media_cleanup', completed, retry, operatorFailures }));
    return Response.json({ completed, retry, operatorFailures }, { status: retry || operatorFailures ? 503 : 200 });
  } catch {
    console.error('kael_media_cleanup_queue_failed');
    return new Response(null, { status: 503 });
  }
}

async function communityModerate(request: Request): Promise<Response> {
  const fail = (status: number, reason: string) => Response.json({ reason }, { status, headers: { 'cache-control': 'no-store' } });
  const moderation = env.KAEL_COMMUNITY_MODERATION_URL?.trim().replace(/\/+$/, '') ?? '';
  if (!moderation) return community.request(request);
  if (!moderation.startsWith('https://')) return fail(503, 'provider_unavailable');
  if (request.method !== 'POST') return fail(405, 'invalid_request');
  const authorization = request.headers.get('authorization') ?? '';
  if (!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(authorization)) return fail(401, 'unauthenticated');
  const raw = await request.text().catch(() => '');
  if (!raw || raw.length > 512) return fail(400, 'invalid_request');
  const headers: Record<string, string> = { authorization, 'content-type': 'application/json' };
  if (env.KAEL_COMMUNITY_MODERATION_GATEWAY_KEY) headers['x-kael-native-gateway'] = env.KAEL_COMMUNITY_MODERATION_GATEWAY_KEY;
  try {
    const response = await fetch(moderation + '/v1/community/moderate', {
      method: 'POST', redirect: 'error', headers, body: raw, signal: AbortSignal.timeout(20000),
    });
    return new Response(await response.text(), { status: response.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  } catch {
    return fail(503, 'provider_unavailable');
  }
}

async function durableResearch(request: Request): Promise<Response> {
  const config = standardConfig;
  const provider = readPerplexityConfig(env);
  const authorization = request.headers.get('authorization') ?? '';
  const serviceRole = /^Bearer ([A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})$/.exec(authorization)?.[1];
  const fail = (status: number, reason: string) => Response.json({ reason }, { status });
  const nativePilot = env.KAEL_CANARY_NATIVE_PILOT_ID?.trim();
  const pilot = nativePilot === undefined ? (config?.canaryTextPilot ? config.developerPilotId : null) : nativePilot;
  if (!provider || !pilot || !uuid.test(pilot) || config?.supabaseUrl !== 'https://enrnsldktcgccgsqewqv.supabase.co') {
    return fail(404, 'not_configured');
  }
  if (request.method !== 'POST' || !serviceRole || serviceRole.length > 4096) {
    return fail(403, 'forbidden');
  }
  const lease = request.headers.get('x-kael-lease') ?? '';
  if (!/^[a-zA-Z0-9._-]{1,80}:[1-9][0-9]{0,18}$/.test(lease)) return fail(403, 'lease');
  const raw = await request.text().catch(() => '');
  if (!raw || raw.length > 1500) return fail(400, 'invalid_request');
  let body: { actor?: unknown; pilot?: unknown; run?: unknown; query?: unknown } | null;
  try { body = JSON.parse(raw); } catch { return fail(400, 'invalid_request'); }
  if (!body || typeof body.actor !== 'string' || !uuid.test(body.actor) || typeof body.run !== 'string' || !uuid.test(body.run)
    || body.pilot !== pilot || typeof body.query !== 'string' || body.query.length < 2 || body.query.length > 300) {
    return fail(400, 'invalid_request');
  }
  const rpc = async (action: 'reserve' | 'complete', outcome?: string, providerId?: string) => {
    try {
      const response = await fetch(config.supabaseUrl + '/rest/v1/rpc/kael_pilot_search', {
        method: 'POST', redirect: 'error',
        headers: { apikey: serviceRole, authorization, 'content-type': 'application/json', 'x-kael-lease': lease },
        body: JSON.stringify({ p_actor: body.actor, p_pilot: body.pilot, p_run_id: body.run, p_action: action,
          ...(outcome ? { p_outcome: outcome, p_provider_request_id: providerId ?? null } : {}) }),
        signal: AbortSignal.timeout(5000),
      });
      return response.ok && await response.json() === true;
    } catch {
      return false;
    }
  };
  if (!await rpc('reserve')) return fail(403, 'budget_or_lease');
  const result = await searchWeb(provider, body.query, request.signal, fetch, 'market');
  const outcome = result.status === 'ok' ? (result.requestId ? 'ok' : 'invalid_response') : result.reason;
  const id = result.status === 'ok' ? result.requestId : undefined;
  if (!await rpc('complete', outcome, id)) return fail(503, 'accounting');
  if (result.status !== 'ok' || !id) return fail(502, outcome);
  return Response.json({ search_id: id, results: result.results }, { headers: { 'cache-control': 'no-store' } });
}

const syncProject = 'https://enrnsldktcgccgsqewqv.supabase.co';
const syncRun = Deno.env.get('KAEL_SYNC_TEST_RUN');
const syncUntil = Date.parse(Deno.env.get('KAEL_SYNC_EXPIRES_AT') ?? '');
const syncPilot = Deno.env.get('KAEL_SYNC_EDGE_PILOT_ID');
const syncReviewPilot = Deno.env.get('KAEL_SYNC_VISION_REVIEW_PILOT_ID');
const syncVisionActor = Deno.env.get('KAEL_SYNC_VISION_ACTOR');
const syncTextOnly = Deno.env.get('KAEL_SYNC_TEXT_ONLY') === 'enabled';
const syncPaid = Deno.env.get('KAEL_SYNC_PAID_EXECUTION') === 'enabled' && syncPilot && uuid.test(syncPilot)
  && (syncTextOnly || (syncPilot !== syncReviewPilot && [syncReviewPilot, syncVisionActor].every(value => value && uuid.test(value))));
const syncHeaders = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
const syncPath = /^\/(?:functions\/v1\/)?kael-sync-candidate\/?$/;
const syncHandler = createKaelHandler({
  textOnly: syncTextOnly,
  env: {
    ...env,
    KAEL_DURABLE_URL: undefined,
    KAEL_CANARY_NATIVE_PILOT_ID: undefined,
    KAEL_NATIVE_GATEWAY_KEY: undefined,
    KAEL_CANARY_TEXT_PILOT_ID: undefined,
    KAEL_CANARY_EDGE_AGENT_PILOT_ID: syncPilot,
    KAEL_CANARY_VISION_ACTOR: undefined,
    KAEL_DEVELOPER_PILOT: undefined,
    KAEL_DEVELOPER_PILOT_ID: undefined,
    KAEL_SOVEREIGNTY: 'enabled',
    KAEL_MODEL_ROUTE: 'deepseek',
    KAEL_DEEPSEEK_MODEL: 'deepseek-flash',
    KAEL_ANTHROPIC_MODEL: 'claude-haiku-5-5',
    KAEL_WEB_SEARCH: syncPaid ? 'enabled' : undefined,
    KAEL_ENABLED_EFFECTS: syncPaid ? 'service_request_submit,service_quote_decision,worker_offer_decision' : undefined,
  },
  edgeVision: {
    ...officialVision,
    userId: syncVisionActor,
    inference: { ...officialVision.inference, reviewPilotId: syncReviewPilot },
  },
});

async function syncCandidate(request: Request): Promise<Response> {
  const reject = (status: number) => new Response(null, { status, headers: syncHeaders });
  if (!syncPath.test(new URL(request.url).pathname) || env.SUPABASE_URL !== syncProject || !syncRun || !uuid.test(syncRun)
    || !Number.isFinite(syncUntil) || Date.now() >= syncUntil) return reject(404);
  if (request.method === 'OPTIONS') return syncHandler(request);
  const authorization = request.headers.get('authorization') ?? '';
  if (!/^Bearer [A-Za-z0-9._-]{20,4096}$/.test(authorization)) return reject(401);
  let actor: { id?: string; is_anonymous?: boolean; app_metadata?: { test_run?: string; test_role?: string } };
  try {
    const response = await fetch(syncProject + '/auth/v1/user', {
      headers: { authorization, apikey: env.SUPABASE_PUBLISHABLE_KEY ?? '' },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return reject(401);
    actor = await response.json();
  } catch {
    return reject(503);
  }
  const role = actor?.app_metadata?.test_role;
  if (!actor?.id || !uuid.test(actor.id) || actor.is_anonymous !== false || actor.app_metadata?.test_run !== syncRun
    || (role !== 'customer' && role !== 'worker')) return reject(403);
  if (request.method === 'GET' && request.headers.get('x-kael-readiness') === 'sync-candidate') {
    const wasm = await loadWasm();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', wasm));
    const digest = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    const domain = await officialVision.inference.domain();
    return Response.json({ deployment, wasm_sha256: digest, rust_agent: Boolean(domain.agent), paid_execution: Boolean(syncPaid), text_only: syncTextOnly },
      { headers: syncHeaders });
  }
  if (request.method !== 'POST' || !syncPaid || request.headers.get('x-kael-operation') === 'durable-research') {
    return reject(403);
  }
  return syncHandler(request);
}

Deno.serve(request => {
  const path = new URL(request.url).pathname;
  if (/^\/(?:functions\/v1\/)?kael-sync-candidate(?:\/|$)/.test(path)) return syncCandidate(request);
  if (/^\/(?:functions\/v1\/)?kael-media-cleanup$/.test(path)) return cleanupMedia(request);
  if (/^\/(?:functions\/v1\/)?kael-vision-canary(?:\/|$)/.test(path)) {
    return canary(request).then(response => {
      if (deployment) response.headers.set('x-kael-deployment', deployment);
      return response;
    });
  }
  if (/^\/(?:functions\/v1\/)?kael(?:\/|$)/.test(path)) {
    if (request.headers.get('x-kael-operation') === 'durable-research') return durableResearch(request);
    if (request.headers.get('x-kael-operation') === 'community-moderate') return communityModerate(request);
    return standard(request);
  }
  return Promise.resolve(new Response(null, { status: 404 }));
});
