import assert from 'node:assert/strict';
import { copyFile, readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { serviceCases } from '../services/kael-core/src/knowledge-cases.ts';
import { createEdgeVisionDomain, createEdgeVisionNormalizer, createEdgeVisionRequestBuilder } from '../services/kael-core/src/gateway.ts';
import { readKaelConfig } from '../services/kael-core/src/config.ts';
import { runAgentTurn } from '../services/kael-core/src/runtime.ts';
import { baseEnv, createDb, memoryStore, scriptedProvider, users } from './kael-test-harness.mjs';

const file = process.argv[2];
if (!file || process.argv.length < 3 || process.argv.length > 4) throw new Error('Provide one compiled Edge Vision WASM module and an optional output path.');
const { instance } = await WebAssembly.instantiate(await readFile(file), {});
const crc = data => {
  let value = 0xffffffff;
  for (const byte of data) {
    value ^= byte;
    for (let i = 0; i < 8; i += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const name = Buffer.from(type);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc(Buffer.concat([name, data])));
  return Buffer.concat([size, name, data, checksum]);
};
const header = Buffer.alloc(13);
header.writeUInt32BE(2, 0);
header.writeUInt32BE(2, 4);
header[8] = 8;
header[9] = 2;
const metadata = Buffer.from('fixture\0private-test-metadata');
const pixels = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 0]);
const pngHeader = Buffer.from('89504e470d0a1a0a', 'hex');
const image = Buffer.concat([pngHeader, chunk('IHDR', header), chunk('tEXt', metadata), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
const normalize = createEdgeVisionNormalizer(async () => new Uint8Array(await readFile(file)));
let decoded;
const [first, second] = await Promise.all([normalize(image, 'image/png', (stage, details) => {
  if (stage === 'normalized_copy') decoded = details;
}), normalize(image, 'image/png')]);
assert.ok(first && second);
assert.deepEqual(first.bytes, second.bytes);
assert.equal(first.width, 2);
assert.equal(first.height, 2);
assert.deepEqual(decoded, { decoded_width: 2, decoded_height: 2 });
assert.equal(Buffer.from(first.bytes).includes(metadata), false);
assert.equal(await normalize(image, 'image/jpeg'), null);
assert.equal(await normalize(image, 'image/svg+xml'), null);
assert.equal(await normalize(new Uint8Array(5 * 1024 * 1024 + 1), 'image/png'), null);
const run = (bytes, type) => {
  const pointer = instance.exports.kael_image_input(bytes.length);
  assert.notEqual(pointer, 0);
  new Uint8Array(instance.exports.memory.buffer, pointer, bytes.length).set(bytes);
  return instance.exports.kael_image_normalize(type);
};
const length = run(image, 1);
assert.ok(length > 0);
assert.equal(instance.exports.kael_image_width(), 2);
assert.equal(instance.exports.kael_image_height(), 2);
const output = Buffer.from(new Uint8Array(instance.exports.memory.buffer, instance.exports.kael_image_output(), length));
assert.deepEqual(output.subarray(0, 8), pngHeader);
assert.equal(output.includes(metadata), false);
const readDomain = createEdgeVisionDomain(async () => new Uint8Array(await readFile(file)));
const domain = await readDomain();
const draft = { description: 'Vệ sinh máy lạnh', service_id: 'aircon', location: 'Quận 7', missing: [] };
const pricedDraft = { draft, diagnostic_readiness: { scope_ready: true }, price_offer: { kind: 'kael_price_proposal' }, effect_required: true };
const revise = next => domain.agent.evaluate({ operation: 'revise_draft', artifact: pricedDraft, draft: next });
assert.deepEqual(revise(draft), pricedDraft);
const moved = { ...draft, location: 'Quận 3' };
assert.deepEqual(revise(moved), { draft: moved, effect_required: true });
assert.match(domain.agent.evaluate({ operation: 'submission_price_summary', artifact: pricedDraft }), /^Gửi yêu cầu chưa có báo giá/);
const completedDraft = { id: 'task', kind: 'service_request', status: 'completed', conversation_id: 'conversation', artifact: pricedDraft };
assert.deepEqual(domain.agent.evaluate({ operation: 'prepare_price', task: completedDraft, args: { task_id: 'task' },
  conversation: 'conversation', run_id: 'run', evidence: null }), { error: 'pricing_task_not_active' });
const commercialTools = domain.agent.evaluate({ operation: 'commercial_tools' });
for (const [action, status, outcome] of [
  ['start', 'ready', 'succeeded'], ['issue', 'proposed', 'succeeded'], ['start', 'proposed', 'uncertain'],
  ['start', 'unavailable', 'denied'], ['start', 'access_denied', 'denied'], ['start', 'unsupported_scope', 'denied'],
  ['issue', 'worker_declined', 'failed'], ['issue', 'no_eligible_reviewer', 'unavailable'],
  ['issue', 'stale_draft', 'failed'], ['evidence', 'fresh_evidence_required', 'failed'],
  ['issue', 'interrupted', 'failed'], ['issue', 'transport_unconfirmed', 'uncertain'],
]) {
  const result = domain.agent.evaluate({ operation: 'recovery_outcome', action, status });
  assert.equal(result.outcome, outcome);
  assert.equal(typeof result.content.error === 'string', outcome !== 'succeeded');
}
const recoveryTools = commercialTools.filter(tool => tool.id.startsWith('pricing_recovery_'));
assert.deepEqual(recoveryTools.map(tool => tool.id), ['pricing_recovery_start', 'pricing_recovery_issue']);
for (const tool of recoveryTools) {
  assert.equal(tool.effect, 'service_quote_decision');
  assert.equal(tool.requires, 'customer');
  assert.deepEqual(tool.modes, ['client']);
  const taskId = '11111111-1111-4111-8111-111111111111';
  assert.equal(domain.agent.evaluate({ operation: 'commercial_args', id: tool.id, args: { task_id: taskId } }), true);
  assert.equal(domain.agent.evaluate({ operation: 'commercial_args', id: tool.id, args: { task_id: taskId, amount_minor: 1 } }), false);
}
const ownCode = 'NS-7K4M-9Q2D-3C5F';
const revokedCode = 'NS-3456-789A-BCDE';
const inventedCode = 'NS-5555-6666-7777';
const assigned = [{ jobs: [{ job_id: 'current', order_reference: ownCode }, { job_id: 'replaced', order_reference: revokedCode }] }];
const orderReply = (reads, current, chunks) => domain.agent.evaluate({ operation: 'order_reference_reply', mode: 'worker', reads, current, text: chunks.join('') });
assert.equal(orderReply(assigned, [{ order_reference: ownCode }], [ownCode, ' ', revokedCode, ' ', 'NS-5555-', '6666-7777']), `${ownCode} … …`);
assert.equal(orderReply([], [{ order_reference: ownCode }], [ownCode]), '…');
assert.equal(orderReply(assigned, [], [ownCode]), '…');
assert.deepEqual(domain.agent.evaluate({ operation: 'order_reference_event', event: { question: { prompt: inventedCode } } }), { question: { prompt: '…' } });
const store = memoryStore(createDb(), users.worker.id);
const started = await store.startRun(crypto.randomUUID(), null, 'worker', `Mã đơn của công việc là gì? Có phải ${inventedCode}?`);
const activeJob = crypto.randomUUID();
let workerReads = 0;
const events = [];
const outcome = await runAgentTurn({
  actor: { mode: 'worker', userId: users.worker.id, capabilities: new Set(['worker']), autonomy: 'ask' },
  config: readKaelConfig(baseEnv), store,
  rest: async path => {
    if (path === 'rpc/worker_jobs_with_references') {
      workerReads += 1;
      return Response.json(workerReads === 1
        ? [{ job_id: activeJob, stage: 'assigned', order_reference: ownCode }, { job_id: crypto.randomUUID(), stage: 'assigned', order_reference: revokedCode }]
        : [{ job_id: activeJob, stage: 'assigned', order_reference: ownCode }]);
    }
    assert.notEqual(path, 'rpc/worker_jobs');
    return Response.json([]);
  },
  sovereign: { ...domain.agent, review: scriptedProvider('deepseek', [{ text: ['{"scope":"service"}'] }, { text: ['allow'] }]) },
  providers: [scriptedProvider('deepseek', [{ tools: [{ id: 'worker-read', name: 'worker_jobs', input: {} }] },
    { text: ['Mã đơn ', ownCode, ', ', revokedCode, ', NS-5555-', '6666-7777.'] }])],
  runId: started.run_id, conversationId: started.conversation_id, emit: event => events.push(event), signal: new AbortController().signal,
  fetcher: async () => assert.fail('No provider or network requests'), today: '2026-12-05',
});
assert.equal(workerReads, 2);
assert.equal(outcome.text, `Mã đơn ${ownCode}, …, ….`);
assert.equal(outcome.persistedText, 'Mã đơn …, …, ….');
assert.deepEqual(events.filter(event => event.type === 'message_delta').map(event => event.text), [outcome.text]);
const legacyStore = memoryStore(createDb(), users.worker.id);
const legacyStarted = await legacyStore.startRun(crypto.randomUUID(), null, 'worker', `Mã đơn của công việc là gì? Có phải ${inventedCode}?`);
const legacyEvents = [];
const legacy = await runAgentTurn({
  actor: { mode: 'worker', userId: users.worker.id, capabilities: new Set(['worker']), autonomy: 'ask' },
  config: readKaelConfig(baseEnv), store: legacyStore, rest: async () => Response.json([]),
  referenceGuard: domain.agent,
  providers: [scriptedProvider('deepseek', [{ text: ['Mã đơn là NS-5555-', '6666-7777 hoặc ', ownCode, '.'] }])],
  runId: legacyStarted.run_id, conversationId: legacyStarted.conversation_id, emit: event => legacyEvents.push(event), signal: new AbortController().signal,
  fetcher: async () => assert.fail('No provider or network requests'), today: '2026-12-05',
});
assert.equal(legacy.status, 'completed');
assert.equal(legacy.text, 'Mã đơn là … hoặc ….');
assert.ok(legacyEvents.every(event => event.type !== 'message_delta' || !/5555|6666|7777|7K4M/.test(event.text)));
assert.deepEqual(legacyEvents.filter(event => event.type === 'message_delta').map(event => event.text), [legacy.text]);
const brokenStore = memoryStore(createDb(), users.worker.id);
const brokenStarted = await brokenStore.startRun(crypto.randomUUID(), null, 'worker', 'Mã đơn của công việc là gì?');
const brokenEvents = [];
const broken = await runAgentTurn({
  actor: { mode: 'worker', userId: users.worker.id, capabilities: new Set(['worker']), autonomy: 'ask' },
  config: readKaelConfig(baseEnv), store: brokenStore, rest: async () => Response.json([]),
  referenceGuard: { evaluate: () => null },
  providers: [scriptedProvider('deepseek', [{ text: ['Mã đơn là NS-5555-', '6666-7777.'] }])],
  runId: brokenStarted.run_id, conversationId: brokenStarted.conversation_id, emit: event => brokenEvents.push(event), signal: new AbortController().signal,
  fetcher: async () => assert.fail('No provider or network requests'), today: '2026-12-05',
});
assert.equal(broken.status, 'failed');
assert.equal(broken.text, '');
assert.equal(brokenEvents.filter(event => event.type === 'message_delta').length, 0);
assert.match(domain.instruction, /household work/);
assert.equal(domain.allowsReply('allow'), true);
assert.match(domain.outletHazardReply('Ổ cắm đang phát tia lửa và có mùi khét. Cần sửa ngay.'), /Đừng chạm vào ổ cắm, rút phích hoặc tự sửa/);
assert.equal(domain.outletHazardReply('Ổ cắm ở phòng khách cần thay mặt che.'), null);
assert.equal(domain.outletHazardReply('Máy lạnh đang nhỏ nước.'), null);
assert.equal(domain.outletHazardReply('Ổ cắm không có mùi khét và không phát tia lửa.'), null);
assert.equal(domain.outletHazardReply('Nếu ổ cắm bốc khói thì làm gì?'), null);
assert.ok(domain.outletHazardReply('Ổ điện bốc khói tôi không biết làm gì.'));
assert.equal(domain.outletHazardReply('Ổ cắm ở phòng khách nhà tôi bị lỏng, cắm sạc điện thoại lúc ăn lúc không, không có mùi khét hay tia lửa.'), null);
assert.ok(domain.outletHazardReply('Ổ cắm đang có mùi khét và tia lửa.'));
const routes = new Map();
for (const row of serviceCases) {
  const { case_id: source_id, revision: source_revision, canonical_problem: title } = row;
  const hash = 'a'.repeat(64);
  const item = { source_id, source_revision, title, excerpt: title, corpus_version: 'fixture',
    content_hash: hash, valid_as_of: '2026-11-04', locale: 'vi-VN', relevance_score: 1,
    citation_ref: 'kael:' + source_id + '@' + source_revision + '#' + hash, retrieval_method: 'exact_alias',
    source_kind: 'synthetic_case', provenance: 'synthetic_seed', trust_tier: 'provisional', source_uri: null,
    case_data: { ...row, price_prior: null } };
  const output = domain.agent.evaluate({ operation: 'knowledge', response: { status: 'matched', items: [item] } });
  const [{ pricing_route: route, ...compact }] = output.items;
  assert.equal(compact.case_data, undefined);
  assert.equal(compact.citation_ref, item.citation_ref);
  routes.set(route, (routes.get(route) ?? 0) + 1);
}
assert.equal(serviceCases.length, 180);
const marketCase = latest => domain.agent.evaluate({ operation: 'market_case', latest });
assert.equal(marketCase('Ở TP.HCM, tra giá công thay vòi bếp cho đúng 1 cái giúp tôi.')?.case_id, 'plumbing.tap-replace');
assert.equal(marketCase('Tra giá công sửa vòi nước rò cho 2 vòi.')?.case_id, 'plumbing.tap-drip');
assert.equal(marketCase('Thay 1 vòi bếp ở quận 7 thì tiền công tầm bao nhiêu?')?.case_id, 'plumbing.tap-replace');
assert.equal(marketCase('Nhờ Kael ước tính chi phí thay 1 cái vòi lavabo giúp mình.')?.case_id, 'plumbing.tap-replace');
assert.equal(marketCase('Sửa 2 vòi đang rỉ thì tiền công bao nhiêu?')?.case_id, 'plumbing.tap-drip');
assert.equal(marketCase('Tra giá thay vòi bếp, tôi chưa biết số lượng.'), null);
assert.equal(marketCase('Tôi không tra giá thay vòi bếp cho 1 cái.'), null);
assert.equal(marketCase('Thay vòi hoặc sửa vòi đang chảy, tra giá cho 1 cái.'), null);
assert.equal(marketCase('Vệ sinh 2 máy lạnh treo tường 1HP ở Bình Thạnh thì giá bao nhiêu?')?.case_id, 'air_conditioning.deep-clean');
assert.equal(marketCase('Vệ sinh máy lạnh treo tường giá bao nhiêu?'), null);
assert.equal(marketCase('Thông tắc ống thoát nước 1 máy lạnh giá bao nhiêu?')?.case_id, 'air_conditioning.indoor-water');
assert.deepEqual(domain.agent.evaluate({ operation: 'knowledge_queries', query: 'Phân biệt đường thoát nước bị tắc với nguyên nhân khác, máy lạnh nhỏ nước' }),
  ['Phân biệt đường thoát nước bị tắc với nguyên nhân khác, máy lạnh nhỏ nước', 'duong thoat nuoc tac may lanh nho nuoc', 'duong thoat nuoc tac may lanh']);
assert.match(domain.agent.withheld, /Các chi tiết bạn đã mô tả vẫn được giữ/);
assert.deepEqual(domain.agent.evaluate({ operation: 'verified_amounts', offer: { kind: 'kael_price_proposal', amount_minor: 300000 },
  evidence: { kind: 'market_estimate', units: 2, min_vnd: 300000, max_vnd: 500000, observed_bands: [[300000, 300000], [500000, 500000]],
    selected: [{ min_vnd: 150000, max_vnd: 150000 }, { min_vnd: 250000, max_vnd: 250000 }] } }), [150000, 250000, 300000, 500000]);
assert.deepEqual(domain.agent.evaluate({ operation: 'verified_amounts', offer: null, evidence: { kind: 'insufficient', min_vnd: 1 } }), []);
assert.match(domain.agent.admission, /nonbinding price proposal for a household service or the authorized draft is service, never mixed/);
assert.match(domain.agent.audit, /verified_amounts/);
const splitPrices = { kind: 'market_estimate', unit: 'may', units: 1, scope: 'Vệ sinh máy lạnh',
  min_vnd: 150000, max_vnd: 250000, observed_bands: [[150000, 150000], [200000, 200000], [250000, 250000]],
  exclusions: 'Không gồm nạp gas.', uncertainty: 'Giá tham khảo.', selected: [{ url: 'https://a.example.vn/gia' }] };
const disjointPrices = evidence => domain.agent.evaluate({ operation: 'market_has_disjoint_prices', evidence });
assert.equal(disjointPrices(splitPrices), true);
assert.equal(disjointPrices({ ...splitPrices, observed_bands: [[150000, 250000]] }), false);
assert.equal(disjointPrices({ ...splitPrices, kind: 'insufficient' }), false);
const splitSummary = domain.agent.evaluate({ operation: 'market_summary', evidence: splitPrices });
assert.match(splitSummary, /150\.000 VND và 200\.000 VND và 250\.000 VND/);
assert.doesNotMatch(splitSummary, /150\.000\s*[–-]\s*250\.000/);
const offerLine = domain.agent.evaluate({ operation: 'offer_summary', evidence: { kind: 'market_estimate', units: 2, unit: 'may' },
  offer: { kind: 'kael_price_proposal', binding: false, amount_minor: 300000, comparable_urls: ['https://a.example.vn/gia', 'https://b.vn/gia'] } });
assert.match(offerLine, /300\.000 VND cho 2 máy.*2 nguồn độc lập/);
assert.equal(domain.agent.evaluate({ operation: 'offer_summary', evidence: { kind: 'market_estimate', units: 2, unit: 'may' },
  offer: { kind: 'kael_price_proposal', binding: true, amount_minor: 300000, comparable_urls: ['https://a.example.vn/gia', 'https://b.vn/gia'] } }), null);
const tapResearch = latest => domain.agent.evaluate({
  operation: 'market_intent',
  latest,
  args: { case_id: 'plumbing.tap-replace', units: 1, scope_confirmed: true },
  items: [{ source_id: 'plumbing.tap-replace', source_kind: 'synthetic_case', citation_ref: 'kael:plumbing.tap-replace@1' }],
  conversation: 'test-conversation',
});
const tapPlan = tapResearch('Thay 1 vòi bếp thì giá công bao nhiêu?');
const tapRefinement = tapResearch('Tìm thêm nguồn khác về giá công thay 1 vòi bếp. Nhà ở 424 đường thử nghiệm.');
assert.equal(tapPlan?.kind, 'research_plan');
assert.equal(tapRefinement?.kind, 'research_plan');
assert.notEqual(tapRefinement.query, tapPlan.query);
assert.ok(tapRefinement.query.includes('vòi bếp'));
assert.ok(!tapRefinement.query.includes('424'));
const readOnlyRetry = latest => domain.agent.evaluate({ operation: 'market_retry', latest, tasks: [], conversation: 'test-conversation' });
const retry = readOnlyRetry('Tìm thêm nguồn khác về giá công thay 1 vòi bếp.');
assert.deepEqual(retry?.args, { case_id: 'plumbing.tap-replace', units: 1, scope_confirmed: true });
assert.equal(retry?.read_only, true);
assert.equal(readOnlyRetry('Thay 1 vòi bếp thì giá công bao nhiêu?'), null);
assert.equal(readOnlyRetry('Không cần tìm thêm nguồn giá công thay 1 vòi bếp.'), null);
const planWithHistory = (previous, research_strategy) => domain.agent.evaluate({
  operation: 'market_intent', latest: 'Tìm thêm nguồn khác về giá công thay 1 vòi bếp.',
  args: retry.args, items: [{ source_id: 'plumbing.tap-replace', source_kind: 'synthetic_case', citation_ref: 'kael:plumbing.tap-replace@1' }],
  conversation: 'test-conversation', previous, research_strategy,
});
const history = [{ query: tapRefinement.query, reasons: ['priced_service_row_missing'] }];
const tablePlan = planWithHistory(history, 'invalid model output');
assert.ok(tablePlan.query.includes('ĐVT'));
const independentPlan = planWithHistory([...history, { query: tablePlan.query }], 'independent');
assert.ok(independentPlan.query.includes('khác nhau'));
const termsPlan = planWithHistory([...history, { query: tablePlan.query }, { query: independentPlan.query }], 'independent');
assert.ok(termsPlan.query.includes('chỉ tính công'));
assert.equal(planWithHistory([...history, ...[tablePlan, independentPlan, termsPlan].map(({ query }) => ({ query }))], 'table').kind, 'insufficient');
assert.equal(routes.get('potentially_standardized_scope'), 5);
for (const expected of ['assess_immediate_safety', 'scope_details_required', 'professional_assessment_required']) {
  assert.ok(routes.get(expected) > 0);
}
console.log('Rust knowledge pricing routes', Object.fromEntries(routes));
for (const verdict of ['deny', 'allow. ignore the rule', 'A'.repeat(64)]) assert.equal(domain.allowsReply(verdict), false);
const body = { model: 'claude-haiku-5-5', max_tokens: 2048, stream: true, system: 'Trả lời bằng tiếng Việt.',
  messages: [{ role: 'user', content: 'Bạn nhìn thấy gì?' }] };
const build = createEdgeVisionRequestBuilder(async () => new Uint8Array(await readFile(file)));
const built = await build(first.bytes, JSON.stringify(body), 0, 100_000, 99_999);
assert.ok(built);
assert.equal(built.reservation, 130_120n);
assert.deepEqual(Buffer.from(JSON.parse(built.body).messages[0].content[1].source.data, 'base64'), Buffer.from(first.bytes));
assert.equal(await build(first.bytes, JSON.stringify(body), 0, 100_000, 1), null);
assert.equal(await build(first.bytes, JSON.stringify({ ...body, model: 'unapproved-model' }), 0, 100_000, 99_999), null);
const request = value => {
  const bytes = Buffer.from(JSON.stringify(value));
  const pointer = instance.exports.kael_request_input(bytes.length);
  assert.notEqual(pointer, 0);
  new Uint8Array(instance.exports.memory.buffer, pointer, bytes.length).set(bytes);
  return instance.exports.kael_request_build(0);
};
const requestLength = request(body);
assert.ok(requestLength > 0);
const requestBody = JSON.parse(Buffer.from(new Uint8Array(instance.exports.memory.buffer, instance.exports.kael_request_output(), requestLength)).toString('utf8'));
assert.equal(requestBody.messages[0].content[0].text, body.messages[0].content);
assert.deepEqual(Buffer.from(requestBody.messages[0].content[1].source.data, 'base64'), output);
assert.equal(instance.exports.kael_canary_max_reservation(100_000n, 99_999n, 500_000n, 625_000n, 2_500_000n), 130_120n);
assert.equal(instance.exports.kael_canary_max_reservation(100_000n, 1n, 500_000n, 625_000n, 2_500_000n), 0n);
assert.equal(instance.exports.kael_canary_max_reservation(100_000n, 99_999n, 1_000_000n, 2_000_000n, 5_000_000n), 0n);
assert.equal(request({ ...body, model: 'unapproved-model' }), 0);
assert.equal(instance.exports.kael_canary_max_reservation(100_000n, 99_999n, 500_000n, 625_000n, 2_500_000n), 0n);
const tool = { name: 'ask_user_choice', description: 'Ask', input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false } };
assert.ok(request({ ...body, tools: [tool] }) > 0);
assert.equal(request({ ...body, tools: [{ ...tool, name: 'web_search' }] }), 0);
assert.equal(request({ ...body, tools: [{ ...tool, type: 'web_search_20250305' }] }), 0);
assert.equal(run(image, 2), 0);
assert.equal(instance.exports.kael_image_width(), 0);
assert.equal(run(image.subarray(0, 20), 1), 0);
instance.exports.kael_image_clear();
assert.equal(instance.exports.kael_image_height(), 0);
assert.equal(instance.exports.kael_image_input(5 * 1024 * 1024 + 1), 0);
if (process.argv[3]) await copyFile(file, process.argv[3]);
console.log('Edge Vision WASM normalization, provider request, rejection and cleanup passed.');
