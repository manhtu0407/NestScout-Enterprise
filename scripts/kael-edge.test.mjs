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
  for (let attempt = 0; attempt < 2000 && !predicate(); attempt++) await new Promise(resolve => setImmediate(resolve));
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

test('an unexpected exit restarts the worker and the replacement is awaited until ready', async () => {
  const { workers, options } = harness();
  const edge = await startKaelEdge(options);
  workers[0].emit('close', 137, null);
  await settle(() => workers.length === 2 && edge.state().phase === 'ready');
  assert.equal(edge.state().restarts, 1);
  edge.assertHealthy();
  await edge.stop();
});

test('consecutive failed probes of a live worker restart it only after the unhealthy limit', async () => {
  const { workers, verdicts, options } = harness({ unhealthyLimit: 3 });
  const edge = await startKaelEdge(options);
  verdicts.push({ state: 'unreachable' }, { state: 'unreachable' }, { state: 'ready' });
  await settle(() => verdicts.length === 0);
  assert.equal(workers.length, 1, 'two failures followed by a success do not restart');
  verdicts.push({ state: 'unreachable' }, { state: 'unreachable' }, { state: 'unreachable' });
  await settle(() => workers.length === 2);
  assert.equal(workers[0].killed, true);
  await edge.stop();
});

test('restarts are bounded and the terminal failure propagates to callers', async () => {
  const { workers, options } = harness({ maxRestarts: 2 });
  const edge = await startKaelEdge(options);
  for (let round = 1; round <= 3; round++) {
    await settle(() => workers.length === round && (edge.state().phase === 'ready' || round === 3));
    workers[round - 1].emit('close', 1, null);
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
