import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { boundedTail, ensureKaelEdge, KaelEdgeError, probeKaelEdge, startKaelEdge } from './kael-edge.mjs';

function fakeWorker() {
  const worker = new EventEmitter();
  worker.stdout = new EventEmitter();
  worker.stderr = new EventEmitter();
  worker.killed = false;
  worker.kill = () => {
    worker.killed = true;
    queueMicrotask(() => worker.emit('close', null, 'SIGTERM'));
  };
  return worker;
}

function harness(overrides = {}) {
  const workers = [];
  const removed = [];
  const verdicts = [];
  const options = {
    spawnWorker: () => {
      const worker = fakeWorker();
      workers.push(worker);
      return worker;
    },
    removeWorker: async () => { removed.push(workers.length); },
    probe: async () => verdicts.shift() ?? { state: 'ready' },
    pause: () => new Promise(resolve => setImmediate(resolve)),
    probeIntervalMs: 0, backoffMs: 0, readyTimeoutMs: 1000,
    ...overrides,
  };
  return { workers, removed, verdicts, options };
}

async function settle(predicate) {
  for (let attempt = 0; attempt < 3000 && !predicate(); attempt++) await new Promise(resolve => setTimeout(resolve, 2));
  assert.ok(predicate(), 'condition was not reached');
}

test('the probe distinguishes a serving worker, a missing registration and an unreachable gateway', async () => {
  const answer = status => async () => new Response(null, { status });
  assert.equal((await probeKaelEdge('http://x', 'k', answer(401))).state, 'ready');
  assert.equal((await probeKaelEdge('http://x', 'k', answer(404))).state, 'unregistered');
  assert.equal((await probeKaelEdge('http://x', 'k', answer(503))).state, 'unreachable');
  assert.equal((await probeKaelEdge('http://x', 'k', async () => { throw new TypeError('refused'); })).state, 'unreachable');
});

test('the supervisor reports ready only after the probe sees a serving worker and stops cleanly', async () => {
  const { workers, removed, verdicts, options } = harness();
  verdicts.push({ state: 'unregistered' }, { state: 'unregistered' });
  const edge = await startKaelEdge(options);
  assert.equal(edge.state().phase, 'ready');
  assert.equal(workers.length, 1);
  edge.assertHealthy();
  await edge.stop();
  assert.equal(edge.state().phase, 'stopped');
  assert.equal(workers[0].killed, true);
  assert.ok(removed.length >= 1, 'the worker container is removed on shutdown');
});

test('a worker that exits while starting fails the start and removes its container', async () => {
  const { workers, removed, options } = harness({ probe: async () => ({ state: 'unregistered' }) });
  const started = startKaelEdge(options);
  await settle(() => workers.length === 1);
  workers[0].emit('close', 1, null);
  await assert.rejects(started, error => error instanceof KaelEdgeError && /ended while starting/.test(error.message));
  assert.ok(removed.length >= 1);
});

test('a worker that never becomes ready fails after the bounded wait', async () => {
  const { options } = harness({ probe: async () => ({ state: 'unregistered' }), readyTimeoutMs: 30, pause: () => new Promise(resolve => setTimeout(resolve, 5)) });
  await assert.rejects(startKaelEdge(options), /not ready within 30 ms/);
});

test('a launcher that ends while the stack still serves is not a failure and never restarts the worker', async () => {
  const { workers, options } = harness();
  const logs = [];
  const edge = await startKaelEdge({ ...options, log: message => logs.push(message) });
  workers[0].emit('close', 1, null);
  await settle(() => logs.some(message => /launcher ended/.test(message)));
  assert.equal(workers.length, 1);
  assert.equal(edge.state().restarts, 0);
  assert.equal(edge.state().phase, 'ready');
  edge.assertHealthy();
  await edge.stop();
});

test('probe failures shorter than the recovery wait are tolerated without restarting', async () => {
  const { workers, verdicts, options } = harness({ unhealthyLimit: 3 });
  const edge = await startKaelEdge(options);
  verdicts.push({ state: 'unreachable' }, { state: 'unreachable' }, { state: 'ready' });
  await settle(() => verdicts.length === 0);
  assert.equal(workers.length, 1, 'two failures followed by a success do not recover or restart');
  verdicts.push({ state: 'unreachable' }, { state: 'unreachable' }, { state: 'unreachable' }, { state: 'unreachable' }, { state: 'ready' });
  await settle(() => verdicts.length === 0);
  await settle(() => edge.state().phase === 'ready');
  assert.equal(workers.length, 1, 'an owner wake inside the wait never restarts the worker');
  assert.equal(edge.state().restarts, 0);
  await edge.stop();
});

test('a worker that stays unavailable past the wait is restarted and the replacement awaited until ready', async () => {
  let healthy = true;
  const workers = [];
  const { options } = harness({
    probe: async () => ({ state: healthy ? 'ready' : 'unreachable' }), readyTimeoutMs: 30, unhealthyLimit: 2,
    pause: () => new Promise(resolve => setTimeout(resolve, 2)),
    spawnWorker: () => { const worker = fakeWorker(); workers.push(worker); healthy = true; return worker; },
  });
  const edge = await startKaelEdge(options);
  healthy = false;
  await settle(() => workers.length === 2 && edge.state().phase === 'ready');
  assert.equal(edge.state().restarts, 1);
  assert.equal(workers[0].killed, true);
  edge.assertHealthy();
  await edge.stop();
});

test('restarts are bounded and the terminal failure propagates to callers', async () => {
  let healthy = true;
  const workers = [];
  const { options } = harness({
    maxRestarts: 2, probe: async () => ({ state: healthy ? 'ready' : 'unreachable' }), readyTimeoutMs: 30, unhealthyLimit: 2,
    pause: () => new Promise(resolve => setTimeout(resolve, 2)),
    spawnWorker: () => { const worker = fakeWorker(); workers.push(worker); healthy = true; return worker; },
  });
  const edge = await startKaelEdge(options);
  for (let round = 1; round <= 3; round++) {
    await settle(() => workers.length === round && edge.state().phase === 'ready');
    healthy = false;
  }
  await settle(() => edge.state().phase === 'failed');
  assert.equal(workers.length, 3);
  assert.equal(edge.state().restarts, 2);
  assert.throws(() => edge.assertHealthy(), /became unavailable/);
  await edge.stop();
  assert.equal(edge.state().phase, 'failed', 'stopping does not hide a failure');
});

test('a worker already serving the stack is adopted and never stopped by the caller', async () => {
  let spawned = 0;
  const runtime = { spawnKael: () => { spawned += 1; return fakeWorker(); }, removeKaelWorker: () => { throw new Error('must not remove'); } };
  const edge = await ensureKaelEdge({ runtime, origin: 'http://x', publicKey: 'k', probe: async () => ({ state: 'ready' }) });
  assert.equal(edge.adopted, true);
  await edge.stop();
  assert.equal(spawned, 0);
});

test('the output tail stays bounded', () => {
  const tail = boundedTail(16);
  for (let index = 0; index < 1000; index++) tail.push(`line ${index}\n`);
  assert.equal(tail.text().length, 16);
  assert.match(tail.text(), /line 999\n$/);
});

test('a child writing far beyond the former 16 MiB buffer keeps running and is drained without growth', async () => {
  const script = "const chunk = Buffer.alloc(1024 * 1024, 97); let sent = 0; const timer = setInterval(() => { process.stdout.write(chunk); process.stderr.write(chunk); if (++sent === 40) { clearInterval(timer); setTimeout(() => process.exit(0), 50); } }, 1);";
  const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
  const tail = boundedTail();
  let bytes = 0;
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { bytes += chunk.length; tail.push(chunk); });
  const [code, signal] = await new Promise(resolve => child.on('close', (...result) => resolve(result)));
  assert.deepEqual([code, signal], [0, null]);
  assert.ok(bytes >= 80 * 1024 * 1024);
  assert.ok(tail.text().length <= 4096);
});

test('a failed start removes only the workers that did not exist before the supervisor spawned its own', async () => {
  const removals = [];
  const runtime = {
    listKaelWorkers: () => ['stale000000a'],
    spawnKael: () => {
      const worker = fakeWorker();
      queueMicrotask(() => worker.emit('close', 1, null));
      return worker;
    },
    removeKaelWorker: keep => { removals.push(keep); },
  };
  await assert.rejects(
    ensureKaelEdge({ runtime, origin: 'http://x', publicKey: 'k', probe: async () => ({ state: 'unregistered' }), readyTimeoutMs: 20, pause: () => new Promise(resolve => setTimeout(resolve, 5)) }),
    KaelEdgeError,
  );
  assert.ok(removals.length > 0);
  for (const keep of removals) assert.deepEqual(keep, ['stale000000a']);
});
