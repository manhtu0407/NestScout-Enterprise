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

const OWNED = '11111111-1111-4111-8111-111111111111';
const PEER = '22222222-2222-4222-8222-222222222222';
const EARLIER = '33333333-3333-4333-8333-333333333333';

function harness(overrides = {}) {
  const workers = [];
  const removed = [];
  const verdicts = [];
  const registry = { instances: [] };
  const logs = [];
  const options = {
    spawnWorker: () => {
      const worker = fakeWorker();
      workers.push(worker);
      return worker;
    },
    removeWorker: async instance => { removed.push(instance); },
    listInstances: () => [...registry.instances],
    probe: async () => verdicts.shift() ?? { state: 'ready' },
    pause: () => new Promise(resolve => setImmediate(resolve)),
    log: message => logs.push(message),
    probeIntervalMs: 0, backoffMs: 0, readyTimeoutMs: 1000,
    ...overrides,
  };
  return { workers, removed, verdicts, registry, logs, options };
}

function servingLauncher(workers, registry, instance) {
  return () => {
    const worker = fakeWorker();
    workers.push(worker);
    if (instance) registry.instances.push(instance);
    queueMicrotask(() => worker.stdout.emit('data', Buffer.from('Serving Functions at http://127.0.0.1:23995/functions/v1\n')));
    return worker;
  };
}

function refusedLauncher(workers, instance) {
  return () => {
    const worker = fakeWorker();
    workers.push(worker);
    queueMicrotask(() => {
      worker.stdout.emit('data', Buffer.from(`Standalone Functions instance ${instance} is already active.\n`));
      worker.emit('close', 1, null);
    });
    return worker;
  };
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
  const { workers, removed, verdicts, registry, options } = harness();
  verdicts.push({ state: 'unregistered' }, { state: 'unregistered' });
  const edge = await startKaelEdge({ ...options, spawnWorker: servingLauncher(workers, registry, OWNED) });
  assert.equal(edge.state().phase, 'ready');
  assert.equal(workers.length, 1);
  edge.assertHealthy();
  await edge.stop();
  assert.equal(edge.state().phase, 'stopped');
  assert.equal(workers[0].killed, true);
  assert.deepEqual(removed, [OWNED], 'only the registration proven to belong to this launcher is removed on shutdown');
});

test('a worker that exits while starting fails the start and removes only the registration it created', async () => {
  const { workers, removed, registry, options } = harness({ probe: async () => ({ state: 'unregistered' }), readyTimeoutMs: 150 });
  registry.instances.push(EARLIER);
  const started = startKaelEdge({ ...options, spawnWorker: servingLauncher(workers, registry, OWNED) });
  await settle(() => workers.length === 1);
  await new Promise(resolve => setTimeout(resolve, 20));
  workers[0].emit('close', 1, null);
  await assert.rejects(started, error => error instanceof KaelEdgeError && /ended while starting/.test(error.message));
  assert.deepEqual(removed, [OWNED], 'the earlier registration is never named for removal');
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

function stackWorld({ registration = null, instances = [], serving = false } = {}) {
  const world = { registration, instances: [...instances], serving, removed: [], launches: 0, logs: [] };
  const runtime = {
    kaelWorkerInstances: () => [...world.instances],
    removeKaelWorker: instance => {
      world.removed.push(instance);
      world.instances = world.instances.filter(entry => entry !== instance);
    },
    spawnKael: () => {
      world.launches += 1;
      const worker = fakeWorker();
      if (world.registration) {
        queueMicrotask(() => {
          worker.stdout.emit('data', Buffer.from(`Standalone Functions instance ${world.registration} is already active.\n`));
          worker.emit('close', 1, null);
        });
        return worker;
      }
      world.registration = OWNED;
      world.instances.push(OWNED);
      world.serving = true;
      queueMicrotask(() => worker.stdout.emit('data', Buffer.from('Serving Functions at http://127.0.0.1:23995/functions/v1\n')));
      return worker;
    },
  };
  const edgeOptions = { origin: 'http://x', publicKey: 'k', probe: async () => ({ state: world.serving ? 'ready' : 'unregistered' }), log: message => world.logs.push(message),
    readyTimeoutMs: 40, pause: () => new Promise(resolve => setTimeout(resolve, 2)) };
  return { world, runtime, edgeOptions };
}

test('a worker registered before the start survives a failed startup', async () => {
  const { world, runtime, edgeOptions } = stackWorld({ registration: EARLIER, instances: [EARLIER] });
  await assert.rejects(ensureKaelEdge({ runtime, ...edgeOptions }), error => error instanceof KaelEdgeError && /ended while starting/.test(error.message));
  assert.deepEqual(world.removed, []);
  assert.deepEqual(world.instances, [EARLIER]);
  assert.ok(world.logs.some(message => /left every worker container in place/.test(message)));
});

test('a worker created by another process after the initial snapshot is never removed by a failed start', async () => {
  const { world, runtime, edgeOptions } = stackWorld();
  runtime.spawnKael = () => {
    world.launches += 1;
    world.instances.push(PEER);
    const worker = fakeWorker();
    queueMicrotask(() => worker.emit('close', 1, null));
    return worker;
  };
  await assert.rejects(ensureKaelEdge({ runtime, ...edgeOptions }), KaelEdgeError);
  assert.deepEqual(world.removed, []);
  assert.deepEqual(world.instances, [PEER]);
});

test('the supervisor removes only the registration its own launcher created when its startup fails', async () => {
  const { world, runtime, edgeOptions } = stackWorld({ instances: [EARLIER] });
  await assert.rejects(ensureKaelEdge({ runtime, ...edgeOptions, probe: async () => ({ state: 'unregistered' }) }), /not ready within 40 ms/);
  assert.deepEqual(world.removed, [OWNED]);
  assert.deepEqual(world.instances, [EARLIER], 'the leftover container of an earlier registration is untouched');
});

test('two callers starting at once produce one owner and the other adopts the worker without cleaning it up', async () => {
  const { world, runtime, edgeOptions } = stackWorld();
  const [first, second] = await Promise.all([ensureKaelEdge({ runtime, ...edgeOptions }), ensureKaelEdge({ runtime, ...edgeOptions })]);
  assert.equal(world.launches, 2);
  assert.deepEqual([first.adopted, second.adopted].sort(), [false, true]);
  const [owner, peer] = first.adopted ? [second, first] : [first, second];
  await peer.stop();
  assert.deepEqual(world.removed, [], 'the caller that did not start the worker removes nothing');
  await owner.stop();
  assert.deepEqual(world.removed, [OWNED]);
});

test('a refused launcher with a stale inventory still removes nothing', async () => {
  const { world, runtime, edgeOptions } = stackWorld({ registration: PEER, instances: [PEER], serving: true });
  runtime.kaelWorkerInstances = () => [];
  const edge = await ensureKaelEdge({ runtime, ...edgeOptions, probe: async () => ({ state: world.launches > 0 ? 'ready' : 'unregistered' }) });
  assert.equal(edge.adopted, true);
  await edge.stop();
  assert.deepEqual(world.removed, []);
  assert.deepEqual(world.instances, [PEER]);
});

test('ambiguous ownership leaves every container in place and reports the startup failure', async () => {
  const { world, runtime, edgeOptions } = stackWorld();
  const spawn = runtime.spawnKael;
  runtime.spawnKael = () => {
    const worker = spawn();
    world.instances.push(PEER);
    return worker;
  };
  await assert.rejects(ensureKaelEdge({ runtime, ...edgeOptions, probe: async () => ({ state: 'unregistered' }) }), /not ready within 40 ms/);
  assert.deepEqual(world.removed, []);
  assert.deepEqual([...world.instances].sort(), [OWNED, PEER].sort());
  assert.ok(world.logs.some(message => /cannot prove which worker registration belongs to its launcher/.test(message)));
});

test('an unavailable inventory before the start means no ownership and no cleanup', async () => {
  const { world, runtime, edgeOptions } = stackWorld();
  let calls = 0;
  runtime.kaelWorkerInstances = () => {
    calls += 1;
    if (calls === 1) throw new Error('docker unavailable');
    return [...world.instances];
  };
  await assert.rejects(ensureKaelEdge({ runtime, ...edgeOptions, probe: async () => ({ state: 'unregistered' }) }), /not ready within 40 ms/);
  assert.deepEqual(world.removed, []);
  assert.ok(world.logs.some(message => /could not list the existing workers/.test(message)));
  assert.ok(world.logs.some(message => /inventory before the start was unavailable/.test(message)));
});

test('a cleanup failure is logged and never hides the startup failure', async () => {
  const { world, runtime, edgeOptions } = stackWorld();
  runtime.removeKaelWorker = () => { throw new Error('docker rm refused'); };
  await assert.rejects(ensureKaelEdge({ runtime, ...edgeOptions, probe: async () => ({ state: 'unregistered' }) }), /not ready within 40 ms/);
  assert.ok(world.logs.some(message => /could not finish cleaning up its worker: docker rm refused/.test(message)));
});
