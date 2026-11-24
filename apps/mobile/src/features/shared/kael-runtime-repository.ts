import { Platform } from 'react-native';
import { AuthSessionError, authenticatedCanaryReadinessRequest, authenticatedFunctionRequest, authenticatedImageFunctionRequest, authenticatedRequest, kaelVisionCanaryFunction, type FunctionFetch } from '@/lib/authenticated-rest';
import { ConfigError, visionCanaryPreviewEnabled } from '@/lib/config';

import { createKaelSequence, kaelFailureCodes, parseKaelConversationSnapshot, parseKaelEvent, type KaelConversationSnapshot, type KaelEvent, type KaelFailureCode } from './kael-events';

export type KaelMode = 'client' | 'worker';

export type KaelTurnAction =
  | { type: 'message'; text: string; media_id?: string }
  | { type: 'approve' | 'reject' | 'reconcile'; approval_id: string; fingerprint: string };

export type KaelTurnRequest = { requestId: string; conversationId: string | null; mode: KaelMode; action: KaelTurnAction };

export type KaelTurnOutcome =
  | { kind: 'terminal'; event: Extract<KaelEvent, { type: 'run_completed' | 'run_failed' }> }
  | { kind: 'refused'; code: KaelFailureCode; message: string; retryable: boolean }
  | { kind: 'interrupted' }
  | { kind: 'cancelled' };

export type KaelImage = { uri: string; mimeType?: string; fileSize?: number };

const imageUploadNotices = {
  validation: 'Chưa gửi được ảnh. Vui lòng chọn ảnh JPEG, PNG hoặc WebP hợp lệ, tối đa 5 MB.',
  source: 'Chưa đọc được ảnh đã chọn. Vui lòng chọn lại ảnh.',
  authentication: 'Phiên đăng nhập đã hết hạn hoặc thay đổi. Vui lòng đăng nhập lại để gửi ảnh.',
  consent: 'Bạn cần đồng ý chia sẻ dữ liệu với AI trước khi gửi ảnh cho Kael.',
  access: 'Tài khoản này chưa được cấp quyền gửi ảnh cho Kael.',
  account_mismatch: 'Hãy đăng xuất và đăng nhập bằng tài khoản Khách hàng thử nghiệm.',
  customer_required: 'Tài khoản thử nghiệm chưa có quyền Khách hàng.',
  reservation_expired: 'Phiên thử nghiệm Kael Vision đã hết hạn.',
  budget_exhausted: 'Đã dùng hết lượt thử nghiệm Kael Vision.',
  disabled: 'Phiên thử nghiệm Kael Vision chưa được kích hoạt.',
  backend_unavailable: 'Chưa kiểm tra được Kael Vision. Vui lòng thử lại.',
  routing: 'Điểm kết nối nhận ảnh của Kael chưa sẵn sàng. Vui lòng kiểm tra cấu hình bản xem trước.',
  transport: 'Không kết nối được với Kael để gửi ảnh. Vui lòng thử lại.',
  unavailable: 'Kael tạm thời không thể nhận ảnh. Vui lòng thử lại sau.',
  limit: 'Kael đang giới hạn số ảnh có thể gửi. Vui lòng thử lại sau.',
  timeout: 'Gửi ảnh quá thời gian chờ. Ảnh và nội dung vẫn ở bản nháp để bạn thử lại.',
  response: 'Kael trả về phản hồi ảnh không hợp lệ. Vui lòng thử lại.',
} as const;

const readinessFailures = {
  sign_in_required: 401, account_mismatch: 403, customer_required: 403, consent_required: 403,
  reservation_expired: 410, budget_exhausted: 429, disabled: 503, backend_unavailable: 503,
} as const;
type CanaryReadinessFailure = keyof typeof readinessFailures;
export type CanaryReadiness = { status: 'ready'; remaining: number; deployment: string } | { status: CanaryReadinessFailure };

export function kaelCanaryReadinessNotice(status: CanaryReadinessFailure): string {
  return imageUploadNotices[status === 'sign_in_required' ? 'authentication' : status === 'consent_required' ? 'consent' : status];
}

export async function checkKaelCanaryReadiness(userId: string, signal: AbortSignal): Promise<CanaryReadiness> {
  if (!visionCanaryPreviewEnabled()) return { status: 'disabled' };
  try {
    const response = await authenticatedCanaryReadinessRequest(userId, AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
    if (response.status === 401) return { status: 'sign_in_required' };
    const body: { status?: unknown; remaining?: unknown } | null = await response.json();
    const deployment = response.headers.get('x-kael-deployment');
    if (response.status === 200 && body?.status === 'ready' && typeof body.remaining === 'number'
      && Number.isInteger(body.remaining) && body.remaining >= 1 && body.remaining <= 3 && deployment) {
      return { status: 'ready', remaining: body.remaining, deployment };
    }
    const status = body?.status;
    return typeof status === 'string' && Object.hasOwn(readinessFailures, status)
      && response.status === readinessFailures[status as CanaryReadinessFailure]
      ? { status: status as CanaryReadinessFailure } : { status: 'backend_unavailable' };
  } catch (error) {
    return { status: error instanceof AuthSessionError ? 'sign_in_required' : 'backend_unavailable' };
  }
}

class KaelImageUploadError extends Error {
  readonly reason: keyof typeof imageUploadNotices;

  constructor(reason: keyof typeof imageUploadNotices) {
    super(imageUploadNotices[reason]);
    this.name = 'KaelImageUploadError';
    this.reason = reason;
  }
}

export function kaelImageUploadNotice(error: unknown): string {
  return error instanceof KaelImageUploadError ? error.message : imageUploadNotices.unavailable;
}

async function prepareWebImage(original: Blob, signal: AbortSignal): Promise<Blob> {
  if (Platform.OS !== 'web' || original.size < 512 * 1024 || typeof createImageBitmap !== 'function') return original;
  const image = await createImageBitmap(original);
  try {
    if (signal.aborted) throw new KaelImageUploadError('timeout');
    const scale = Math.min(1, 1120 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return original;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>(resolve => canvas.toBlob(blob =>
      resolve(blob && blob.type === 'image/jpeg' && blob.size > 0 && blob.size < original.size ? blob : original), 'image/jpeg', 0.85));
  } finally { image.close(); }
}

export async function uploadKaelImage(userId: string, image: KaelImage, requestId: string, conversationId: string | null, signal: AbortSignal): Promise<string> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 35_000);
  let rejectDeadline: (() => void) | undefined;
  const deadline = new Promise<never>((_, reject) => {
    rejectDeadline = () => reject(new KaelImageUploadError('timeout'));
    if (controller.signal.aborted) rejectDeadline();
    else controller.signal.addEventListener('abort', rejectDeadline, { once: true });
  });
  try {
    return await Promise.race([deadline, uploadPreparedImage(userId, image, requestId, conversationId, controller.signal)]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    if (rejectDeadline) controller.signal.removeEventListener('abort', rejectDeadline);
  }
}

async function uploadPreparedImage(userId: string, image: KaelImage, requestId: string, conversationId: string | null, signal: AbortSignal): Promise<string> {
  if (!image.mimeType || !['image/jpeg', 'image/png', 'image/webp'].includes(image.mimeType)
    || (image.fileSize !== undefined && (image.fileSize <= 0 || image.fileSize > 5 * 1024 * 1024))) throw new KaelImageUploadError('validation');
  let original: Blob;
  const canary = visionCanaryPreviewEnabled();
  if (canary) {
    const readiness = await checkKaelCanaryReadiness(userId, signal);
    if (readiness.status !== 'ready') throw new KaelImageUploadError(readiness.status === 'sign_in_required' ? 'authentication'
      : readiness.status === 'consent_required' ? 'consent' : readiness.status);
  }
  const measure = (name: string, start: number, detail?: Record<string, number | string>) => {
    if (canary && Platform.OS === 'web') performance.measure(`kael:image:${name}`, { start, end: performance.now(), detail });
  };
  const sourceStarted = performance.now();
  try {
    const source = await fetch(image.uri, { signal });
    if (!source.ok) throw new KaelImageUploadError('source');
    original = await source.blob();
  } catch {
    throw new KaelImageUploadError('source');
  }
  measure('blob', sourceStarted, { bytes: original.size, mime: image.mimeType });
  if (original.size === 0 || original.size > 5 * 1024 * 1024) throw new KaelImageUploadError('validation');
  const source = original.type === image.mimeType ? original : new Blob([original], { type: image.mimeType });
  let body: Blob;
  const preparationStarted = performance.now();
  try { body = await prepareWebImage(source, signal); } catch { throw new KaelImageUploadError(signal.aborted ? 'timeout' : 'validation'); }
  measure('preparation', preparationStarted, { bytes: body.size, mime: body.type });
  if (signal.aborted) throw new KaelImageUploadError('timeout');
  let response: Response;
  const transportStarted = performance.now();
  try {
    response = await authenticatedImageFunctionRequest(userId, canary ? kaelVisionCanaryFunction : 'kael', body, requestId, conversationId, signal);
  } catch (error) {
    if (error instanceof AuthSessionError) throw new KaelImageUploadError('authentication');
    if (error instanceof ConfigError) throw new KaelImageUploadError('routing');
    throw new KaelImageUploadError('transport');
  } finally {
    measure('authenticated_transport', transportStarted);
  }
  let result: unknown;
  try { result = await response.json(); } catch { result = undefined; }
  if (!response.ok) {
    const error = typeof result === 'object' && result !== null && 'error' in result ? result.error : null;
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
    if (response.status === 401) throw new KaelImageUploadError('authentication');
    if (response.status === 504) throw new KaelImageUploadError('timeout');
    if (response.status === 403) throw new KaelImageUploadError(code === 'consent_required' ? 'consent' : 'access');
    if (response.status === 404 || response.status === 405 || code === 'provider_unavailable') throw new KaelImageUploadError('routing');
    if ([400, 413, 415, 422].includes(response.status)) throw new KaelImageUploadError('validation');
    if (response.status === 429) throw new KaelImageUploadError('limit');
    throw new KaelImageUploadError('unavailable');
  }
  if (typeof result !== 'object' || result === null || !('id' in result) || typeof result.id !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.id)) throw new KaelImageUploadError('response');
  return result.id;
}

function refused(code: KaelFailureCode, message: string, retryable: boolean): KaelTurnOutcome {
  return { kind: 'refused', code, message, retryable };
}

function requestFailure(error: unknown, signal: AbortSignal): KaelTurnOutcome {
  if (signal.aborted) return { kind: 'cancelled' };
  if (error instanceof ConfigError) {
    return refused('provider_unavailable', `Cấu hình kết nối Kael trên bản TestFlight chưa hợp lệ: ${error.message}`, false);
  }
  if (error instanceof AuthSessionError) {
    return refused('unauthenticated', 'Phiên Supabase Auth không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.', false);
  }
  return { kind: 'interrupted' };
}

const streamingFetch: FunctionFetch = async (url, init) => {
  const { fetch } = await import('expo/fetch');
  return fetch(url, init);
};

async function refusalFrom(response: Response): Promise<KaelTurnOutcome> {
  try {
    const payload = (await response.json()) as { error?: { code?: unknown; message?: unknown; retryable?: unknown } };
    const code = payload.error?.code;
    if (typeof code === 'string' && (kaelFailureCodes as readonly string[]).includes(code) && typeof payload.error?.message === 'string') {
      return refused(code as KaelFailureCode, payload.error.message, payload.error.retryable === true);
    }
  } catch { return refusalForStatus(response.status); }
  return refusalForStatus(response.status);
}

function refusalForStatus(status: number): KaelTurnOutcome {
  if (status === 401) return refused('unauthenticated', 'Phiên Supabase Auth không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.', false);
  if (status === 403) return refused('invalid_request', 'Tài khoản này chưa được cấp quyền dùng Kael ở chế độ hiện tại.', false);
  if (status === 429) return refused('rate_limited', 'Kael đang nhận quá nhiều yêu cầu từ tài khoản này. Vui lòng thử lại sau ít phút.', true);
  if ([502, 503, 504].includes(status)) return refused('provider_unavailable', `Kael Backend hoặc AI Provider hiện không sẵn sàng (HTTP ${status}). Vui lòng thử lại sau.`, true);
  return refused('provider_error', `Kael không nhận được phản hồi hợp lệ từ Backend (HTTP ${status}). Vui lòng thử lại.`, true);
}

export const kaelReconnectDelaysMs: readonly number[] = [1000, 2000, 4000, 8000, 15000];

type KaelAttempt = { outcome: KaelTurnOutcome; durable: boolean; answered: boolean };

async function attemptKaelTurn(
  userId: string,
  request: KaelTurnRequest,
  onAnswer: (durable: boolean) => (event: KaelEvent) => void,
  signal: AbortSignal,
  fetcher: FunctionFetch,
): Promise<KaelAttempt> {
  let response: Response;
  try {
    const functionName = request.action.type === 'message' && request.action.media_id && visionCanaryPreviewEnabled() ? 'kael-vision-canary' : 'kael';
    response = await authenticatedFunctionRequest(userId, functionName, {
      request_id: request.requestId,
      conversation_id: request.conversationId,
      mode: request.mode,
      action: request.action,
    }, signal, fetcher);
  } catch (error) {
    return { outcome: requestFailure(error, signal), durable: false, answered: false };
  }
  const durable = response.headers?.get?.('x-kael-runtime') === 'durable';
  const onEvent = onAnswer(durable);
  if (!response.ok) return { outcome: await refusalFrom(response), durable, answered: true };
  if (!response.body) return { outcome: { kind: 'interrupted' }, durable, answered: true };

  return { outcome: await readKaelStream(response.body.getReader(), onEvent, signal), durable, answered: true };
}

function waitFor(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, milliseconds);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

function reconnectable(outcome: KaelTurnOutcome, attached: boolean): boolean {
  return outcome.kind === 'interrupted' || (attached && outcome.kind === 'refused' && outcome.code === 'busy' && outcome.retryable);
}

export async function streamKaelTurn(
  userId: string,
  request: KaelTurnRequest,
  onEvent: (event: KaelEvent) => void,
  signal: AbortSignal,
  fetcher: FunctionFetch = streamingFetch,
  reconnectDelays: readonly number[] = kaelReconnectDelaysMs,
): Promise<KaelTurnOutcome> {
  let delivered = 0;
  let durableRun = false;
  const deliver = (event: KaelEvent) => {
    if (event.seq <= delivered) return;
    delivered = event.seq;
    onEvent(event);
  };
  const answer = (attemptDurable: boolean) => (event: KaelEvent) => {
    if (!durableRun || attemptDurable) return deliver(event);
    if (event.type === 'run_completed' || (event.type === 'run_failed' && event.code !== 'busy')) deliver({ ...event, seq: delivered + 1 });
  };
  const attempt = async (): Promise<KaelAttempt> => {
    const knewDurable = durableRun;
    const result = await attemptKaelTurn(userId, request, answer, signal, fetcher);
    durableRun = durableRun || result.durable;
    if (!knewDurable || result.durable || result.outcome.kind !== 'terminal') return result;
    const { event } = result.outcome;
    if (event.type === 'run_failed' && event.code === 'busy') return { ...result, outcome: { kind: 'interrupted' } };
    return { ...result, outcome: { kind: 'terminal', event: { ...event, seq: delivered } } };
  };
  let latest = await attempt();
  for (const delay of reconnectDelays) {
    const recoverable = durableRun || !latest.answered;
    if (!recoverable || signal.aborted || !reconnectable(latest.outcome, delivered > 0)) break;
    await waitFor(delay, signal);
    if (signal.aborted) return { kind: 'cancelled' };
    latest = await attempt();
  }
  return signal.aborted && latest.outcome.kind === 'interrupted' ? { kind: 'cancelled' } : latest.outcome;
}

export type KaelStreamReader = { read: () => Promise<{ value?: Uint8Array; done: boolean }>; cancel: () => Promise<void> };

export async function readKaelStream(reader: KaelStreamReader, onEvent: (event: KaelEvent) => void, signal: AbortSignal): Promise<KaelTurnOutcome> {
  const decoder = new TextDecoder();
  let buffer = '';
  const sequence = createKaelSequence();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (!line) continue;
        const event = parseKaelEvent(line);
        const verdict = event ? sequence(event) : 'broken';
        if (!event || verdict === 'broken') {
          await reader.cancel();
          return { kind: 'interrupted' };
        }
        if (verdict === 'duplicate') continue;
        onEvent(event);
        if (event.type === 'run_completed' || event.type === 'run_failed') {
          await reader.cancel();
          return { kind: 'terminal', event };
        }
      }
    }
  } catch {
    return signal.aborted ? { kind: 'cancelled' } : { kind: 'interrupted' };
  }
  return { kind: 'interrupted' };
}

export type KaelRestRequest = typeof authenticatedRequest;

export async function loadKaelConversation(userId: string, mode: KaelMode, signal: AbortSignal, request: KaelRestRequest = authenticatedRequest): Promise<KaelConversationSnapshot> {
  const response = await request(userId, 'rpc/kael_conversation_state', { method: 'POST', body: JSON.stringify({ p_mode: mode }), signal });
  if (!response.ok) throw new Error(`Kael conversation state failed with HTTP ${response.status}`);
  const snapshot = parseKaelConversationSnapshot(await response.json());
  if (!snapshot) throw new Error('Kael conversation state is outside the contract');
  return snapshot;
}

export type KaelFeedbackTarget = { messageId: string } | { runId: string };
export type KaelFeedbackRating = 'up' | 'down';
export type KaelFeedbackReason = 'inaccurate' | 'too_long' | 'ignored_request' | 'other';

export async function setKaelFeedback(userId: string, target: KaelFeedbackTarget, rating: KaelFeedbackRating | null, reason: KaelFeedbackReason | null, signal: AbortSignal, request: KaelRestRequest = authenticatedRequest): Promise<void> {
  const response = await request(userId, 'rpc/set_kael_feedback', {
    method: 'POST',
    signal,
    body: JSON.stringify({
      p_message_id: 'messageId' in target ? target.messageId : null,
      p_run_id: 'runId' in target ? target.runId : null,
      p_rating: rating,
      p_reason: rating === 'down' ? reason : null,
    }),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error('Could not save feedback');
}
