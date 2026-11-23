import { createAnthropicProvider } from './anthropic.ts';
import { configurationReport, deepseekFlashModel, readKaelConfig } from './config.ts';
import type { Environment, KaelConfig } from './config.ts';
import { createDeepSeekProvider } from './deepseek.ts';
import { developerPilotProviders } from './developer-pilot.ts';
import { encodeEvent, isTerminalEvent, kaelProtocolVersion } from './events.ts';
import type { KaelEventBody, KaelFailureCode } from './events.ts';
import { ProviderError } from './model.ts';
import type { Fetcher, ModelProvider } from './model.ts';
import type { Actor, Autonomy } from './policy.ts';
import { failureMessage, isRetryable, resolveApproval, runAgentTurn } from './runtime.ts';
import type { RunOutcome } from './runtime.ts';
import { createRest, createServerRpc, createSupabaseStore, StoreError } from './store.ts';
import type { KaelStore, Rest, RunStart } from './store.ts';
import type { Capability, KaelMode } from './tools.ts';

export type GatewayDependencies = {
  env: Environment;
  fetcher?: Fetcher;
  now?: () => Date;
  log?: (event: Record<string, string | number | null>) => void;
  providers?: (config: KaelConfig) => ModelProvider[];
  store?: (rest: Rest, userId: string) => KaelStore;
};

type Action =
  | { type: 'message'; text: string; media_id?: string }
  | { type: 'approve' | 'reject' | 'reconcile'; approval_id: string; fingerprint: string };

type TurnRequest = { request_id: string; conversation_id: string | null; mode: KaelMode; action: Action };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxBodyChars = 16_384;
const probeTtlMs = 60_000;
const probeTimeoutMs = 8_000;

type ProviderProbe = { status: string; http_status: number | null; latency_ms: number };
const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info, x-kael-readiness, x-kael-operation, x-kael-request-id, x-kael-conversation-id, x-kael-mode',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-expose-headers': 'x-kael-run-id, x-kael-deployment',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'content-type': 'application/json' } });
}

function failure(status: number, code: KaelFailureCode): Response {
  return json(status, { error: { code, message: failureMessage(code), retryable: isRetryable(code) } });
}

export function parseTurnRequest(raw: string, maxInputChars: number): TurnRequest | null {
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return null; }
  if (typeof body !== 'object' || body === null) return null;
  const record = body as Record<string, unknown>;
  const action = record.action as Record<string, unknown> | undefined;
  if (['attachment_id', 'attachments', 'image', 'images', 'media_id'].some(key => Object.hasOwn(record, key))) return null;
  if (typeof record.request_id !== 'string' || !uuidPattern.test(record.request_id)) return null;
  if (record.conversation_id !== null && (typeof record.conversation_id !== 'string' || !uuidPattern.test(record.conversation_id))) return null;
  if (record.mode !== 'client' && record.mode !== 'worker') return null;
  if (!action || typeof action !== 'object') return null;
  const mode: KaelMode = record.mode;
  const base = { request_id: record.request_id.toLowerCase(), conversation_id: record.conversation_id === null ? null : String(record.conversation_id).toLowerCase(), mode };
  if (action.type === 'message') {
    if (['attachment_id', 'attachments', 'image', 'images'].some(key => Object.hasOwn(action, key))) return null;
    if (action.text !== undefined && typeof action.text !== 'string') return null;
    const text = typeof action.text === 'string' ? action.text.trim() : '';
    const media = action.media_id;
    if (media !== undefined && (typeof media !== 'string' || !uuidPattern.test(media) || mode !== 'client')) return null;
    if ((text.length === 0 && media === undefined) || text.length > maxInputChars) return null;
    if (typeof media === 'string') return { ...base, action: { type: 'message', text, media_id: media.toLowerCase() } };
    return { ...base, action: { type: 'message', text } };
  }
  if ((action.type === 'approve' || action.type === 'reject' || action.type === 'reconcile') && (base.conversation_id !== null || action.type === 'reconcile')
    && !['attachment_id', 'attachments', 'image', 'images', 'media_id'].some(key => Object.hasOwn(action, key))
    && typeof action.approval_id === 'string' && uuidPattern.test(action.approval_id)
    && typeof action.fingerprint === 'string' && /^[0-9a-f]{64}$/.test(action.fingerprint)) {
    return { ...base, action: { type: action.type, approval_id: action.approval_id.toLowerCase(), fingerprint: action.fingerprint } };
  }
  return null;
}

type UserVerdict = { kind: 'verified'; userId: string } | { kind: 'rejected' } | { kind: 'unavailable'; reason: string };

function transientAuthStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 425 || status === 429;
}

async function discardBody(response: Response): Promise<string | null> {
  try {
    await response.body?.cancel();
    return null;
  } catch (error) {
    return error instanceof Error ? error.name : 'unknown';
  }
}

async function verifyUser(config: KaelConfig, token: string, fetcher: Fetcher): Promise<UserVerdict> {
  let response: Response;
  try {
    response = await fetcher(`${config.supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: { apikey: config.supabaseAnonKey, authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    return { kind: 'unavailable', reason: error instanceof Error ? error.name : 'unknown' };
  }
  if (!response.ok) {
    const bodyFault = await discardBody(response);
    if (!transientAuthStatus(response.status)) return { kind: 'rejected' };
    return { kind: 'unavailable', reason: bodyFault ? `http_${response.status}_body_${bodyFault}` : `http_${response.status}` };
  }
  let user: { id?: unknown; is_anonymous?: unknown };
  try {
    user = await response.json() as { id?: unknown; is_anonymous?: unknown };
  } catch (error) {
    return { kind: 'unavailable', reason: error instanceof Error ? error.name : 'unknown' };
  }
  return typeof user?.id === 'string' && uuidPattern.test(user.id) && user.is_anonymous !== true ? { kind: 'verified', userId: user.id } : { kind: 'rejected' };
}

export function configuredProviders(config: KaelConfig, fetcher: Fetcher): ModelProvider[] {
  return config.route.flatMap(id => {
    if (id === 'anthropic' && config.anthropic) return [createAnthropicProvider(config.anthropic, fetcher)];
    if (id === 'deepseek' && config.deepseek) return [createDeepSeekProvider(config.deepseek, fetcher)];
    return [];
  });
}

const durableConnectLimitMs = 15_000;
const maxMediaBytes = 5 * 1024 * 1024;

async function readMediaBody(request: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = request.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxMediaBytes)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > maxMediaBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) return null;
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body;
}

async function proxyMedia(url: string, request: Request, token: string, fetcher: Fetcher): Promise<Response> {
  const requestId = request.headers.get('x-kael-request-id');
  const conversation = request.headers.get('x-kael-conversation-id');
  const mime = request.headers.get('content-type');
  if (!requestId || !uuidPattern.test(requestId) || (conversation && !uuidPattern.test(conversation))
    || request.headers.get('x-kael-mode') !== 'client' || !mime || !['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
    return failure(400, 'invalid_request');
  }
  let bytes: Uint8Array<ArrayBuffer> | null;
  try { bytes = await readMediaBody(request); } catch { return failure(400, 'invalid_request'); }
  if (!bytes) return failure(413, 'invalid_request');
  try {
    const headers: Record<string, string> = {
      authorization: `Bearer ${token}`, 'content-type': mime, 'x-kael-request-id': requestId, 'x-kael-mode': 'client',
    };
    if (conversation) headers['x-kael-conversation-id'] = conversation;
    const response = await fetcher(`${url}/v1/media`, { method: 'POST', headers, body: bytes,
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]), redirect: 'error' });
    return new Response(response.body, { status: response.status, headers: { ...corsHeaders, 'content-type': 'application/json', 'cache-control': 'no-store' } });
  } catch {
    return failure(503, 'internal');
  }
}

export function durableServiceUrl(raw: string | undefined): string | null {
  const value = raw?.trim().replace(/\/+$/, '');
  if (!value) return null;
  return /^https:\/\/[^/\s]+$/.test(value) || /^http:\/\/(?:localhost|127\.0\.0\.1|host\.docker\.internal)(?::\d{1,5})?$/.test(value) ? value : null;
}

async function proxyDurableTurn(url: string, request: Request, token: string, raw: string, fetcher: Fetcher, log: (event: Record<string, string | number | null>) => void): Promise<Response | null> {
  const controller = new AbortController();
  const connectTimer = setTimeout(() => controller.abort(), durableConnectLimitMs);
  const disconnect = () => controller.abort();
  request.signal.addEventListener('abort', disconnect, { once: true });
  let upstream: Response;
  try {
    upstream = await fetcher(`${url}/v1/turn`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: raw,
      signal: controller.signal,
    });
  } catch {
    request.signal.removeEventListener('abort', disconnect);
    log({ event: 'kael_durable_unreachable' });
    return null;
  } finally {
    clearTimeout(connectTimer);
  }
  if (upstream.status === 421) {
    request.signal.removeEventListener('abort', disconnect);
    await upstream.body?.cancel();
    return null;
  }
  const headers: Record<string, string> = { ...corsHeaders, 'cache-control': 'no-store' };
  for (const name of ['content-type', 'x-kael-run-id', 'x-kael-runtime']) {
    const value = upstream.headers.get(name);
    if (value) headers[name] = value;
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}

function userTextFor(action: Action): string {
  if (action.type === 'message') return action.text;
  if (action.type === 'reconcile') return 'Kiểm tra lại thao tác đã xác nhận trước đó.';
  return action.type === 'approve' ? 'Đồng ý thực hiện thao tác Kael đề xuất.' : 'Không thực hiện thao tác Kael đề xuất.';
}

function todayIn(now: Date): string {
  return new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

export async function probeProvider(provider: ModelProvider, signal: AbortSignal): Promise<ProviderProbe> {
  const started = performance.now();
  const latency = () => Math.round(performance.now() - started);
  try {
    await provider.complete({
      system: 'Reply with the single word ok.', transcript: [{ role: 'user', text: 'ok' }], tools: [], maxOutputTokens: 16,
      signal: AbortSignal.any([signal, AbortSignal.timeout(probeTimeoutMs)]),
    }, () => {});
    return { status: 'ok', http_status: 200, latency_ms: latency() };
  } catch (error) {
    if (error instanceof ProviderError) return { status: error.kind, http_status: error.httpStatus ?? null, latency_ms: latency() };
    return { status: 'network', http_status: null, latency_ms: latency() };
  }
}

export function createKaelHandler(dependencies: GatewayDependencies) {
  const fetcher = dependencies.fetcher ?? fetch;
  const now = dependencies.now ?? (() => new Date());
  const log = dependencies.log ?? (event => console.log(JSON.stringify(event)));
  const config = readKaelConfig(dependencies.env);
  const durableUrl = durableServiceUrl(dependencies.env.KAEL_DURABLE_URL);
  const generation = dependencies.env.KAEL_PILOT_GENERATION;
  const pilotGeneration = generation && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(generation)
    ? generation : undefined;
  const worker = dependencies.env.KAEL_PILOT_WORKER_ID;
  const pilotWorker = worker && /^[0-9a-f-]{36}$/.test(worker) ? worker : null;
  const deployment = dependencies.env.KAEL_DEPLOYMENT?.trim() || 'unknown';
  let probeBatch: { at: number; pending: Promise<Record<string, ProviderProbe> | 'throttled' | 'claim_unavailable'> } | null = null;

  return async function handle(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
    if (request.method === 'GET' && dependencies.env.KAEL_DEVELOPER_PILOT && request.headers.get('x-kael-pilot-probe') === '1') {
      if (!config?.developerPilotId) return json(503, { status: 'EDGE_INVALID_CONFIG' });
      return new Response(JSON.stringify({
        pilot_id: config.developerPilotId,
        generation: pilotGeneration ?? null,
        worker_id: pilotWorker,
        credential_loaded: config.deepseek !== null,
        model: deepseekFlashModel,
      }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    const readinessMode = request.method === 'GET' ? request.headers.get('x-kael-readiness') : null;
    const readiness = readinessMode === '1' || readinessMode === 'providers';
    if (request.method !== 'POST' && !readiness) return json(405, { error: { code: 'invalid_request', message: 'Method not allowed.' } });
    if (!config) {
      log({ event: 'kael_misconfigured', deployment, ...configurationReport(dependencies.env) });
      return failure(503, 'provider_unavailable');
    }
    const token = /^Bearer ([A-Za-z0-9._~+/=-]{20,4096})$/.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) return failure(401, 'unauthenticated');
    if (request.method === 'POST' && request.headers.get('x-kael-operation') === 'media-upload') {
      if (!durableUrl || config.developerPilotId) {
        log({ event: 'kael_media_route_unavailable', deployment, reason: config.developerPilotId ? 'pilot' : dependencies.env.KAEL_DURABLE_URL?.trim() ? 'invalid_route' : 'missing_route' });
        return failure(503, 'provider_unavailable');
      }
      const verdict = await verifyUser(config, token, fetcher);
      if (verdict.kind === 'unavailable') return failure(503, 'internal');
      if (verdict.kind !== 'verified') return failure(401, 'unauthenticated');
      return proxyMedia(durableUrl, request, token, fetcher);
    }
    if (readiness) {
      const verdict = await verifyUser(config, token, fetcher);
      if (verdict.kind === 'unavailable') {
        log({ event: 'kael_auth_unavailable', deployment, reason: verdict.reason });
        return failure(503, 'internal');
      }
      if (verdict.kind !== 'verified') return failure(401, 'unauthenticated');
      let database = 'unavailable';
      try {
        const probe = await createServerRpc(config, fetcher)('kael_runtime_ready', {}, AbortSignal.timeout(4000));
        if (probe.ok) database = await probe.json() === true ? 'verified' : 'authorization_failed';
        else { database = probe.status === 401 || probe.status === 403 ? 'authorization_failed' : 'unavailable'; await probe.body?.cancel(); }
      } catch { database = 'unavailable'; }
      const route = config.route;
      let providerProbe: Record<string, ProviderProbe> | 'not_run' | 'throttled' | 'claim_unavailable' = 'not_run';
      if (readinessMode === 'providers' && route.length > 0) {
        if (!probeBatch || now().getTime() - probeBatch.at > probeTtlMs) {
          const providers = (dependencies.providers ?? (value => configuredProviders(value, fetcher)))(config);
          const detached = AbortSignal.timeout(probeTimeoutMs);
          const claim = createServerRpc(config, fetcher);
          const pending = (async (): Promise<Record<string, ProviderProbe> | 'throttled' | 'claim_unavailable'> => {
            let granted: boolean | null = null;
            try {
              const response = await claim('kael_claim_provider_probe', {}, AbortSignal.timeout(4000));
              if (response.ok) granted = await response.json() === true;
              else await response.body?.cancel();
            } catch { granted = null; }
            if (granted === null) return 'claim_unavailable';
            if (!granted) return 'throttled';
            const results = await Promise.all(providers.map(async provider => [provider.id, await probeProvider(provider, detached)] as const));
            for (const [provider, probe] of results) {
              log({ event: 'kael_provider_probe', deployment, provider, status: probe.status, http_status: probe.http_status, latency_ms: probe.latency_ms });
            }
            return Object.fromEntries(results);
          })();
          probeBatch = { at: now().getTime(), pending };
        }
        providerProbe = await probeBatch.pending;
      }
      const providersHealthy = typeof providerProbe === 'string' || Object.values(providerProbe).some(probe => probe.status === 'ok');
      const ready = database === 'verified' && route.length > 0 && providersHealthy;
      return new Response(JSON.stringify({
        ready, database, deployment, ...configurationReport(dependencies.env),
        models: route.map(provider => ({ provider, model: provider === 'deepseek' ? config.deepseek?.model : config.anthropic?.model })),
        readiness_scope: typeof providerProbe === 'string' ? 'configuration_only' : 'configuration_and_live_provider', provider_probe: providerProbe,
      }), { status: ready ? 200 : 503, headers: { ...corsHeaders, 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    const raw = await request.text();
    if (raw.length > maxBodyChars) return failure(413, 'invalid_request');
    const parsed = parseTurnRequest(raw, config.limits.maxInputChars);
    if (!parsed) return failure(400, 'invalid_request');
    const turn: TurnRequest = parsed;
    const imageTurn = turn.action.type === 'message' && turn.action.media_id !== undefined;
    if (imageTurn && (!durableUrl || config.developerPilotId)) return failure(503, 'provider_unavailable');
    if (durableUrl && !config.developerPilotId) {
      const proxied = await proxyDurableTurn(durableUrl, request, token, raw, fetcher, log);
      if (proxied) return proxied;
      if (imageTurn) return failure(503, 'provider_unavailable');
    }
    const verdict = await verifyUser(config, token, fetcher);
    if (verdict.kind === 'unavailable') {
      log({ event: 'kael_auth_unavailable', deployment, request_id: turn.request_id, reason: verdict.reason });
      return failure(503, 'internal');
    }
    if (verdict.kind !== 'verified') return failure(401, 'unauthenticated');
    const userId = verdict.userId;
    if (config.developerPilotId && (turn.action.type !== 'message'
      || (request.headers.has('origin') && !/^http:\/\/(?:localhost|127\.0\.0\.1):8085$/.test(request.headers.get('origin') ?? '')))) {
      return failure(403, 'invalid_request');
    }

    if (turn.action.type === 'message' && config.route.length === 0 && !dependencies.providers) {
      log({ event: 'kael_provider_not_ready', request_id: turn.request_id, ...configurationReport(dependencies.env) });
    }
    const rest = createRest(config, token, fetcher);
    const store = dependencies.store ? dependencies.store(rest, userId) : createSupabaseStore(rest, createServerRpc(config, fetcher), userId);
    const setup = AbortSignal.timeout(10_000);
    let capabilities: Set<Capability>;
    let started: RunStart;
    try {
      capabilities = await store.capabilities(setup);
      if (!capabilities.has('customer')) return failure(401, 'unauthenticated');
      started = await store.startRun(turn.request_id, turn.conversation_id, turn.mode, userTextFor(turn.action), setup);
    } catch (error) {
      log({ event: 'kael_setup_failed', deployment, request_id: turn.request_id, http_status: error instanceof StoreError ? error.status : null });
      return failure(503, 'internal');
    }
    if (started.status === 'rate_limited') return failure(429, 'rate_limited');
    if (started.status === 'busy') return failure(409, 'busy');
    if (started.status === 'consent_required') return failure(403, 'consent_required');
    if (started.status !== 'started' && started.status !== 'replay') return failure(400, 'invalid_request');
    const replay = started.status === 'replay' ? started : null;

    const runStartedAt = performance.now();
    const runId = started.run_id;
    const conversationId = started.conversation_id;
    let autonomy: Autonomy = 'ask';
    try {
      autonomy = await store.autonomy?.(turn.mode, setup) ?? 'ask';
    } catch (error) {
      log({ event: 'kael_autonomy_unavailable', deployment, request_id: turn.request_id, http_status: error instanceof StoreError ? error.status : null });
    }
    const actor: Actor = { userId, capabilities, mode: turn.mode, autonomy };
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, request.signal]);
    let seq = 0;
    let closed = false;
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const encoder = new TextEncoder();
    const emit = (event: KaelEventBody) => {
      if (closed || !streamController) return;
      seq += 1;
      streamController.enqueue(encoder.encode(encodeEvent({ ...event, v: kaelProtocolVersion, run_id: runId, seq })));
      if (isTerminalEvent(event)) {
        closed = true;
        streamController.close();
      }
    };

    const body = new ReadableStream<Uint8Array>({
      start(controllerRef) {
        streamController = controllerRef;
        emit({ type: 'run_started', conversation_id: conversationId, request_id: turn.request_id, replayed: replay !== null });
        if (replay) {
          if (replay.run_status === 'completed' && replay.assistant_text !== null) emit({ type: 'run_completed', text: replay.assistant_text });
          else if (replay.run_status === 'running') emit({ type: 'run_failed', code: 'busy', message: failureMessage('busy'), retryable: true });
          else emit({ type: 'run_failed', code: 'incomplete_output', message: failureMessage('incomplete_output'), retryable: false });
          return;
        }
        void execute();
      },
      cancel() {
        closed = true;
        controller.abort();
      },
    });

    async function execute() {
      let result: RunOutcome;
      try {
        result = turn.action.type === 'message'
          ? await runAgentTurn({
            actor, config: config as KaelConfig, store, rest,
            providers: config?.developerPilotId
              ? developerPilotProviders(config, actor.userId, runId, turn.action.text, fetcher,
                (kind, httpStatus) => log({ event: 'kael_pilot_provider_failure', run_id: runId, kind, http_status: httpStatus ?? null }), pilotGeneration)
              : (dependencies.providers ?? (value => configuredProviders(value, fetcher)))(config as KaelConfig),
            fetcher,
            runId, conversationId, emit, signal, today: todayIn(now()), log,
          })
          : await resolveApproval({
            approvalId: turn.action.approval_id, fingerprint: turn.action.fingerprint, decision: turn.action.type,
            actor, config: config as KaelConfig, store, rest, runId, emit, signal,
          });
      } catch {
        result = { status: 'failed', text: '', complete: false, provider: null, model: null, requestedModel: null, inputTokens: 0, outputTokens: 0, steps: 0, error: 'internal' };
      }
      let persisted = false;
      let status: RunOutcome['status'] | 'interrupted' = result.status === 'completed'
        ? 'completed' : signal.aborted ? 'interrupted' : result.status;
      try {
        await store.finishRun({
          runId, status, text: result.text, complete: result.complete, provider: result.provider, model: result.model,
          inputTokens: result.inputTokens, outputTokens: result.outputTokens, steps: result.steps, error: result.error,
        });
        persisted = true;
      } catch {
        log({ event: 'kael_finish_failed', run_id: runId });
        if (result.status === 'completed') {
          status = 'failed';
          result = { ...result, status, error: 'internal' };
        }
      }
      log({
        event: 'kael_run', deployment, latency_ms: Math.round(performance.now() - runStartedAt), run_id: runId, request_id: turn.request_id, action: turn.action.type, status, persisted: Number(persisted), provider: result.provider, model: result.model, requested_model: result.requestedModel,
        steps: result.steps, input_tokens: result.inputTokens, output_tokens: result.outputTokens, error: result.error,
      });
      if (result.status === 'completed') emit({ type: 'run_completed', text: result.text });
      else {
        const code = result.error ?? 'internal';
        emit({ type: 'run_failed', code, message: failureMessage(code), retryable: isRetryable(code) });
      }
    }

    return new Response(body, {
      status: 200,
      headers: { ...corsHeaders, 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-kael-run-id': runId, 'x-kael-deployment': deployment },
    });
  };
}
