import { randomUUID } from 'node:crypto';
import { createKaelHost } from '../services/kael-core/src/gateway.ts';
import { kael, kaelModule, toolRegistry } from '../services/kael-core/src/local.ts';
import { createKaelSequence, parseKaelEvent } from '../apps/mobile/src/features/shared/kael-events.ts';

export const users = {
  customer: { id: '00000000-0000-4000-8000-0000000000a1', token: 'token-customer-aaaaaaaaaaaaaaaaaaaa' },
  other: { id: '00000000-0000-4000-8000-0000000000b2', token: 'token-other-bbbbbbbbbbbbbbbbbbbbbbbbb' },
  worker: { id: '00000000-0000-4000-8000-0000000000c3', token: 'token-worker-cccccccccccccccccccccccc' },
};

export const baseEnv = { SUPABASE_URL: 'https://project.supabase.test', SUPABASE_ANON_KEY: 'anon-key-for-tests', SUPABASE_SERVICE_ROLE_KEY: [btoa(JSON.stringify({ alg: 'HS256' })), btoa(JSON.stringify({ role: 'service_role' })).replace(/=+$/, ''), 'not-a-real-signature'].join('.').replace(/=+\./g, '.') };

export function createDb() {
  return { conversations: new Map(), runs: new Map(), messages: [], tasks: new Map(), events: [], approvals: new Map(), tools: [], requests: new Map(), capabilities: new Map() };
}

const now = () => new Date().toISOString();
const clone = value => structuredClone(value);
const { transitions } = kael.evaluate('contract');
const canTransition = (from, to) => from === to || transitions[from].includes(to);
const isTerminal = status => transitions[status].length === 0;

export class ProviderError extends Error {
  constructor(provider, kind, message, outputStarted) {
    super(message);
    Object.assign(this, { provider, kind, outputStarted });
  }
}

const passed = (name, input) => {
  const answer = kael.evaluate(name, input);
  if (answer?.error) throw new Error(answer.error);
  return answer;
};
const plainActor = ({ userId, capabilities, mode, automatic = false }) => ({ id: userId, capabilities: [...capabilities], mode, automatic });
const listed = ids => ids.map(id => toolRegistry.find(tool => tool.id === id));

export const readKaelConfig = env => kael.evaluate('config.read', { env });
export const selectTools = (actor, config) => listed(kael.evaluate('tools.select', { actor: plainActor(actor), config }));
export const confirmableTools = (actor, config) => kael.evaluate('tools.confirmable', { actor: plainActor(actor), config });
export const evaluateCall = (made, offered, actor, config, used) =>
  kael.evaluate('tools.evaluate', { name: made.name, input: made.input, offered: offered.map(tool => tool.id), actor: plainActor(actor), config, used });
export const knowledgeTerms = text => kael.evaluate('knowledge.terms', { text });
export const validateCases = cases => passed('knowledge.validate_cases', { cases });
export const validateSources = sources => passed('knowledge.validate_sources', { sources });
export const knowledgeToolResult = result => kael.evaluate('knowledge.tool_result', { result });
export const localEstimateEvidence = (item, config) => kael.evaluate('knowledge.evidence', { item, enabled: config.localEstimatePreview });
export const previewEstimate = (item, confirmed, config, scope) => kael.evaluate('knowledge.preview', { item, confirmed, enabled: config.localEstimatePreview, scope });
export const retrieveKnowledge = (fetcher, query, source = null) =>
  kael.call('knowledge.retrieve', { rest: { url: 'https://project.supabase.test', key: 'anon-key', token: 'user-token' }, query, source }, { fetcher });

export function createKaelHandler({ env, fetcher, now: clock, log, edgeVision, limits, textOnly = false, canaryOnly = false, canaryReservationStatus }) {
  const host = createKaelHost(kaelModule, { fetcher, log, now: clock, answers: canaryReservationStatus && { canary_reservation: canaryReservationStatus } });
  return request => host.serve('gateway', request, env, { textOnly, canaryOnly, vision: edgeVision ?? null, limits: limits ?? null });
}

export function createKaelEdge({ env, ...hooks }) {
  const host = createKaelHost(kaelModule, hooks);
  return request => host.serve('edge', request, env);
}

const taskJson = task => clone({ id: task.id, conversation_id: task.conversation_id, title: task.title, kind: task.kind, status: task.status, version: task.version, summary: task.summary, artifact: task.artifact, updated_at: task.updated_at });

const reconcilableStatuses = ['running', 'paused', 'waiting_for_input', 'cancelled', 'failed'];
const unresolved = approval => approval.status === 'consumed' && (approval.outcome === null || approval.outcome === 'uncertain');
const inFlight = (db, runId, except = null) => runId !== except && db.runs.get(runId)?.status === 'running';
const cardTarget = args => args.change_id ?? args.proposal_id ?? args.submission_id ?? args.invitation_id ?? args.quote_id ?? args.job_id ?? args.request_id;
const effectUnresolved = (db, owner, tool, except = null) => [...db.approvals.values()].some(item => item.owner === owner && item.tool === tool && item.id !== except && unresolved(item));

export function conversationState(db, owner, mode) {
  const conversation = [...db.conversations.values()].filter(item => item.owner === owner && item.mode === mode).at(-1) ?? null;
  const approvals = [...db.approvals.values()].filter(approval => {
    const task = db.tasks.get(approval.task_id);
    if (approval.owner !== owner || task.owner !== owner || db.conversations.get(task.conversation_id)?.mode !== mode) return false;
    if (approval.status === 'pending') {
      return task.conversation_id === conversation?.id && Date.parse(approval.expires_at) > Date.now() && task.status === 'waiting_for_approval' && task.version === approval.task_version;
    }
    return unresolved(approval) && !inFlight(db, approval.effect_run_id) && reconcilableStatuses.includes(task.status);
  }).sort((a, b) => Number(b.status === 'consumed') - Number(a.status === 'consumed')).slice(0, 12).map(approval => ({
    id: approval.id, task_id: approval.task_id, tool: approval.tool, summary: approval.summary, details: clone(approval.details), fingerprint: approval.fingerprint,
    kind: approval.status === 'pending' ? 'confirm' : 'reconcile', expires_at: approval.status === 'pending' ? approval.expires_at : null,
  }));
  if (!conversation) return { conversation_id: null, busy: false, messages: [], tasks: [], approvals };
  const busy = [...db.runs.values()].some(run => run.conversation_id === conversation.id && run.status === 'running');
  const tasks = [...db.tasks.values()].filter(task => task.owner === owner && task.conversation_id === conversation.id);
  return {
    conversation_id: conversation.id,
    busy,
    messages: db.messages.filter(m => m.conversation_id === conversation.id && m.owner === owner).map(m => ({ id: m.id, role: m.role, content: m.content, status: m.status })),
    tasks: tasks.map(task => ({ id: task.id, title: task.title, kind: task.kind, status: task.status, version: task.version, summary: task.summary })),
    approvals,
  };
}

export function memoryStore(db, owner) {
  const runningRun = runId => {
    const run = db.runs.get(runId);
    return run && run.owner === owner && run.status === 'running' ? run : null;
  };
  const ownTask = id => {
    const task = db.tasks.get(id);
    return task && task.owner === owner ? task : null;
  };
  const touch = (task, status, summary) => {
    task.status = status;
    if (summary !== undefined) task.summary = summary;
    task.version += 1;
    task.updated_at = now();
  };
  return {
    async capabilities() {
      return new Set(db.capabilities.get(owner) ?? ['customer']);
    },
    async startRun(requestId, conversationId, mode, userText) {
      const existing = [...db.runs.values()].find(run => run.owner === owner && run.request_id === requestId);
      if (existing) {
        const reply = db.messages.filter(m => m.run_id === existing.id && m.role === 'assistant').at(-1);
        return { status: 'replay', run_id: existing.id, conversation_id: existing.conversation_id, run_status: existing.status, assistant_text: reply?.content ?? null };
      }
      if (!userText.trim()) return { status: 'invalid' };
      let conversation = conversationId;
      if (conversation === null) {
        conversation = randomUUID();
        db.conversations.set(conversation, { id: conversation, owner, mode });
      } else {
        const found = db.conversations.get(conversation);
        if (!found || found.owner !== owner || found.mode !== mode) return { status: 'invalid' };
        if ([...db.runs.values()].some(run => run.conversation_id === conversation && run.status === 'running')) return { status: 'busy' };
      }
      const run = { id: randomUUID(), owner, conversation_id: conversation, request_id: requestId, status: 'running' };
      db.runs.set(run.id, run);
      db.messages.push({ id: randomUUID(), conversation_id: conversation, owner, run_id: run.id, role: 'user', content: userText.trim(), status: 'complete' });
      return { status: 'started', run_id: run.id, conversation_id: conversation };
    },
    async finishRun(input) {
      const run = runningRun(input.runId);
      if (!run) return;
      Object.assign(run, { status: input.status, provider: input.provider, steps: input.steps, error: input.error });
      if (input.text.trim()) db.messages.push({ id: randomUUID(), conversation_id: run.conversation_id, owner, run_id: run.id, role: 'assistant', content: input.text.trim(), status: input.complete && input.status === 'completed' ? 'complete' : 'incomplete' });
    },
    async loadContext(conversationId, mode, limit) {
      const history = db.messages.filter(m => m.conversation_id === conversationId && m.owner === owner).slice(-limit).map(m => ({ role: m.role, content: m.content, status: m.status }));
      const tasks = [...db.tasks.values()].filter(task => task.owner === owner && db.conversations.get(task.conversation_id)?.mode === mode
        && (!isTerminal(task.status) || task.conversation_id === conversationId || task.without_valid_price)).map(taskJson);
      return { history, tasks };
    },
    async saveTask(input) {
      const run = runningRun(input.runId);
      if (!run) return { status: 'not_found' };
      const artifact = clone(input.artifact);
      delete artifact.effect_required;
      delete artifact.effect_result;
      if (input.taskId === null) {
        if (!['pending', 'running', 'waiting_for_input'].includes(input.status) || input.conversationId !== run.conversation_id) return { status: 'invalid_transition' };
        if (input.kind === 'service_request') artifact.effect_required = true;
        const task = { id: randomUUID(), owner, conversation_id: run.conversation_id, title: input.title, kind: input.kind, status: input.status, version: 1, summary: input.summary, artifact, updated_at: now() };
        db.tasks.set(task.id, task);
        db.events.push({ task_id: task.id, event: input.event, to: task.status });
        return { status: 'ok', task: taskJson(task) };
      }
      const task = ownTask(input.taskId);
      if (!task) return { status: 'not_found' };
      if (task.version !== input.expectedVersion) return { status: 'conflict' };
      const from = task.status;
      if (!canTransition(from, input.status) || (input.status === 'waiting_for_approval' && from !== 'waiting_for_approval')
        || (from === 'waiting_for_approval' && input.status === 'running')
        || (input.status === 'completed' && from !== 'completed' && task.artifact.effect_required && task.artifact.effect_result?.status !== 'succeeded')) return { status: 'invalid_transition' };
      if (task.artifact.effect_required) artifact.effect_required = true;
      if (task.artifact.effect_result) artifact.effect_result = task.artifact.effect_result;
      task.title = input.title;
      task.artifact = artifact;
      touch(task, input.status, input.summary);
      db.events.push({ task_id: task.id, event: input.event, from, to: task.status });
      return { status: 'ok', task: taskJson(task) };
    },
    async recordTool(input) {
      if (!db.tools.some(row => row.runId === input.runId && row.callId === input.callId)) db.tools.push({ ...input, owner });
    },
    async openConversation(mode) {
      return conversationState(db, owner, mode);
    },
    async requestApproval(input) {
      if (!runningRun(input.runId)) return { status: 'invalid' };
      if (effectUnresolved(db, owner, input.tool)) return { status: 'unresolved' };
      const task = ownTask(input.taskId);
      const submits = input.tool === 'service_request_submit';
      if (!task || task.kind !== (submits ? 'service_request' : 'workflow_action') || !['running', 'waiting_for_input'].includes(task.status)) return { status: 'invalid' };
      if (task.version !== input.expectedVersion) return { status: 'stale' };
      const draft = task.artifact.draft;
      if (submits && (!draft || draft.missing.length > 0 || input.args.description !== draft.description || input.args.location !== draft.location || input.args.preferred_time !== draft.preferred_time)) return { status: 'invalid' };
      if (JSON.stringify(input.args.photos ?? []) !== JSON.stringify(task.artifact.photos?.media_ids ?? []) || (input.args.photo_note ?? '') !== (task.artifact.photos?.note ?? '')) return { status: 'invalid' };
      for (const approval of db.approvals.values()) if (approval.task_id === task.id && approval.status === 'pending') approval.status = 'superseded';
      const closed = [];
      for (const older of db.approvals.values()) if (older.owner === owner && older.task_id !== task.id && older.status === 'pending' && older.tool === input.tool && cardTarget(older.args) !== undefined && cardTarget(older.args) === cardTarget(input.args)) {
        older.status = 'superseded';
        touch(db.tasks.get(older.task_id), 'cancelled', 'Đã thay bằng thẻ mới hơn cho cùng việc này.');
        closed.push(taskJson(db.tasks.get(older.task_id)));
      }
      touch(task, 'waiting_for_approval', 'Đang chờ bạn xác nhận gửi yêu cầu');
      const approval = { id: randomUUID(), owner, task_id: task.id, tool: input.tool, args: clone(input.args), fingerprint: input.fingerprint, summary: input.summary, details: clone(input.details), task_version: task.version, status: 'pending', outcome: null, result: null, effect_run_id: null, effect_task_version: null, expires_at: new Date(Date.now() + input.ttlSeconds * 1000).toISOString() };
      db.approvals.set(approval.id, approval);
      return { status: 'ok', approval_id: approval.id, expires_at: approval.expires_at, task: taskJson(task), closed };
    },
    async consumeApproval(runId, id, fingerprint, allowedTools, intent) {
      const approval = db.approvals.get(id);
      const run = runningRun(runId);
      if (!approval || approval.owner !== owner || !run || !['approve', 'reconcile'].includes(intent)) return { status: 'invalid' };
      const task = db.tasks.get(approval.task_id);
      if ((intent === 'approve' && task.conversation_id !== run.conversation_id)
        || db.conversations.get(task.conversation_id)?.mode !== db.conversations.get(run.conversation_id)?.mode) return { status: 'invalid' };
      if (approval.fingerprint !== fingerprint) return { status: 'mismatch' };
      if (intent === 'reconcile' && approval.status !== 'consumed') return { status: 'unconfirmed' };
      if (!allowedTools.includes(approval.tool)) return { status: 'unavailable' };
      const view = { tool: approval.tool, args: clone(approval.args), task_id: task.id, summary: approval.summary, details: clone(approval.details) };
      if (approval.status === 'consumed') {
        if (approval.outcome === null || approval.outcome === 'uncertain') {
          if (inFlight(db, approval.effect_run_id, run.id)) return { status: 'busy' };
          if (!reconcilableStatuses.includes(task.status)) return { status: 'stale' };
          if (task.status === 'paused' || task.status === 'waiting_for_input') touch(task, 'running', 'Đang kiểm tra lại yêu cầu đã được xác nhận');
          Object.assign(approval, { effect_run_id: run.id, effect_task_version: task.version });
          return { status: 'reconcile', ...view };
        }
        return { status: 'consumed', outcome: approval.outcome, result: clone(approval.result), task_id: task.id };
      }
      if (approval.status === 'rejected') return { status: 'rejected' };
      if (approval.status !== 'pending') return { status: approval.status === 'expired' ? 'expired' : 'stale' };
      if (Date.parse(approval.expires_at) <= Date.now()) { approval.status = 'expired'; return { status: 'expired' }; }
      if (task.version !== approval.task_version || task.status !== 'waiting_for_approval') { approval.status = 'superseded'; return { status: 'stale' }; }
      if (effectUnresolved(db, owner, approval.tool, approval.id)) return { status: 'unresolved' };
      touch(task, 'running', 'Đang gửi yêu cầu đã được xác nhận');
      Object.assign(approval, { status: 'consumed', effect_run_id: run.id, effect_task_version: task.version });
      return { status: 'ok', ...view };
    },
    async completeApproval(runId, id, outcome, result) {
      const approval = db.approvals.get(id);
      const run = runningRun(runId);
      if (!approval || approval.owner !== owner || approval.status !== 'consumed' || !run || approval.effect_run_id !== run.id) return { status: 'invalid' };
      const task = db.tasks.get(approval.task_id);
      if (approval.outcome === 'succeeded' || approval.outcome === 'failed') return { status: 'final', outcome: approval.outcome, result: clone(approval.result), task: taskJson(task) };
      let verified = outcome;
      const created = db.requests.get(result.resource_id);
      const kind = approval.tool === 'service_request_submit' ? 'service_request' : result.resource_kind;
      if (outcome === 'succeeded' && approval.tool === 'service_request_submit' && (created?.owner !== owner || created?.key !== id)) verified = 'uncertain';
      const target = verified === 'succeeded' ? 'completed' : verified === 'failed' ? 'waiting_for_input' : 'paused';
      const closed = task.status === 'cancelled' || task.status === 'failed';
      if (task.version !== approval.effect_task_version || !(closed || task.status === 'running') || (!closed && !canTransition(task.status, target))) {
        approval.outcome = 'uncertain';
        approval.result = { reason: 'task_changed' };
        return { status: 'conflict', outcome: 'uncertain', result: clone(approval.result), task: taskJson(task) };
      }
      approval.outcome = verified;
      approval.result = verified === 'succeeded' ? { resource_kind: kind, resource_id: result.resource_id } : { reason: outcome === 'succeeded' ? 'unverified_result' : result.reason ?? 'unverified_result' };
      if (closed) {
        if (verified === 'succeeded') {
          task.artifact.effect_result = { status: 'succeeded', resource_kind: kind, resource_id: result.resource_id };
          touch(task, task.status);
        }
        return { status: 'ok', outcome: verified, result: clone(approval.result), task: taskJson(task) };
      }
      if (verified === 'succeeded') {
        task.artifact.effect_result = { status: 'succeeded', resource_kind: kind, resource_id: result.resource_id };
        touch(task, 'completed', 'Đã gửi yêu cầu dịch vụ; chưa có thợ hay lịch hẹn được xác nhận');
      } else if (verified === 'failed') touch(task, 'waiting_for_input', 'Hệ thống chưa nhận yêu cầu; bản nháp vẫn được giữ');
      else touch(task, 'paused', 'Chưa xác định được kết quả gửi; có thể xác nhận lại an toàn');
      return { status: 'ok', outcome: verified, result: clone(approval.result), task: taskJson(task) };
    },
    async concludeEffect() {
      return { status: 'unsupported' };
    },
    async preferences() {
      return [];
    },
    async manageMemory() {
      return true;
    },
    async autonomy() {
      return [];
    },
    async rejectApproval(runId, id, fingerprint) {
      const approval = db.approvals.get(id);
      const run = runningRun(runId);
      if (!approval || approval.owner !== owner || !run) return { status: 'invalid' };
      const task = db.tasks.get(approval.task_id);
      if (task.conversation_id !== run.conversation_id) return { status: 'invalid' };
      if (approval.fingerprint !== fingerprint) return { status: 'mismatch' };
      if (approval.status !== 'pending') return { status: ['rejected', 'consumed', 'expired'].includes(approval.status) ? approval.status : 'stale' };
      if (Date.parse(approval.expires_at) <= Date.now()) { approval.status = 'expired'; return { status: 'expired' }; }
      approval.status = 'rejected';
      if (task.status === 'waiting_for_approval' && task.version === approval.task_version) touch(task, 'waiting_for_input', 'Bạn đã dừng bước gửi; bản nháp vẫn được giữ');
      return { status: 'ok', task: taskJson(task) };
    },
  };
}

export function backend(db, options = {}) {
  const calls = [];
  const fixtures = { requests: [], quotes: [], jobs: [], workerCards: [], earnings: [], search: null, ...options };
  const userFor = header => Object.values(options.identities ?? users).find(user => header === `Bearer ${user.token}`);
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  async function fetcher(input, init = {}) {
    const url = new URL(String(input));
    const user = userFor(init.headers?.authorization ?? init.headers?.Authorization);
    calls.push({ path: url.pathname + url.search, method: init.method ?? 'GET', user: user?.id ?? null, body: init.body ? JSON.parse(init.body) : null });
    if (url.hostname === 'api.perplexity.ai') return fixtures.search ? fixtures.search(init) : json(500, {});
    if (url.pathname === '/auth/v1/user') return user ? json(200, { id: user.id, is_anonymous: false }) : json(401, {});
    const serviceCall = init.headers?.authorization === `Bearer ${baseEnv.SUPABASE_SERVICE_ROLE_KEY}` || init.headers?.apikey === baseEnv.SUPABASE_SERVICE_ROLE_KEY;
    if (serviceCall && url.pathname === '/rest/v1/rpc/kael_runtime_ready') return json(200, true);
    if (serviceCall && url.pathname === '/rest/v1/rpc/kael_claim_provider_probe') {
      if (fixtures.claimFailure) return fixtures.claimFailure();
      const granted = db.probeWindow === undefined || Date.now() - db.probeWindow >= 60_000;
      if (granted) db.probeWindow = Date.now();
      return json(200, granted);
    }
    if (!user) return json(401, {});
    if (url.pathname === '/rest/v1/service_requests') return json(200, fixtures.requests.filter(row => row.owner_id === user.id).map(({ owner_id: _owner, ...row }) => row));
    if (url.pathname === '/rest/v1/service_quotes') return json(200, fixtures.quotes.filter(row => fixtures.requests.some(r => r.id === row.request_id && r.owner_id === user.id)));
    if (url.pathname === '/rest/v1/rpc/get_dispatch_summary') {
      if (fixtures.dispatchUnavailable) return json(404, {});
      const ids = JSON.parse(init.body).p_request_ids;
      return json(200, (fixtures.dispatch ?? []).filter(row => ids.includes(row.request_id) && fixtures.requests.some(r => r.id === row.request_id && r.owner_id === user.id)));
    }
    if (url.pathname === '/rest/v1/service_jobs') return json(200, fixtures.jobs.filter(row => fixtures.requests.some(r => r.id === row.request_id && r.owner_id === user.id)));
    if (url.pathname === '/rest/v1/job_change_requests') return json(200, fixtures.jobChanges ?? []);
    if (url.pathname === '/rest/v1/service_job_pauses') return json(200, fixtures.pauses ?? []);
    if (url.pathname === '/rest/v1/service_job_releases') return json(200, fixtures.releases ?? []);
    if (url.pathname === '/rest/v1/rpc/job_worker_cards') return fixtures.workerNames ? json(200, fixtures.workerNames) : json(404, {});
    if (url.pathname === '/rest/v1/rpc/service_job_terms') return fixtures.jobTerms ? json(200, fixtures.jobTerms) : json(404, {});
    if (url.pathname === '/rest/v1/rpc/finance_checkout_read') return fixtures.checkouts ? json(200, fixtures.checkouts[JSON.parse(init.body).p_job] ?? { state: 'unavailable' }) : json(404, {});
    if (url.pathname === '/rest/v1/rpc/my_service_cases') return json(200, fixtures.serviceCases ?? []);
    if (url.pathname === '/rest/v1/service_scope_changes') return json(200, fixtures.scopeChanges ?? []);
    if (url.pathname === '/rest/v1/service_submissions') return json(200, (fixtures.submissions ?? []).filter(row => fixtures.jobs.some(j => j.id === row.job_id && fixtures.requests.some(r => r.id === j.request_id && r.owner_id === user.id))));
    const worker = (db.capabilities.get(user.id) ?? []).includes('worker');
    if (url.pathname === '/rest/v1/rpc/customer_booking_status') return json(200, (fixtures.bookingStatus ?? []).filter(row => fixtures.requests.some(r => r.id === row.request_id && r.owner_id === user.id)));
    if (url.pathname === '/rest/v1/rpc/customer_settlement_status') return json(200, (fixtures.settlementStatus ?? []).filter(row => fixtures.requests.some(r => r.id === row.request_id && r.owner_id === user.id)));
    if (url.pathname === '/rest/v1/rpc/worker_booking_status') return json(200, worker ? fixtures.workerBookings ?? [] : []);
    if (url.pathname === '/rest/v1/rpc/worker_corrections') return json(200, worker ? fixtures.workerCorrections ?? [] : []);
    if (url.pathname === '/rest/v1/rpc/worker_settlement_status') return json(200, worker ? fixtures.workerSettlements ?? [] : []);
    if (url.pathname === '/rest/v1/rpc/worker_job_cards') return json(200, worker ? fixtures.workerCards : []);
    if (url.pathname === '/rest/v1/rpc/worker_offers') return json(200, worker ? fixtures.workerOffers ?? [] : []);
    if (url.pathname === '/rest/v1/service_invitations') return json(200, []);
    if (url.pathname === '/rest/v1/notifications') return json(200, []);
    if (url.pathname === '/rest/v1/rpc/worker_jobs') return json(200, worker ? fixtures.workerJobs ?? [] : []);
    if (url.pathname === '/rest/v1/rpc/worker_earnings') return json(200, worker ? fixtures.earnings : []);
    if (url.pathname === '/rest/v1/rpc/kael_read_context') return json(200, worker ? { status: 'ok', state: 'assigned' } : { status: 'unavailable' });
    if (url.pathname === '/rest/v1/rpc/kael_knowledge_search') return fixtures.knowledge ? fixtures.knowledge(JSON.parse(init.body), user, init) : json(404, {});
    if (url.pathname === '/rest/v1/rpc/submit_service_request') {
      if (fixtures.submitFailure) return fixtures.submitFailure();
      const body = JSON.parse(init.body);
      const existing = [...db.requests.values()].find(row => row.owner === user.id && row.key === body.p_submission_key);
      if (existing) return json(200, existing.id);
      const id = randomUUID();
      db.requests.set(id, { id, owner: user.id, key: body.p_submission_key, description: body.p_description, location: body.p_location });
      return json(200, id);
    }
    return json(404, {});
  }
  return { fetcher, calls, fixtures };
}

export function scriptedProvider(id, steps) {
  const requests = [];
  return {
    id,
    requests,
    async complete(request, onText) {
      requests.push({ system: request.system, transcript: clone(request.transcript), tools: request.tools.map(tool => tool.name) });
      const next = steps.shift();
      if (!next) throw new Error('scripted provider exhausted');
      const step = typeof next === 'function' ? await next(request) : next;
      for (const chunk of step.partial ?? []) onText(chunk);
      if (step.error) throw new ProviderError(id, step.error, 'scripted failure', (step.partial ?? []).length > 0);
      for (const chunk of step.text ?? []) onText(chunk);
      const tools = step.tools ?? [];
      return {
        model: step.servedModel, text: [...(step.partial ?? []), ...(step.text ?? [])].join(''), toolCalls: tools, stopReason: step.stop ?? (tools.length > 0 ? 'tool_use' : 'end_turn'),
        usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0 },
      };
    },
  };
}

const failureStatus = { auth: 401, billing: 402, unavailable: 404, timeout: 408, rate_limit: 429, overloaded: 503, server: 500, bad_request: 400 };
const plain = content => typeof content === 'string' ? content : content.filter(block => block.type === 'text').map(block => block.text).join('');

function anthropicRequest(body) {
  const transcript = body.messages.map(({ role, content }) => {
    const blocks = typeof content === 'string' ? [] : content;
    const results = blocks.filter(block => block.type === 'tool_result');
    if (results.length) return { role: 'tool', results: results.map(block => ({ callId: block.tool_use_id, content: block.content, isError: block.is_error })) };
    if (role === 'user') return { role, text: plain(content) };
    return { role, text: plain(content), toolCalls: blocks.filter(block => block.type === 'tool_use').map(({ id, name, input }) => ({ id, name, input })) };
  });
  return { system: plain(body.system), transcript, tools: (body.tools ?? []).map(({ name, description, input_schema }) => ({ name, description, inputSchema: input_schema })), maxOutputTokens: body.max_tokens };
}

function deepSeekRequest(body) {
  const transcript = [];
  for (const { role, content, tool_calls, tool_call_id } of body.messages.slice(1)) {
    if (role === 'tool') {
      if (transcript.at(-1)?.role !== 'tool') transcript.push({ role, results: [] });
      transcript.at(-1).results.push({ callId: tool_call_id, content });
    } else if (role === 'user') transcript.push({ role, text: content });
    else transcript.push({ role, text: content ?? '', toolCalls: (tool_calls ?? []).map(({ id, function: made }) => ({ id, name: made.name, input: JSON.parse(made.arguments) })) });
  }
  return { system: body.messages[0].content, transcript, tools: (body.tools ?? []).map(({ function: { name, description, parameters } }) => ({ name, description, inputSchema: parameters })), maxOutputTokens: body.max_tokens };
}

function anthropicFrames(model) {
  const frame = data => `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;
  const usage = { input_tokens: 100, output_tokens: 1 };
  let written = false;
  const text = delta => (written ? '' : frame({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }))
    + (written = true, frame({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: delta } }));
  return {
    open: turn => frame({ type: 'message_start', message: { id: 'msg_fixture', model: turn?.model ?? model, usage } }), text,
    end: turn => (written ? frame({ type: 'content_block_stop', index: 0 }) : '') + turn.toolCalls.map(({ id, name, input }, at) => frame({ type: 'content_block_start', index: at + 1, content_block: { type: 'tool_use', id, name, input: {} } })
      + frame({ type: 'content_block_delta', index: at + 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } }) + frame({ type: 'content_block_stop', index: at + 1 })).join('')
      + frame({ type: 'message_delta', delta: { stop_reason: turn.stopReason }, usage: { output_tokens: turn.usage.outputTokens } }) + frame({ type: 'message_stop' }),
  };
}

function deepSeekFrames(model) {
  const frame = data => `data: ${JSON.stringify(data)}\n\n`;
  const reasons = { end_turn: 'stop', tool_use: 'tool_calls', max_tokens: 'length', refusal: 'content_filter' };
  return {
    open: () => '', text: delta => frame({ choices: [{ index: 0, delta: { content: delta }, finish_reason: null }] }),
    end: ({ model: served = model, toolCalls, stopReason, usage: { inputTokens, outputTokens, cachedInputTokens } }) => (toolCalls.length ? frame({ choices: [{ index: 0, finish_reason: null, delta: {
      tool_calls: toolCalls.map(({ id, name, input }, index) => ({ index, id, type: 'function', function: { name, arguments: JSON.stringify(input) } })) } }] }) : '')
      + frame({ model: served, choices: [{ index: 0, delta: {}, finish_reason: reasons[stopReason] ?? 'aborted' }] })
      + frame({ choices: [], usage: { prompt_tokens: inputTokens, completion_tokens: outputTokens, total_tokens: inputTokens + outputTokens, prompt_cache_hit_tokens: cachedInputTokens, prompt_cache_miss_tokens: inputTokens - cachedInputTokens } })
      + 'data: [DONE]\n\n',
  };
}

function modelReply(provider, init) {
  const anthropic = 'x-api-key' in init.headers;
  const body = JSON.parse(init.body);
  const frames = (anthropic ? anthropicFrames : deepSeekFrames)(body.model);
  const { promise, resolve, reject } = Promise.withResolvers();
  const encoder = new TextEncoder();
  let output = null;
  let abandoned = false;
  const send = text => { if (text) output.enqueue(encoder.encode(text)); };
  const open = turn => {
    if (output) return;
    const stream = new ReadableStream({ start(controller) { output = controller; }, cancel() { abandoned = true; } });
    send(frames.open(turn));
    resolve(new Response(stream, { headers: { 'content-type': 'text/event-stream' } }));
  };
  init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  provider.complete({ ...(anthropic ? anthropicRequest : deepSeekRequest)(body), signal: init.signal }, delta => {
    open();
    send(frames.text(delta));
  }).then(turn => {
    open(turn);
    send(frames.end(turn));
    output.close();
  }).catch(async error => {
    while (output && !abandoned && !init.signal?.aborted && output.desiredSize < 1) await new Promise(resolve => setImmediate(resolve));
    if (output) output.error(new TypeError('connection reset'));
    else if (failureStatus[error.kind]) resolve(new Response('{}', { status: failureStatus[error.kind] }));
    else reject(error);
  });
  return promise;
}

const serverRoutes = {
  kael_start_run: (store, body) => store.startRun(body.p_request_id, body.p_conversation_id, body.p_mode, body.p_user_text),
  kael_edge_start_media_run: (store, body) => store.startRun(body.p_request_id, body.p_conversation_id, body.p_mode, body.p_user_text),
  kael_finish_run: async (store, body) => {
    await store.finishRun({ runId: body.p_run_id, status: body.p_status, text: body.p_text, complete: body.p_complete, provider: body.p_provider, model: body.p_model, steps: body.p_steps, error: body.p_error });
    return true;
  },
  kael_save_task: (store, body) => store.saveTask({ taskId: body.p_task_id, conversationId: body.p_conversation_id, runId: body.p_run_id, expectedVersion: body.p_expected_version, title: body.p_title,
    kind: body.p_kind, status: body.p_status, summary: body.p_summary, artifact: body.p_artifact, event: body.p_event }),
  kael_record_tool: async (store, body) => {
    await store.recordTool({ runId: body.p_run_id, callId: body.p_call_id, taskId: body.p_task_id, tool: body.p_tool, sideEffect: body.p_side_effect, outcome: body.p_outcome, fingerprint: body.p_fingerprint, error: body.p_error });
    return true;
  },
  kael_request_approval: (store, body) => store.requestApproval({ runId: body.p_run_id, taskId: body.p_task_id, expectedVersion: body.p_expected_version, tool: body.p_tool, args: body.p_args,
    fingerprint: body.p_fingerprint, summary: body.p_summary, details: body.p_details, ttlSeconds: body.p_ttl_seconds }),
  kael_consume_approval: (store, body) => store.consumeApproval(body.p_run_id, body.p_approval_id, body.p_fingerprint, body.p_allowed_tools, body.p_intent),
  kael_complete_approval: (store, body) => store.completeApproval(body.p_run_id, body.p_approval_id, body.p_outcome, body.p_result),
  kael_reject_approval: (store, body) => store.rejectApproval(body.p_run_id, body.p_approval_id, body.p_fingerprint),
  kael_conclude_effect: (store, body) => store.concludeEffect(body.p_run_id, body.p_approval_id),
};

const ownerRoutes = {
  'rpc/kael_actor_capabilities': async store => {
    const known = await store.capabilities();
    return { customer: known.has('customer'), worker: known.has('worker') };
  },
  kael_messages: async (store, _body, query) => (await store.loadContext(query.get('conversation_id').slice(3), null, Number(query.get('limit')))).history.map((row, at) => ({ seq: at + 1, ...row })).reverse(),
  'rpc/kael_context_tasks': async (store, body) => (await store.loadContext(body.p_conversation_id, body.p_mode, 1)).tasks,
  'rpc/kael_context_summary': async () => null,
  'rpc/kael_open_conversation': (store, body) => store.openConversation(body.p_mode),
  'rpc/kael_manage_memory': (store, body) => store.manageMemory(body),
  kael_memory_preferences: store => store.preferences(),
  kael_autonomy: store => store.autonomy(),
};

const modelHosts = ['api.deepseek.com', 'api.anthropic.com'];
const modelKeys = [{ DEEPSEEK_API_KEY: 'fixture-key', KAEL_DEEPSEEK_MODEL: 'deepseek-scripted', KAEL_MODEL_ROUTE: 'deepseek' }, { ANTHROPIC_API_KEY: 'fixture-key', KAEL_ANTHROPIC_MODEL: 'claude-scripted', KAEL_MODEL_ROUTE: 'deepseek,anthropic' }];

export const modelEnv = providers => Object.assign({}, ...modelKeys.slice(0, providers.length));

export function modelServer(providers, fetcher) {
  const models = new Map(providers.map((provider, place) => [modelHosts[place], provider]));
  return async (input, init = {}) => {
    const provider = models.get(new URL(String(input)).hostname);
    return provider ? modelReply(provider, init) : fetcher(input, init);
  };
}

export function storeServer(fetcher, db, { identities = users, wrapStore = store => store } = {}) {
  const actorOf = init => Object.values(identities).find(user => init.headers.authorization === `Bearer ${user.token}`)?.id;
  return async (input, init = {}) => {
    const url = new URL(String(input));
    const name = url.pathname.replace('/rest/v1/', '');
    const body = init.body && name.startsWith('rpc/') ? JSON.parse(init.body) : null;
    const internal = serverRoutes[name.replace('rpc/', '')];
    const actor = internal ? body.p_actor : actorOf(init);
    const route = internal ?? ownerRoutes[name];
    if (!route || !actor) return fetcher(input, init);
    try {
      return Response.json(await route(wrapStore(memoryStore(db, actor)), body, url.searchParams) ?? null);
    } catch {
      return new Response('{}', { status: 500 });
    }
  };
}

export function recorded(calls, fetcher) {
  return (input, init = {}) => {
    const url = new URL(String(input));
    calls.push({ path: url.pathname, query: url.search, headers: init.headers ?? {}, body: init.body ?? null });
    return fetcher(input, init);
  };
}

export function lastToolResults(request) {
  const item = [...request.transcript].reverse().find(entry => entry.role === 'tool');
  return item ? item.results.map(result => JSON.parse(result.content)) : [];
}

export function call(name, input, id = `call_${randomUUID().slice(0, 8)}`) {
  return { id, name, input };
}

export function harness({ env = {}, providers = () => [], fixtures = {}, db = createDb(), wrapStore = store => store, wrapFetcher = fetcher => fetcher, limits } = {}) {
  const service = backend(db, fixtures);
  const logs = [];
  const outbound = [];
  const models = providers();
  const handle = createKaelHandler({
    env: { ...baseEnv, ...modelEnv(models), ...env },
    fetcher: recorded(outbound, modelServer(models, storeServer(wrapFetcher(service.fetcher), db, { identities: fixtures.identities, wrapStore }))),
    now: () => new Date('2026-11-03T03:00:00Z'),
    log: event => logs.push(event), limits,
  });
  async function send(user, body) {
    const response = await handle(new Request('https://edge.test/functions/v1/kael', {
      method: 'POST',
      headers: { authorization: `Bearer ${user.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }));
    if (!response.headers.get('content-type')?.startsWith('application/x-ndjson')) return { status: response.status, error: await response.json(), events: [] };
    const lines = (await response.text()).split('\n').filter(Boolean);
    const sequence = createKaelSequence();
    const events = lines.map(line => {
      const event = parseKaelEvent(line);
      if (!event) throw new Error(`Event rejected by the mobile contract parser: ${line}`);
      if (sequence(event) !== 'accept') throw new Error('Event rejected by the mobile sequence contract');
      return event;
    });
    return { status: response.status, events, runId: response.headers.get('x-kael-run-id') };
  }
  async function message(user, text, { mode = 'client', conversation = null, requestId = randomUUID() } = {}) {
    return send(user, { request_id: requestId, conversation_id: conversation, mode, action: { type: 'message', text } });
  }
  async function decide(user, conversation, approval, approve = true, fingerprint = approval.fingerprint, mode = 'client') {
    return send(user, { request_id: randomUUID(), conversation_id: conversation, mode, action: { type: approve ? 'approve' : 'reject', approval_id: approval.id, fingerprint } });
  }
  async function reconcile(user, conversation, approval, fingerprint = approval.fingerprint) {
    return send(user, { request_id: randomUUID(), conversation_id: conversation, mode: 'client', action: { type: 'reconcile', approval_id: approval.id, fingerprint } });
  }
  return { db, service, handle, send, message, decide, reconcile, logs, outbound };
}

export function terminal(result) {
  return result.events.at(-1);
}

export function conversationOf(result) {
  return result.events.find(event => event.type === 'run_started')?.conversation_id ?? null;
}

export function effectsCount(db) {
  return db.requests.size;
}
