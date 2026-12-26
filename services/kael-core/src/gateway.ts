import { anthropicEndpoint, createAnthropicProvider } from './anthropic.ts';
import { configurationReport, deepseekFlashModel, readKaelConfig, sovereignMaxModelCalls } from './config.ts';
import type { Environment, KaelConfig } from './config.ts';
import { createDeepSeekProvider } from './deepseek.ts';
import { accountModelMeter, campaignDeepSeek, developerPilotProviders, haikuRescue, pilotModelMeter } from './developer-pilot.ts';
import { encodeEvent, isTerminalEvent, kaelProtocolVersion } from './events.ts';
import type { KaelEventBody, KaelFailureCode } from './events.ts';
import { ProviderError } from './model.ts';
import type { Fetcher, ModelProvider } from './model.ts';
import { embedQuery, searchWeb } from './perplexity.ts';
import type { Actor, Autonomy } from './policy.ts';
import { failureMessage, isRetryable, resolveApproval, runAgentTurn } from './runtime.ts';
import type { PhotoAnswer, Recall, RunInput, RunOutcome } from './runtime.ts';
import { createRest, createServerRpc, createSupabaseStore, StoreError } from './store.ts';
import type { KaelServerOperation, KaelStore, Rest, RunStart, ServerRpc } from './store.ts';
import type { Capability, KaelMode } from './tools.ts';

type VisionRequestBuilder = (image: Uint8Array, body: string, imageMessage: number, now: number, checkedAt: number) => Promise<{ body: string; reservation: bigint } | null>;
type PhotosRequestBuilder = (photos: readonly Uint8Array[], request: { description: string; service_id: string }, now: number, checkedAt: number) => Promise<{ body: string; reservation: bigint } | null>;
type EdgeAgentCore = Omit<NonNullable<RunInput['sovereign']>, 'review'> & { memoryBytes?(): number };
type VisionDomain = { instruction: string; audit: string; redirect: string; allowsReply(verdict: string): boolean; outletHazardReply?(text: string): string | null;
  agent?: EdgeAgentCore };
type MediaStage = (phase: string, details?: Record<string, string | number | null>) => void;

type EdgeVision = { userId?: string; normalize: (bytes: Uint8Array, mime: string, stage?: MediaStage) => Promise<{ bytes: Uint8Array<ArrayBuffer>; width: number; height: number } | null>;
  inference?: { sessionId?: string; signingKey?: Uint8Array<ArrayBuffer>; checkedAt: number; build: VisionRequestBuilder; photos?: PhotosRequestBuilder;
    domain?: () => Promise<VisionDomain>;
    reviewPilotId?: string;
    authorize?: (actor: string, run: string, media: string, payloadHash?: string) => Promise<number | null> } };

export type GatewayDependencies = {
  env: Environment;
  fetcher?: Fetcher;
  now?: () => Date;
  log?: (event: Record<string, string | number | null>) => void;
  providers?: (config: KaelConfig) => ModelProvider[];
  store?: (rest: Rest, userId: string) => KaelStore;
  edgeVision?: EdgeVision;
  canaryOnly?: boolean;
  textOnly?: boolean;
  canaryReservationStatus?: () => Promise<{ status: 'active'; remaining: number } | { status: 'expired' | 'disabled' }>;
};

type Action =
  | { type: 'message'; text: string; media_id?: string }
  | { type: 'photos'; task_id: string; media_ids: string[] }
  | { type: 'photos_skip'; task_id: string }
  | { type: 'approve' | 'reject' | 'reconcile'; approval_id: string; fingerprint: string };

type TurnRequest = { request_id: string; conversation_id: string | null; mode: KaelMode; action: Action; photoRequests?: true };

const technicalSearchWaitMs = 10_000;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const canaryProjectUrl = 'https://enrnsldktcgccgsqewqv.supabase.co';
const productionProjectUrl = 'https://axpdymbusiwxfzurfclg.supabase.co';
export const accountQuotaReply = 'Bạn đã dùng hết hạn mức 500.000 token xử lý của Kael trong tháng này. '
  + 'Hạn mức sẽ được làm mới lúc 00:00 ngày 1 tháng sau (giờ Việt Nam). Các bước đã ghi nhận trước đó vẫn được giữ.';
const maxBodyChars = 16_384;
const maxPhotos = 3;
const probeTtlMs = 60_000;
const probeTimeoutMs = 8_000;

type ProviderProbe = { status: string; http_status: number | null; latency_ms: number };
const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info, x-kael-readiness, x-kael-operation, x-kael-request-id, x-kael-conversation-id, x-kael-mode',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-expose-headers': 'x-kael-run-id, x-kael-deployment, server-timing',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'content-type': 'application/json' } });
}

function failure(status: number, code: KaelFailureCode): Response {
  return json(status, { error: { code, message: failureMessage(code), retryable: isRetryable(code) } });
}

function canaryStatus(http: number, status: string, remaining?: number): Response {
  const response = json(http, { status, ...(remaining === undefined ? {} : { remaining }) });
  response.headers.set('cache-control', 'no-store');
  return response;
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
  if (record.features !== undefined && !(Array.isArray(record.features) && record.features.length <= 8 && record.features.every(feature => typeof feature === 'string'))) return null;
  const photoRequests = mode === 'client' && Array.isArray(record.features) && record.features.includes('photo_request');
  const base = { request_id: record.request_id.toLowerCase(), conversation_id: record.conversation_id === null ? null : String(record.conversation_id).toLowerCase(), mode,
    ...(photoRequests ? { photoRequests } : {}) };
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
  if ((action.type === 'photos' || action.type === 'photos_skip') && photoRequests && base.conversation_id !== null
    && typeof action.task_id === 'string' && uuidPattern.test(action.task_id)
    && Object.keys(action).every(key => key === 'type' || key === 'task_id' || (key === 'media_ids' && action.type === 'photos'))) {
    const task_id = action.task_id.toLowerCase();
    if (action.type === 'photos_skip') return { ...base, action: { type: action.type, task_id } };
    const media: unknown[] = Array.isArray(action.media_ids) ? action.media_ids : [];
    const media_ids = media.flatMap(id => typeof id === 'string' && uuidPattern.test(id) ? [id.toLowerCase()] : []);
    if (media_ids.length < 1 || media_ids.length > maxPhotos || media_ids.length !== media.length || new Set(media_ids).size !== media_ids.length) return null;
    return { ...base, action: { type: action.type, task_id, media_ids } };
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

async function verifyUser(config: KaelConfig, token: string, fetcher: Fetcher, signal?: AbortSignal): Promise<UserVerdict> {
  let response: Response;
  try {
    response = await fetcher(`${config.supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: { apikey: config.supabaseAnonKey, authorization: `Bearer ${token}` },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000),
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

export function createEdgeVisionNormalizer(load: () => Promise<Uint8Array<ArrayBuffer>>): NonNullable<GatewayDependencies['edgeVision']>['normalize'] {
  let module: Promise<WebAssembly.Module> | undefined;
  return async (bytes, mime, stage) => {
    const kind = mime === 'image/png' ? 1 : mime === 'image/jpeg' ? 2 : mime === 'image/webp' ? 3 : 0;
    if (!kind || !bytes.length || bytes.length > maxMediaBytes) return null;
    stage?.('wasm_initialization');
    module ??= load().then(binary => WebAssembly.compile(binary)).catch(error => { module = undefined; throw error; });
    const instance = await WebAssembly.instantiate(await module, {});
    const wasm = instance.exports as unknown as { memory: WebAssembly.Memory; kael_image_input(size: number): number;
      kael_image_normalize(kind: number): number; kael_image_output(): number; kael_image_width(): number;
      kael_image_height(): number; kael_image_decoded_width(): number; kael_image_decoded_height(): number; kael_image_clear(): void };
    try {
      const input = wasm.kael_image_input(bytes.length);
      if (!input) return null;
      new Uint8Array(wasm.memory.buffer, input, bytes.length).set(bytes);
      stage?.('normalization');
      const length = wasm.kael_image_normalize(kind);
      if (!length || length > maxMediaBytes) return null;
      stage?.('normalized_copy', { decoded_width: wasm.kael_image_decoded_width(), decoded_height: wasm.kael_image_decoded_height() });
      return { bytes: new Uint8Array(wasm.memory.buffer, wasm.kael_image_output(), length).slice(),
        width: wasm.kael_image_width(), height: wasm.kael_image_height() };
    } finally { wasm.kael_image_clear(); }
  };
}

export function createEdgeVisionRequestBuilder(load: () => Promise<Uint8Array<ArrayBuffer>>): VisionRequestBuilder {
  let module: Promise<WebAssembly.Module> | undefined;
  return async (image: Uint8Array, body: string, imageMessage: number, now: number, checkedAt: number): Promise<{ body: string; reservation: bigint } | null> => {
    if (!image.length || image.length > maxMediaBytes || !Number.isSafeInteger(imageMessage) || imageMessage < 0
      || !Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(checkedAt) || checkedAt <= 0) return null;
    const request = new TextEncoder().encode(body);
    if (!request.length || request.length > 128 * 1024) return null;
    module ??= load().then(binary => WebAssembly.compile(binary));
    const instance = await WebAssembly.instantiate(await module, {});
    const wasm = instance.exports as unknown as RequestExports;
    try {
      return loadImage(wasm, image) && loadRequest(wasm, request) ? priced(wasm, wasm.kael_request_build(imageMessage), now, checkedAt) : null;
    } finally { wasm.kael_image_clear(); }
  };
}

type RequestExports = { memory: WebAssembly.Memory; kael_image_input(size: number): number; kael_image_normalize(kind: number): number;
  kael_photo_keep(): number; kael_photos_build(): number; kael_request_input(size: number): number; kael_request_build(index: number): number;
  kael_request_output(): number; kael_canary_max_reservation(now: bigint, checkedAt: bigint, input: bigint, cacheWrite: bigint, output: bigint): bigint;
  kael_image_clear(): void };

function loadImage(wasm: RequestExports, image: Uint8Array): boolean {
  const pointer = wasm.kael_image_input(image.length);
  if (!pointer) return false;
  new Uint8Array(wasm.memory.buffer, pointer, image.length).set(image);
  return wasm.kael_image_normalize(1) > 0;
}

function loadRequest(wasm: RequestExports, request: Uint8Array): boolean {
  const pointer = wasm.kael_request_input(request.length);
  if (pointer) new Uint8Array(wasm.memory.buffer, pointer, request.length).set(request);
  return pointer > 0;
}

function priced(wasm: RequestExports, length: number, now: number, checkedAt: number): { body: string; reservation: bigint } | null {
  if (!length) return null;
  const reservation = wasm.kael_canary_max_reservation(BigInt(now), BigInt(checkedAt), 500_000n, 625_000n, 2_500_000n);
  if (!reservation || reservation > 333_333n) return null;
  return { body: new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(wasm.memory.buffer, wasm.kael_request_output(), length)), reservation };
}

export function createEdgeVisionPhotosBuilder(load: () => Promise<Uint8Array<ArrayBuffer>>): PhotosRequestBuilder {
  let module: Promise<WebAssembly.Module> | undefined;
  return async (photos, request, now, checkedAt) => {
    if (photos.length < 1 || photos.length > maxPhotos || !Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(checkedAt) || checkedAt <= 0) return null;
    module ??= load().then(binary => WebAssembly.compile(binary)).catch(error => { module = undefined; throw error; });
    const wasm = (await WebAssembly.instantiate(await module, {})).exports as unknown as RequestExports;
    try {
      const kept = photos.every((photo, index) => loadImage(wasm, photo) && wasm.kael_photo_keep() === index + 1);
      return kept && loadRequest(wasm, new TextEncoder().encode(JSON.stringify(request))) ? priced(wasm, wasm.kael_photos_build(), now, checkedAt) : null;
    } finally { wasm.kael_image_clear(); }
  };
}

type CommunityItem = { author_id: string; body: string; status: string };

export function createCommunityScreener({ env, domain, fetcher = fetch, log = event => console.info(JSON.stringify(event)) }: {
  env: Environment; domain: () => Promise<{ agent?: Pick<EdgeAgentCore, 'evaluate'> }>; fetcher?: Fetcher; log?: (event: Record<string, string | number | null>) => void;
}) {
  const config = readKaelConfig(env);
  const fail = (status: number, reason: string) => Response.json({ reason }, { status, headers: { 'cache-control': 'no-store' } });
  const call = async (path: string, body?: unknown): Promise<unknown> => {
    if (!config) throw new Error('not configured');
    const key = config.supabaseServiceKey;
    const response = await fetcher(`${config.supabaseUrl}/rest/v1/${path}`, {
      method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { apikey: key, 'content-type': 'application/json', ...(!key.startsWith('sb_secret_') ? { authorization: `Bearer ${key}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`community data returned ${response.status}`);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
  const load = async (kind: 'post' | 'comment', id: string) => {
    const table = kind === 'post' ? 'community_posts' : 'community_comments';
    const [item] = await call(`${table}?id=eq.${id}&select=author_id,body,status`) as CommunityItem[];
    return item;
  };
  const screen = async (kind: 'post' | 'comment', id: string, author: string | null): Promise<string | null> => {
    const item = await load(kind, id);
    if (!item || (author !== null && item.author_id !== author)) return null;
    if (item.status !== 'pending') return item.status === 'removed' ? 'held' : item.status;
    const media = kind === 'post' ? (await call(`community_post_media?post_id=eq.${id}&select=id`) as unknown[]).length : 0;
    const verdict = (await domain()).agent?.evaluate<Record<string, unknown>>({ operation: 'community_verdict', kind, id, body: item.body, media });
    if (!verdict) throw new Error('community rules unavailable');
    await call('rpc/community_apply_verdict', verdict);
    const settled = await load(kind, id);
    return settled ? settled.status : null;
  };
  return {
    async request(request: Request): Promise<Response> {
      if (request.method !== 'POST') return fail(405, 'invalid_request');
      const token = /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(request.headers.get('authorization') ?? '')?.[1];
      if (!token) return fail(401, 'unauthenticated');
      const raw = await request.text().catch(() => '');
      let body: { kind?: unknown; id?: unknown } | null;
      try { body = raw.length <= 512 ? JSON.parse(raw) as { kind?: unknown; id?: unknown } | null : null; } catch { return fail(400, 'invalid_request'); }
      const kind = body?.kind;
      if ((kind !== 'post' && kind !== 'comment') || typeof body?.id !== 'string' || !uuidPattern.test(body.id)) return fail(400, 'invalid_request');
      if (!config) return fail(503, 'provider_unavailable');
      const user = await verifyUser(config, token, fetcher, request.signal);
      if (user.kind !== 'verified') return user.kind === 'rejected' ? fail(401, 'unauthenticated') : fail(503, 'internal');
      try {
        const status = await screen(kind, body.id.toLowerCase(), user.userId);
        return status ? Response.json({ status }, { headers: { 'cache-control': 'no-store' } }) : fail(404, 'invalid_request');
      } catch {
        log({ event: 'community_moderation_failed', kind });
        return fail(503, 'internal');
      }
    },
    async sweep(): Promise<void> {
      if (env.KAEL_COMMUNITY_MODERATION_URL?.trim()) return;
      try {
        const rows = await call('rpc/community_pending_for_moderation', { p_limit: 10 }) as { kind: 'post' | 'comment'; id: string }[];
        const outcomes = await Promise.allSettled(rows.map(({ kind, id }) => screen(kind, id, null)));
        const failed = outcomes.filter(outcome => outcome.status === 'rejected').length;
        if (rows.length) log({ event: 'community_sweep', settled: rows.length - failed, failed });
      } catch {
        log({ event: 'community_sweep_failed' });
      }
    },
  };
}

export function createEdgeVisionDomain(load: () => Promise<Uint8Array<ArrayBuffer>>): () => Promise<VisionDomain> {
  let compiled: Promise<WebAssembly.Module> | undefined;
  return async () => {
    compiled ??= load().then(source => WebAssembly.compile(source));
    const instance = await WebAssembly.instantiate(await compiled);
    const wasm = instance.exports as unknown as {
      memory: WebAssembly.Memory;
      kael_domain_text(kind: number): number;
      kael_domain_text_size(kind: number): number;
      kael_request_input(size: number): number;
      kael_domain_allows_reply(): number;
      kael_domain_active_outlet_hazard(): number;
      kael_agent_eval?: () => number;
      kael_request_output(): number;
      kael_image_clear(): void;
    };
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const read = (kind: number) => decoder.decode(new Uint8Array(wasm.memory.buffer, wasm.kael_domain_text(kind), wasm.kael_domain_text_size(kind)));
    const check = (text: string, limit: number, evaluate: () => number): boolean => {
      const data = new TextEncoder().encode(text);
      if (!data.length || data.length > limit) return false;
      const input = wasm.kael_request_input(data.length);
      if (!input) return false;
      try {
        new Uint8Array(wasm.memory.buffer, input, data.length).set(data);
        return evaluate() === 1;
      } finally { wasm.kael_image_clear(); }
    };
    const allowsReply = (verdict: string) => check(verdict, 32, wasm.kael_domain_allows_reply);
    const evaluate = <T>(fields: Record<string, unknown>): T | null => {
      if (!wasm.kael_agent_eval) return null;
      const data = new TextEncoder().encode(JSON.stringify(fields));
      const input = wasm.kael_request_input(data.length);
      if (!input) return null;
      try {
        new Uint8Array(wasm.memory.buffer, input, data.length).set(data);
        const length = wasm.kael_agent_eval();
        if (!length) return null;
        return JSON.parse(decoder.decode(new Uint8Array(wasm.memory.buffer, wasm.kael_request_output(), length))) as T;
      } finally { wasm.kael_image_clear(); }
    };
    return {
      instruction: read(1), audit: read(2), redirect: read(3),
      allowsReply,
      ...(wasm.kael_agent_eval ? { agent: { admission: read(5), instruction: read(6), audit: read(2),
        clarify: read(7), withheld: read(8), allowsReply, evaluate, memoryBytes: () => wasm.memory.buffer.byteLength } } : {}),
      outletHazardReply(text) {
        return check(text, 16_384, wasm.kael_domain_active_outlet_hazard) ? read(4) : null;
      },
    };
  };
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function runMedia(config: KaelConfig, fetcher: Fetcher, rpc: ServerRpc, userId: string, runId: string, mediaId: string, path: string,
  signal: AbortSignal): Promise<Uint8Array<ArrayBuffer> | null> {
  const response = await rpc('kael_media_for_run', { p_actor: userId, p_run_id: runId, p_media_id: mediaId }, signal);
  if (!response.ok) { await response.body?.cancel(); return null; }
  const media = await response.json() as { id?: unknown; path?: unknown; byte_size?: unknown; content_hash?: unknown } | null;
  if (!media || media.id !== mediaId || media.path !== path || typeof media.byte_size !== 'number'
    || !Number.isSafeInteger(media.byte_size) || media.byte_size < 1 || media.byte_size > maxMediaBytes
    || typeof media.content_hash !== 'string' || !/^[0-9a-f]{64}$/.test(media.content_hash)) return null;
  const headers = { apikey: config.supabaseServiceKey,
    ...(!config.supabaseServiceKey.startsWith('sb_secret_') ? { authorization: `Bearer ${config.supabaseServiceKey}` } : {}) };
  const object = await fetcher(`${config.supabaseUrl}/storage/v1/object/authenticated/kael-media/${path}`, { headers, redirect: 'error', signal });
  if (!object.ok) { await object.body?.cancel(); return null; }
  const image = await readMediaBody(object);
  if (image && image.length === media.byte_size && await sha256(image) === media.content_hash) return image;
  image?.fill(0);
  return null;
}

async function readPhotos(config: KaelConfig, fetcher: Fetcher, rpc: ServerRpc, userId: string, runId: string, mediaIds: readonly string[],
  request: { description: string; service_id: string }, build: PhotosRequestBuilder, signal: AbortSignal, now: () => Date,
  log: (event: Record<string, string | number | null>) => void): Promise<string | null> {
  const photos: Uint8Array<ArrayBuffer>[] = [];
  const started = performance.now();
  let stage = 'configuration';
  let reserved: string | null = null;
  const authorize = async (payloadHash: string | null): Promise<number | null> => {
    const response = await rpc('kael_vision_authorize_photos', { p_actor: userId, p_run_id: runId, p_media_ids: mediaIds, p_payload_hash: payloadHash },
      AbortSignal.any([signal, AbortSignal.timeout(8000)]));
    if (!response.ok) { await response.body?.cancel(); return null; }
    const result = await response.json() as { price_checked_at?: unknown } | null;
    return typeof result?.price_checked_at === 'number' && Number.isSafeInteger(result.price_checked_at) ? result.price_checked_at : null;
  };
  try {
    if (!config.anthropic) return null;
    stage = 'allowance';
    const checkedAt = await authorize(null);
    if (!checkedAt) return null;
    stage = 'media';
    for (const id of mediaIds) {
      const photo = await runMedia(config, fetcher, rpc, userId, runId, id, `scene/${id}.png`, AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
      if (!photo) return null;
      photos.push(photo);
    }
    stage = 'request';
    const built = await build(photos, request, Math.floor(now().getTime() / 1000), checkedAt);
    if (!built) return null;
    stage = 'reservation';
    const payloadHash = await sha256(new TextEncoder().encode(built.body));
    if (!await authorize(payloadHash)) return null;
    reserved = payloadHash;
    stage = 'provider';
    const provider = createAnthropicProvider({ ...config.anthropic, model: 'claude-haiku-5-5', effort: 'low', serverFallback: false },
      (url, init) => fetcher(url, { ...init, body: built.body, redirect: 'error' }));
    const turn = await provider.complete({ system: '', transcript: [], tools: [], maxOutputTokens: 1,
      signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]) }, () => undefined);
    stage = turn.stopReason;
    log({ event: 'kael_model_call', run_id: runId, purpose: 'photo_reading', provider: turn.provider, model: turn.model, input_tokens: turn.usage.inputTokens,
      output_tokens: turn.usage.outputTokens, latency_ms: Math.round(performance.now() - started), photos: photos.length });
    return turn.stopReason === 'end_turn' && !turn.toolCalls.length ? turn.text : null;
  } catch (error) {
    if (signal.aborted) throw error;
    return null;
  } finally {
    for (const photo of photos) photo.fill(0);
    log({ event: 'kael_photo_reading', run_id: runId, stage, latency_ms: Math.round(performance.now() - started) });
    if (reserved) {
      const closed = await rpc('kael_vision_close_photos', { p_actor: userId, p_run_id: runId, p_payload_hash: reserved }, AbortSignal.timeout(5000)).catch(() => null);
      if (!closed?.ok) log({ event: 'kael_photo_reservation_open', run_id: runId });
      await closed?.body?.cancel();
    }
  }
}

async function visionProvider(config: KaelConfig, fetcher: Fetcher, token: string, userId: string, runId: string, mediaId: string,
  text: string, settings: NonNullable<EdgeVision['inference']>, signal: AbortSignal, now: () => Date, scopeRequired: boolean, log: (event: Record<string, string | number | null>) => void): Promise<ModelProvider & { dispose(): void }> {
  if (!config.anthropic || config.anthropic.model !== 'claude-haiku-5-5') throw new ProviderError('anthropic', 'unavailable', 'Vision provider is unavailable.');
  const domain = scopeRequired ? await settings.domain?.() : undefined;
  const reviewPilot = settings.reviewPilotId ?? (config.canaryVisionActor ? config.developerPilotId : undefined);
  const judge = domain && config.deepseek
    ? reviewPilot ? developerPilotProviders({ ...config, developerPilotId: reviewPilot }, userId, runId, '', fetcher)[0]
      : createDeepSeekProvider({ ...config.deepseek, thinking: false }, fetcher)
    : undefined;
  if (scopeRequired && (!domain || !judge)) throw new ProviderError('anthropic', 'unavailable', 'Vision scope protection is unavailable.');
  const checkedAt = settings.authorize ? await settings.authorize(userId, runId, mediaId) : settings.checkedAt;
  if (!checkedAt) throw new ProviderError('anthropic', 'budget', 'Vision allowance is unavailable.');
  const image = await runMedia(config, fetcher, createServerRpc(config, fetcher), userId, runId, mediaId, `${userId}/${mediaId}.png`,
    AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
  if (!image) throw new ProviderError('anthropic', 'unavailable', 'Vision media is unavailable.');
  let key: CryptoKey | undefined;
  try {
    if (!settings.authorize) {
      if (!settings.signingKey || !settings.sessionId) throw new ProviderError('anthropic', 'budget', 'Vision reservation is unavailable.');
      key = await crypto.subtle.importKey('raw', settings.signingKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    }
  } catch (error) { image.fill(0); throw error; }
  const bounded: Fetcher = async (url, init) => {
    if (url !== anthropicEndpoint || init.method !== 'POST' || typeof init.body !== 'string') throw new ProviderError('anthropic', 'budget', 'Vision request was refused.');
    const value = JSON.parse(init.body) as { messages?: { role?: unknown; content?: unknown }[] };
    const messages = value.messages;
    if (!Array.isArray(messages)) throw new ProviderError('anthropic', 'budget', 'Vision request was refused.');
    const index = messages.findLastIndex(message => message.role === 'user' && message.content === text);
    if (index < 0) throw new ProviderError('anthropic', 'budget', 'Vision request was refused.');
    const epoch = Math.floor(now().getTime() / 1000);
    const built = await settings.build(image, init.body, index, epoch, checkedAt);
    if (!built || built.reservation > 333_333n || built.reservation <= 0n) throw new ProviderError('anthropic', 'budget', 'Vision cost cannot be bounded.');
    const payloadHash = await sha256(new TextEncoder().encode(built.body));
    const authorize = settings.authorize;
    if (config.canaryVisionActor && (!authorize || !await authorize(userId, runId, mediaId, payloadHash))) {
      throw new ProviderError('anthropic', 'budget', 'Vision reservation was refused.');
    }
    const builtBody = JSON.parse(built.body) as Record<string, unknown>;
    const counted = await fetcher(anthropicEndpoint + '/count_tokens', { ...init, redirect: 'error',
      body: JSON.stringify({ model: builtBody.model, system: builtBody.system, messages: builtBody.messages,
        ...(builtBody.tools ? { tools: builtBody.tools } : {}) }) });
    if (!counted.ok) { await counted.body?.cancel(); throw new ProviderError('anthropic', 'budget', 'Vision token count is unavailable.'); }
    const count = await counted.json() as { input_tokens?: unknown };
    if (typeof count.input_tokens !== 'number' || !Number.isSafeInteger(count.input_tokens)
      || count.input_tokens <= 0 || count.input_tokens > 180_000) throw new ProviderError('anthropic', 'budget', 'Vision input exceeds the reserved token bound.');
    const nonce = crypto.randomUUID();
    if (authorize) {
      if (!config.canaryVisionActor && !await authorize(userId, runId, mediaId, payloadHash)) throw new ProviderError('anthropic', 'budget', 'Vision reservation was refused.');
      return fetcher(url, { ...init, body: built.body, redirect: 'error' });
    }
    if (!key) throw new ProviderError('anthropic', 'budget', 'Vision signing key is unavailable.');
    const signed = new TextEncoder().encode(`kael-vision-canary-v1|${settings.sessionId}|${nonce}|${epoch}|${payloadHash}`);
    const mac = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, signed))].map(byte => byte.toString(16).padStart(2, '0')).join('');
    const reserved = await fetcher(`${config.supabaseUrl}/rest/v1/rpc/kael_vision_canary_reserve`, {
      method: 'POST', redirect: 'error', headers: { apikey: config.supabaseAnonKey, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ p_session: settings.sessionId, p_nonce: nonce, p_epoch: epoch, p_payload_hash: payloadHash, p_mac: mac }), signal: init.signal,
    });
    if (!reserved.ok || await reserved.json() !== true) throw new ProviderError('anthropic', 'budget', 'Vision reservation was refused.');
    return fetcher(url, { ...init, body: built.body, redirect: 'error' });
  };
  const provider = createAnthropicProvider({ ...config.anthropic, model: 'claude-haiku-5-5', effort: 'low', serverFallback: false }, bounded);
  return {
    ...provider,
    async complete(request, onText) {
      const limited = { ...request, maxOutputTokens: Math.min(request.maxOutputTokens, 2048) };
      if (!domain || !judge) return provider.complete(limited, onText);
      const turn = await provider.complete({ ...limited, system: domain.instruction, tools: [], transcript: [{ role: 'user', text }] }, () => undefined);
      const outletHazard = domain.outletHazardReply?.(text);
      if (outletHazard) {
        log({ event: 'kael_vision_safety_reply', run_id: runId, category: 'active_outlet_hazard' });
        onText(outletHazard);
        return { ...turn, text: outletHazard, toolCalls: [], stopReason: 'end_turn', providerState: null };
      }
      let accepted = domain.redirect;
      if (turn.stopReason === 'end_turn' && !turn.toolCalls.length && turn.text.trim()) {
        try {
          const verdict = await judge.complete({
            system: domain.audit, transcript: [{ role: 'user', text: JSON.stringify({ request: text, reply: turn.text }) }], tools: [],
            maxOutputTokens: 24, steady: true, signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
          }, () => undefined);
          const allowed = verdict.stopReason === 'end_turn' && !verdict.toolCalls.length && domain.allowsReply(verdict.text);
          if (allowed) accepted = turn.text;
          log({ event: 'kael_vision_scope', run_id: runId, model: verdict.model, verdict: allowed ? 'allowed' : 'denied',
            input_tokens: verdict.usage.inputTokens, output_tokens: verdict.usage.outputTokens });
        } catch {
          log({ event: 'kael_vision_scope', run_id: runId, model: judge.model, verdict: 'unavailable' });
        }
      }
      onText(accepted);
      return { ...turn, text: accepted, toolCalls: [], stopReason: 'end_turn', providerState: null };
    },
    dispose: () => image.fill(0),
  };
}

async function readMediaBody(request: Request | Response, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = request.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxMediaBytes)) return null;
  if (!request.body) return null;
  signal?.throwIfAborted();
  const reader = request.body.getReader();
  const abort = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener('abort', abort, { once: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      signal?.throwIfAborted();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > maxMediaBytes) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(next.value);
    }
  } finally {
    signal?.removeEventListener('abort', abort);
    reader.releaseLock();
  }
  if (total === 0) return null;
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body;
}

async function mediaInput(request: Request, signal?: AbortSignal): Promise<{ requestId: string; conversation: string | null; mime: string; bytes: Uint8Array<ArrayBuffer> } | Response> {
  const requestId = request.headers.get('x-kael-request-id');
  const conversation = request.headers.get('x-kael-conversation-id');
  const mime = request.headers.get('content-type');
  if (!requestId || !uuidPattern.test(requestId) || (conversation && !uuidPattern.test(conversation))
    || request.headers.get('x-kael-mode') !== 'client' || !mime || !['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
    return failure(400, 'invalid_request');
  }
  let bytes: Uint8Array<ArrayBuffer> | null;
  try { bytes = await readMediaBody(request, signal); } catch { return signal?.aborted ? failure(504, 'internal') : failure(400, 'invalid_request'); }
  if (!bytes) return failure(413, 'invalid_request');
  return { requestId: requestId.toLowerCase(), conversation: conversation?.toLowerCase() || null, mime, bytes };
}

async function proxyMedia(url: string, request: Request, token: string, fetcher: Fetcher, gatewayKey?: string): Promise<Response> {
  const input = await mediaInput(request);
  if (input instanceof Response) return input;
  try {
    const headers: Record<string, string> = {
      authorization: `Bearer ${token}`, 'content-type': input.mime, 'x-kael-request-id': input.requestId, 'x-kael-mode': 'client',
    };
    if (input.conversation) headers['x-kael-conversation-id'] = input.conversation;
    if (gatewayKey) headers['x-kael-native-gateway'] = gatewayKey;
    const response = await fetcher(`${url}/v1/media`, { method: 'POST', headers, body: input.bytes,
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]), redirect: 'error' });
    return new Response(response.body, { status: response.status, headers: { ...corsHeaders, 'content-type': 'application/json', 'cache-control': 'no-store' } });
  } catch {
    return failure(503, 'internal');
  }
}

async function edgeMedia(request: Request, token: string, userId: string, config: KaelConfig, fetcher: Fetcher,
  normalize: NonNullable<GatewayDependencies['edgeVision']>['normalize'], scene: boolean, signal: AbortSignal, stage: MediaStage): Promise<Response> {
  stage('body');
  const input = await mediaInput(request, signal);
  if (input instanceof Response) return input;
  if (scene && !input.conversation) return failure(400, 'invalid_request');
  let normalized: Uint8Array<ArrayBuffer> | undefined;
  const rest = createRest(config, token, fetcher);
  const server = createServerRpc(config, fetcher);
  stage('capabilities', { bytes: input.bytes.length, mime: input.mime });
  const unavailable = () => failure(signal.aborted ? 504 : 503, 'internal');
  try {
    const capabilities = await createSupabaseStore(rest, server, userId).capabilities(signal);
    if (!capabilities.has('customer')) return failure(401, 'unauthenticated');
    const image = await normalize(input.bytes, input.mime, stage);
    normalized = image?.bytes;
    signal.throwIfAborted();
    if (!image || image.bytes.length === 0 || image.bytes.length > maxMediaBytes
      || !Number.isInteger(image.width) || image.width < 1 || !Number.isInteger(image.height) || image.height < 1) return failure(400, 'invalid_request');
    stage('hash', { normalized_bytes: image.bytes.length, width: image.width, height: image.height });
    const digest = await sha256(image.bytes);
    stage('reservation');
    const fields = { p_actor: userId, p_request_id: input.requestId, p_conversation_id: input.conversation, p_content_hash: digest, p_byte_size: image.bytes.length };
    const reservation = scene ? await server('kael_photo_reserve', fields, signal) : await server('kael_media_reserve', { ...fields, p_mode: 'client' }, signal);
    if (!reservation.ok) return unavailable();
    const item = await reservation.json() as { status?: unknown; id?: unknown; path?: unknown };
    if (item.status === 'consent_required') return failure(403, 'consent_required');
    if (item.status === 'quota') return failure(429, 'rate_limited');
    if (!['reserved', 'uploaded', 'attached'].includes(String(item.status))) return failure(400, 'invalid_request');
    if (typeof item.id !== 'string' || !uuidPattern.test(item.id) || item.path !== `${scene ? 'scene' : userId}/${item.id}.png`) return unavailable();
    if (item.status !== 'attached') {
      stage('storage');
      const serviceHeaders = { apikey: config.supabaseServiceKey,
        ...(!config.supabaseServiceKey.startsWith('sb_secret_') ? { authorization: `Bearer ${config.supabaseServiceKey}` } : {}) };
      const url = `${config.supabaseUrl}/storage/v1/object/kael-media/${item.path}`;
      const uploaded = await fetcher(url, { method: 'POST', redirect: 'error', headers: { ...serviceHeaders, 'content-type': 'image/png', 'cache-control': 'max-age=0', 'x-upsert': 'false' }, body: image.bytes, signal });
      if (!uploaded.ok) {
        if (uploaded.status !== 400 && uploaded.status !== 409) return unavailable();
        const existing = await fetcher(`${config.supabaseUrl}/storage/v1/object/authenticated/kael-media/${item.path}`, { headers: serviceHeaders, redirect: 'error', signal });
        if (!existing.ok || Number(existing.headers.get('content-length') ?? 0) > maxMediaBytes) return unavailable();
        const bytes = await readMediaBody(existing, signal);
        if (!bytes || bytes.length !== image.bytes.length || !bytes.every((byte, index) => byte === image.bytes[index])) return unavailable();
      }
      stage('upload_confirmation');
      const marked = await server('kael_media_uploaded', { p_actor: userId, p_id: item.id }, signal);
      if (!marked.ok || await marked.json() !== true) return unavailable();
    }
    const response = json(200, { id: item.id, width: image.width, height: image.height });
    response.headers.set('cache-control', 'no-store');
    return response;
  } catch { return unavailable(); } finally { input.bytes.fill(0); normalized?.fill(0); }
}

export function durableServiceUrl(raw: string | undefined): string | null {
  const value = raw?.trim().replace(/\/+$/, '');
  if (!value) return null;
  if (/^http:\/\/(?:localhost|127\.0\.0\.1|host\.docker\.internal)(?::\d{1,5})?$/.test(value)) return value;
  if (!/^https:\/\/[^/\s?#\\@]+$/.test(value)) return null;
  try { return new URL(value).origin; } catch { return null; }
}

async function proxyDurableTurn(url: string, request: Request, token: string, raw: string, scopeRequired: boolean, fetcher: Fetcher, log: (event: Record<string, string | number | null>) => void, gatewayKey?: string): Promise<Response | null> {
  const controller = new AbortController();
  const connectTimer = setTimeout(() => controller.abort(), durableConnectLimitMs);
  const disconnect = () => controller.abort();
  request.signal.addEventListener('abort', disconnect, { once: true });
  let upstream: Response;
  try {
    upstream = await fetcher(`${url}/v1/${scopeRequired ? 'sovereign-turn' : 'turn'}`, {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(gatewayKey ? { 'x-kael-native-gateway': gatewayKey } : {}) },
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
  if (action.type === 'photos') return `Mình gửi ${action.media_ids.length} ảnh hiện trường.`;
  if (action.type === 'photos_skip') return 'Mình bỏ qua bước gửi ảnh.';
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
  const scopeRequired = dependencies.env.KAEL_SOVEREIGNTY?.trim() === 'enabled';
  const nativePilot = dependencies.env.KAEL_CANARY_NATIVE_PILOT_ID?.trim();
  const edgePilot = dependencies.env.KAEL_CANARY_EDGE_AGENT_PILOT_ID?.trim();
  const nativeKey = dependencies.env.KAEL_NATIVE_GATEWAY_KEY?.trim();
  const intelligence = config?.supabaseUrl === canaryProjectUrl ? 'canary' : config?.supabaseUrl === productionProjectUrl ? 'production' : null;
  const nativeSelected = nativePilot !== undefined || nativeKey !== undefined
    || (intelligence === 'canary' && Boolean(dependencies.env.KAEL_DURABLE_URL?.trim()));
  const nativeReady = nativePilot && uuidPattern.test(nativePilot) && nativeKey && /^[0-9a-f]{64}$/.test(nativeKey)
    && durableUrl?.startsWith('https://') && config !== null && intelligence === 'canary'
    && scopeRequired && !config.developerPilotId;
  const generation = dependencies.env.KAEL_PILOT_GENERATION;
  const pilotGeneration = generation && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(generation)
    ? generation : undefined;
  const worker = dependencies.env.KAEL_PILOT_WORKER_ID;
  const pilotWorker = worker && /^[0-9a-f-]{36}$/.test(worker) ? worker : null;
  const deployment = dependencies.env.KAEL_DEPLOYMENT?.trim() || 'unknown';
  let probeBatch: { at: number; pending: Promise<Record<string, ProviderProbe> | 'throttled' | 'claim_unavailable'> } | null = null;
  let activeEdgeMedia = 0;

  return async function handle(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
    if (dependencies.canaryOnly && request.method === 'GET' && request.headers.get('x-kael-readiness') === 'vision-canary') {
      const check = dependencies.canaryReservationStatus;
      const vision = dependencies.edgeVision;
      if (!vision?.inference || !check) return canaryStatus(503, 'disabled');
      if (!config?.anthropic || config.anthropic.model !== 'claude-haiku-5-5') return canaryStatus(503, 'backend_unavailable');
      const token = /^Bearer ([A-Za-z0-9._~+/=-]{20,4096})$/.exec(request.headers.get('authorization') ?? '')?.[1];
      if (!token) return canaryStatus(401, 'sign_in_required');
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(8000)]);
      try {
        const verdict = await verifyUser(config, token, fetcher, signal);
        if (verdict.kind === 'unavailable') return canaryStatus(503, 'backend_unavailable');
        if (verdict.kind !== 'verified') return canaryStatus(401, 'sign_in_required');
        if (verdict.userId !== vision.userId) return canaryStatus(403, 'account_mismatch');
        const rest = createRest(config, token, fetcher);
        const capabilities = await createSupabaseStore(rest, createServerRpc(config, fetcher), verdict.userId).capabilities(signal);
        if (!capabilities.has('customer')) return canaryStatus(403, 'customer_required');
        const consent = await rest('consent_events?select=granted&purpose=eq.ai_sharing&order=id.desc&limit=1', { signal });
        if (!consent.ok) return canaryStatus(503, 'backend_unavailable');
        const entries: unknown = await consent.json();
        if (!Array.isArray(entries)) return canaryStatus(503, 'backend_unavailable');
        if (entries[0]?.granted !== true) return canaryStatus(403, 'consent_required');
        const reservation = await check();
        if (reservation.status === 'expired') return canaryStatus(410, 'reservation_expired');
        if (reservation.status === 'disabled') return canaryStatus(503, 'disabled');
        if (reservation.status !== 'active') return canaryStatus(503, 'backend_unavailable');
        if (reservation.remaining === 0) return canaryStatus(429, 'budget_exhausted');
        return canaryStatus(200, 'ready', reservation.remaining);
      } catch {
        return canaryStatus(503, 'backend_unavailable');
      }
    }
    if (dependencies.canaryOnly && !dependencies.edgeVision?.inference) return failure(503, 'provider_unavailable');
    if (dependencies.canaryOnly && request.method !== 'POST') return failure(403, 'invalid_request');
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
    if (nativeSelected && !nativeReady) return failure(503, 'provider_unavailable');
    if ((config.canaryTextPilot || nativeSelected || edgePilot !== undefined) && readinessMode === 'providers') return failure(403, 'invalid_request');
    const token = /^Bearer ([A-Za-z0-9._~+/=-]{20,4096})$/.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) return failure(401, 'unauthenticated');
    const accessToken = token;
    const operation = request.headers.get('x-kael-operation');
    if (request.method === 'POST' && (operation === 'media-upload' || operation === 'photo-upload')) {
      if (dependencies.textOnly) return failure(403, 'invalid_request');
      const scene = operation === 'photo-upload';
      if (scene && !dependencies.edgeVision?.inference?.photos) return failure(503, 'provider_unavailable');
      if ((!durableUrl && !dependencies.edgeVision) || (config.developerPilotId && !config.canaryVisionActor)) {
        log({ event: 'kael_media_route_unavailable', deployment, reason: config.developerPilotId ? 'pilot' : dependencies.env.KAEL_DURABLE_URL?.trim() ? 'invalid_route' : 'missing_route' });
        return failure(503, 'provider_unavailable');
      }
      if (dependencies.edgeVision) {
        if (activeEdgeMedia >= 2) return failure(429, 'rate_limited');
        activeEdgeMedia += 1;
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]);
        const started = performance.now();
        let phase = 'authentication';
        let last = started;
        const timings: string[] = [];
        const requestId = request.headers.get('x-kael-request-id') ?? '';
        const correlation = request.headers.get('sb-request-id') ?? '';
        const context = { deployment, request_id: uuidPattern.test(requestId) ? requestId : null,
          gateway_request_id: uuidPattern.test(correlation) ? correlation : null };
        log({ event: 'kael_edge_media_started', ...context, phase });
        const stage: MediaStage = (next, details) => {
          const time = performance.now();
          const duration = Math.round(time - last);
          timings.push(`media_${phase};dur=${duration}`);
          log({ event: 'kael_edge_media_stage', ...context, phase, next, duration_ms: duration, ...details });
          phase = next;
          last = time;
        };
        let response: Response;
        try {
          const verdict = await verifyUser(config, token, fetcher, signal);
          if (verdict.kind === 'unavailable') response = failure(signal.aborted ? 504 : 503, 'internal');
          else if (verdict.kind !== 'verified') response = failure(401, 'unauthenticated');
          else if (dependencies.edgeVision.userId && verdict.userId !== dependencies.edgeVision.userId) response = failure(403, 'invalid_request');
          else response = await edgeMedia(request, token, verdict.userId, config, fetcher, dependencies.edgeVision.normalize, scene, signal, stage);
        } catch {
          response = failure(signal.aborted ? 504 : 503, 'internal');
        }
        finally { activeEdgeMedia -= 1; }
        const phaseMs = Math.round(performance.now() - last);
        const totalMs = Math.round(performance.now() - started);
        timings.push(`media_${phase};dur=${phaseMs}`, `media_total;dur=${totalMs}`);
        response.headers.set('server-timing', timings.join(', '));
        log({ event: 'kael_edge_media_finished', ...context, phase, status: response.status,
          phase_ms: phaseMs, total_ms: totalMs });
        return response;
      }
      const verdict = await verifyUser(config, token, fetcher);
      if (verdict.kind === 'unavailable') return failure(503, 'internal');
      if (verdict.kind !== 'verified') return failure(401, 'unauthenticated');
      if (!durableUrl) return failure(503, 'provider_unavailable');
      return proxyMedia(durableUrl, request, token, fetcher, nativeReady ? nativeKey : undefined);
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
    if (dependencies.textOnly && turn.action.type === 'message' && turn.action.media_id) return failure(403, 'invalid_request');
    const imageTurn = turn.action.type === 'message' && turn.action.media_id !== undefined;
    const photoTurn = turn.action.type === 'photos' || turn.action.type === 'photos_skip';
    if (config.canaryTextPilot && imageTurn && (!config.canaryVisionActor
      || dependencies.edgeVision?.userId !== config.canaryVisionActor || !dependencies.edgeVision.inference?.authorize)) {
      return failure(503, 'provider_unavailable');
    }
    if (dependencies.canaryOnly && !imageTurn) return failure(403, 'invalid_request');
    const edgeImage = imageTurn && dependencies.edgeVision?.inference !== undefined;
    const canaryDomain = scopeRequired && !imageTurn && !nativeSelected && !dependencies.canaryOnly
      && intelligence !== null && dependencies.edgeVision?.inference?.domain;
    const edgeAgent = canaryDomain && config.deepseek?.model === deepseekFlashModel
      && (intelligence === 'production' || (edgePilot && uuidPattern.test(edgePilot))) ? canaryDomain : undefined;
    if (imageTurn && !edgeImage && (!durableUrl || config.developerPilotId || dependencies.edgeVision)) return failure(503, 'provider_unavailable');
    if (durableUrl && !config.developerPilotId && !edgeImage) {
      const proxied = await proxyDurableTurn(durableUrl, request, token, raw, scopeRequired, fetcher, log, nativeReady ? nativeKey : undefined);
      if (proxied) return proxied;
      if (imageTurn) return failure(503, 'provider_unavailable');
    }
    if (scopeRequired && !edgeImage && !edgeAgent && (!canaryDomain || turn.action.type !== 'message')) {
      return failure(503, 'provider_unavailable');
    }
    const verdict = await verifyUser(config, token, fetcher);
    if (verdict.kind === 'unavailable') {
      log({ event: 'kael_auth_unavailable', deployment, request_id: turn.request_id, reason: verdict.reason });
      return failure(503, 'internal');
    }
    if (verdict.kind !== 'verified') return failure(401, 'unauthenticated');
    const userId = verdict.userId;
    if (edgeImage && dependencies.edgeVision?.userId && userId !== dependencies.edgeVision.userId) return failure(403, 'invalid_request');
    const readsPhotos = edgeAgent && turn.photoRequests && !dependencies.textOnly && !(config.developerPilotId && !config.canaryVisionActor)
      && (!dependencies.edgeVision?.userId || dependencies.edgeVision.userId === userId) ? dependencies.edgeVision?.inference?.photos : undefined;
    if (photoTurn && !readsPhotos) return failure(503, 'provider_unavailable');
    if (!edgeAgent && config.developerPilotId && (turn.action.type !== 'message'
      || (!config.canaryTextPilot && request.headers.has('origin') && !/^http:\/\/(?:localhost|127\.0\.0\.1):8085$/.test(request.headers.get('origin') ?? '')))) {
      return failure(403, 'invalid_request');
    }

    let safetyReply: string | null = null;
    let safetyMetrics: { wasm_sync_ms: number; wasm_linear_bytes: number | null } | undefined;
    if (canaryDomain && turn.action.type === 'message') {
      try {
        const domain = await canaryDomain();
        const startedAt = performance.now();
        safetyReply = domain.outletHazardReply?.(turn.action.text) ?? null;
        if (safetyReply) safetyMetrics = { wasm_sync_ms: Math.round((performance.now() - startedAt) * 1000) / 1000,
          wasm_linear_bytes: domain.agent?.memoryBytes?.() ?? null };
      } catch {
        return failure(503, 'provider_unavailable');
      }
    }
    if (scopeRequired && !edgeImage && !edgeAgent && !safetyReply) return failure(503, 'provider_unavailable');
    if (!safetyReply && turn.action.type === 'message' && config.route.length === 0 && !dependencies.providers) {
      log({ event: 'kael_provider_not_ready', request_id: turn.request_id, ...configurationReport(dependencies.env) });
    }
    const rest = createRest(config, token, fetcher);
    const holder = edgeAgent && !safetyReply ? `edge-${crypto.randomUUID()}` : null;
    const rpc = createServerRpc(config, fetcher, holder ? `${holder}:1` : undefined);
    const store = dependencies.store ? dependencies.store(rest, userId) : createSupabaseStore(rest, rpc, userId);
    const setup = AbortSignal.timeout(10_000);
    let capabilities: Set<Capability>;
    let started: RunStart;
    try {
      capabilities = await store.capabilities(setup);
      if (!capabilities.has('customer')) return failure(401, 'unauthenticated');
      if (holder && edgeAgent) {
        const admitted = { p_actor: userId, p_request_id: turn.request_id, p_conversation_id: turn.conversation_id,
          p_mode: turn.mode, p_user_text: userTextFor(turn.action), p_holder: holder };
        const admission = turn.action.type === 'photos'
          ? await rpc('kael_edge_start_photos_run', { p_actor: userId, p_pilot: intelligence === 'production' ? null : edgePilot, p_request_id: turn.request_id,
            p_conversation_id: turn.conversation_id, p_user_text: userTextFor(turn.action), p_media_ids: turn.action.media_ids, p_holder: holder }, setup)
          : intelligence === 'production'
          ? await rpc('kael_edge_start_account_run', admitted, setup)
          : await rpc('kael_edge_start_leased_run', { ...admitted, p_pilot: edgePilot }, setup);
        if (!admission.ok) { await admission.body?.cancel(); return failure(503, 'internal'); }
        started = await admission.json() as RunStart;
      } else {
        started = edgeImage && turn.action.type === 'message' && turn.action.media_id
          ? await store.startMediaRun(turn.request_id, turn.conversation_id, turn.mode, turn.action.text, turn.action.media_id, setup)
          : await store.startRun(turn.request_id, turn.conversation_id, turn.mode, userTextFor(turn.action), setup);
      }
    } catch (error) {
      log({ event: 'kael_setup_failed', deployment, request_id: turn.request_id, http_status: error instanceof StoreError ? error.status : null });
      return failure(503, 'internal');
    }
    if (started.status === 'rate_limited') return failure(429, 'rate_limited');
    if (started.status === 'busy') return failure(409, 'busy');
    if (started.status === 'consent_required') return failure(403, 'consent_required');
    if (started.status === 'unavailable') return failure(503, 'provider_unavailable');
    if (started.status !== 'started' && started.status !== 'replay') return failure(400, 'invalid_request');
    const replay = started.status === 'replay' ? started : null;
    const quotaReply = started.status === 'started' && (started as { quota_exhausted?: unknown }).quota_exhausted === true
      ? accountQuotaReply : null;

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
    const runConfig: KaelConfig = edgeImage ? { ...config, enabledEffects: new Set(), perplexity: null,
      limits: { ...config.limits, maxModelCalls: Math.min(config.limits.maxModelCalls, scopeRequired ? 1 : 3), maxOutputTokens: Math.min(config.limits.maxOutputTokens, 2048) } } : config;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, request.signal, ...(edgeImage ? [AbortSignal.timeout(120_000)] : [])]);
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
          if (replay.run_status === 'completed' && replay.assistant_text !== null && !(scopeRequired && edgeImage)
            && (!safetyReply || replay.assistant_text === safetyReply)) emit({ type: 'run_completed', text: replay.assistant_text });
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
      let imageProvider: (ModelProvider & { dispose(): void }) | undefined;
      let quotaExhausted = false;
      try {
        const fixedReply = safetyReply ?? quotaReply;
        result = fixedReply ? {
          status: 'completed', text: fixedReply, complete: true, provider: null, model: null, requestedModel: null,
          inputTokens: 0, outputTokens: 0, steps: 0, error: null,
        } : await runProvider();
      } catch (error) {
        result = { status: 'failed', text: '', complete: false, provider: null, model: null, requestedModel: null, inputTokens: 0, outputTokens: 0, steps: 0,
          error: error instanceof ProviderError && error.kind === 'budget' ? 'budget_exhausted' : 'internal' };
      } finally { imageProvider?.dispose(); }
      if (quotaExhausted) result = { ...result, status: 'completed', text: accountQuotaReply, complete: true, error: null };

      async function runProvider(): Promise<RunOutcome> {
        if (!config) throw new Error('Kael configuration is unavailable.');
        if (edgeImage && turn.action.type === 'message' && turn.action.media_id && dependencies.edgeVision?.inference) {
          imageProvider = await visionProvider(config as KaelConfig, fetcher, accessToken, userId, runId, turn.action.media_id, turn.action.text,
            dependencies.edgeVision.inference, signal, now, scopeRequired, log);
        }
        if (edgeImage && !imageProvider) throw new Error('Vision provider is unavailable.');
        const wasmCore = edgeAgent ? (await edgeAgent()).agent : undefined;
        let wasmSyncMs = 0;
        const referenceGuard = !wasmCore && dependencies.edgeVision?.inference?.domain
          ? (await dependencies.edgeVision.inference.domain()).agent : undefined;
        const core = wasmCore ? { ...wasmCore, evaluate<T>(fields: Record<string, unknown>): T | null {
          const start = performance.now();
          try { return wasmCore.evaluate<T>(fields); } finally { wasmSyncMs += performance.now() - start; }
        } } : undefined;
        const meter = !core || !runConfig.deepseek ? undefined
          : intelligence === 'production' ? accountModelMeter(rpc, { actor: userId, run: runId }, () => { quotaExhausted = true; })
          : edgePilot ? pilotModelMeter(rpc, { actor: userId, pilot: edgePilot, run: runId }) : undefined;
        if (edgeAgent && (!meter || typeof core?.evaluate({ operation: 'order_reference_instruction' }) !== 'string')) {
          throw new Error('Agent core is unavailable.');
        }
        const quotesEnabled = intelligence === 'production'
          ? (started as { account_quotes_enabled?: unknown }).account_quotes_enabled === true
          : intelligence === 'canary' && edgePilot;
        const commercial = core && holder && quotesEnabled ? { evaluate: core.evaluate, rpc } : undefined;
        const perplexity = runConfig.perplexity;
        let searches = 0;
        const research = meter && perplexity ? (() => {
          const charge = async (action: string, fields: Record<string, unknown> = {}) => {
            const searched = { p_actor: userId, p_run_id: runId, p_action: action, ...fields };
            const response = intelligence === 'production'
              ? await rpc('kael_account_search', searched, AbortSignal.timeout(5000))
              : await rpc('kael_pilot_search', { ...searched, p_pilot: edgePilot }, AbortSignal.timeout(5000));
            if (!response.ok) { await response.body?.cancel(); return false; }
            return await response.json() === true;
          };
          return {
            async previous(caseId: string, units: number, searchSignal: AbortSignal) {
              const response = await rpc('kael_prior_market_research', { p_actor: userId, p_run_id: runId,
                p_case: caseId, p_units: units }, AbortSignal.any([searchSignal, AbortSignal.timeout(5000)]));
              if (!response.ok) { await response.body?.cancel(); return null; }
              const rows: unknown = await response.json();
              return Array.isArray(rows) ? rows as Record<string, unknown>[] : null;
            },
            async search(queries: readonly string[], searchSignal: AbortSignal) {
              const action = searches === 0 ? 'reserve' : 'follow';
              if (searchSignal.aborted || !await charge(action)) {
                log({ event: 'kael_research_search', run_id: runId, action, outcome: 'refused', attempt: searches + 1 });
                return null;
              }
              searches += 1;
              const result = await searchWeb(perplexity, queries, searchSignal, fetcher, 'market');
              const id = result.status === 'ok' ? result.requestId : undefined;
              const outcome = result.status === 'failed' ? result.reason : id ? 'ok' : 'invalid_response';
              log({ event: 'kael_research_search', run_id: runId, action, outcome, attempt: searches });
              if (!await charge('complete', { p_outcome: outcome, p_provider_request_id: id ?? null }) || result.status !== 'ok' || !id) return null;
              return { search_id: id, results: result.results };
            },
            record: (evidence: Record<string, unknown>) => charge('record', { p_evidence: evidence }),
          };
        })() : undefined;
        const technical = meter && perplexity ? {
          waitMs: technicalSearchWaitMs,
          async search(queries: readonly string[], domains: readonly string[], official: boolean, searchSignal: AbortSignal) {
            const charge = async (action: string, fields: Record<string, unknown> = {}) => {
              const response = await rpc('kael_technical_search', { p_actor: userId, p_run_id: runId, p_action: action, p_round: official ? 2 : 1,
                p_pilot: intelligence === 'production' ? null : edgePilot, ...fields }, AbortSignal.timeout(3000));
              if (!response.ok) { await response.body?.cancel(); return false; }
              return await response.json() === true;
            };
            if (searchSignal.aborted || !await charge('reserve')) return null;
            const result = await searchWeb(perplexity, queries, searchSignal, fetcher, official ? 'official' : 'technical', domains);
            const outcome = result.status === 'ok' ? 'ok' : result.reason;
            log({ event: 'kael_technical_search', run_id: runId, round: official ? 2 : 1, queries: queries.length, outcome, results: result.status === 'ok' ? result.results.length : 0 });
            await charge('complete', { p_outcome: outcome, p_provider_request_id: result.status === 'ok' ? result.requestId ?? null : null });
            return result.status === 'ok' ? result.results : null;
          },
        } : undefined;
        const memory = core && meter && runConfig.knowledgeEnabled ? {
          async recall(text: string, recallSignal: AbortSignal): Promise<Recall | null> {
            const query = core.evaluate<string>({ operation: 'memory_query', text });
            if (!query) return null;
            const read = async <T>(name: KaelServerOperation, fields: Record<string, unknown>): Promise<T | null> => {
              const response = await rpc(name, { p_actor: userId, p_run_id: runId, ...fields }, AbortSignal.any([recallSignal, AbortSignal.timeout(2000)]));
              if (response.ok) return await response.json() as T | null;
              await response.body?.cancel();
              return null;
            };
            const started = performance.now();
            const release = await read<{ release: number; model: string; embed: boolean }>('kael_memory_open', {});
            if (!release) return null;
            const vector = release.embed && perplexity ? await embedQuery(perplexity, release.model, query, recallSignal, fetcher) : null;
            const embedded = Math.round(performance.now() - started);
            const result = await read('kael_memory_search', { p_release: release.release, p_model: release.model, p_query: query,
              p_embedding: vector ? JSON.stringify(vector) : null });
            const recalled = result ? core.evaluate<Recall>({ operation: 'memory_recall', result }) : null;
            log({ event: 'kael_memory_recall', run_id: runId, release: release.release, embedded: Number(Boolean(vector)), embed_ms: embedded,
              total_ms: Math.round(performance.now() - started), sources: recalled?.response.items.length ?? 0, examples: recalled?.examples.length ?? 0, enough: Number(recalled?.enough === true) });
            return recalled;
          },
        } : undefined;
        const sovereign = core && meter && runConfig.deepseek
          ? { ...core, research, technical, commercial, memory, review: campaignDeepSeek(runConfig.deepseek, meter, fetcher, 'review'),
            rescue: runConfig.anthropic ? haikuRescue(runConfig.anthropic, meter, fetcher) : undefined } : undefined;
        const answer: PhotoAnswer | undefined = turn.action.type === 'photos_skip' ? { taskId: turn.action.task_id, mediaIds: null, read: async () => null }
          : turn.action.type === 'photos' ? { taskId: turn.action.task_id, mediaIds: turn.action.media_ids,
            read: draft => turn.action.type === 'photos' && readsPhotos && config
              ? readPhotos(config, fetcher, rpc, userId, runId, turn.action.media_ids, draft, readsPhotos, signal, now, log) : Promise.resolve(null) }
          : undefined;
        const outcome = turn.action.type === 'message' || turn.action.type === 'photos' || turn.action.type === 'photos_skip'
          ? await runAgentTurn({
            actor, config: sovereign ? { ...runConfig, limits: { ...runConfig.limits, maxModelCalls: sovereignMaxModelCalls } } : runConfig, store, rest,
            sovereign,
            referenceGuard,
            ...(readsPhotos ? { photoStep: { answer } } : {}),
            imageEvidence: edgeImage,
            scopeProtectedImage: edgeImage && scopeRequired,
            providers: sovereign && meter && runConfig.deepseek ? [campaignDeepSeek(runConfig.deepseek, meter, fetcher, 'generation')]
              : imageProvider ? [imageProvider] : config?.developerPilotId
              ? developerPilotProviders(config, actor.userId, runId, userTextFor(turn.action), fetcher,
                (kind, httpStatus) => log({ event: 'kael_pilot_provider_failure', run_id: runId, kind, http_status: httpStatus ?? null }), pilotGeneration)
              : (dependencies.providers ?? (value => configuredProviders(value, fetcher)))(config as KaelConfig),
            fetcher,
            runId, conversationId, emit, signal, today: todayIn(now()), log,
          })
          : await resolveApproval({
            approvalId: turn.action.approval_id, fingerprint: turn.action.fingerprint, decision: turn.action.type,
            actor, config: config as KaelConfig, store, rest, runId, emit, signal, commercial, conversationId,
          });
        if (core?.memoryBytes) log({ event: 'kael_edge_wasm_metrics', run_id: runId, wasm_sync_ms: Math.round(wasmSyncMs * 1000) / 1000,
          wasm_linear_bytes: core.memoryBytes() });
        return outcome;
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
      if (holder && persisted) {
        try {
          const released = await rpc('kael_durable_release', { p_actor: userId, p_run_id: runId, p_holder: holder, p_epoch: 1 }, AbortSignal.timeout(5000));
          await released.body?.cancel();
        } catch {
          log({ event: 'kael_edge_lease_release_failed', run_id: runId });
        }
      }
      if (safetyMetrics) log({ event: 'kael_edge_wasm_metrics', run_id: runId, ...safetyMetrics });
      log({
        event: 'kael_run', deployment, latency_ms: Math.round(performance.now() - runStartedAt), run_id: runId, request_id: turn.request_id, action: turn.action.type, status, persisted: Number(persisted), runtime: safetyReply || edgeAgent ? 'edge_wasm' : null,
        safety: safetyReply ? 'active_outlet_hazard' : null, quota: quotaReply || quotaExhausted ? 'monthly_tokens' : null, provider: result.provider, model: result.model, requested_model: result.requestedModel,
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
      headers: { ...corsHeaders, 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-kael-run-id': runId, 'x-kael-deployment': deployment,
        ...(edgeAgent || safetyReply ? { 'x-kael-runtime': 'edge-wasm' } : {}) },
    });
  };
}
