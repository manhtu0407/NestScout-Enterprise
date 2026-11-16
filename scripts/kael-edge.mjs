const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

export class KaelEdgeError extends Error {}

export async function probeKaelEdge(origin, publicKey, fetcher = fetch, timeoutMs = 5000) {
  let response;
  try {
    response = await fetcher(`${origin}/functions/v1/kael`, {
      method: 'POST', headers: { apikey: publicKey, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return { state: 'unreachable', detail: error?.name ?? 'error' };
  }
  await response.body?.cancel();
  if (response.status === 404) return { state: 'unregistered', detail: 'HTTP 404' };
  if (response.status >= 500) return { state: 'unreachable', detail: `HTTP ${response.status}` };
  return { state: 'ready', detail: `HTTP ${response.status}` };
}

export function boundedTail(limit = 4096) {
  let text = '';
  return {
    push(chunk) { text = (text + chunk.toString()).slice(-limit); },
    text() { return text; },
  };
}

export async function startKaelEdge({
  spawnWorker, removeWorker, probe, maxRestarts = 3, readyTimeoutMs = 120000, probeIntervalMs = 5000,
  unhealthyLimit = 3, backoffMs = 2000, log = () => {}, pause = wait,
}) {
  const state = { phase: 'starting', restarts: 0, failure: null };
  const tail = boundedTail();
  let child = null;
  let stopping = false;
  let monitor = null;

  const launch = () => {
    child = spawnWorker();
    const own = child;
    own.exited = false;
    for (const stream of [own.stdout, own.stderr]) stream?.on('data', chunk => tail.push(chunk));
    own.once('error', error => { own.exited = true; own.failure = error; });
    own.once('close', (code, signal) => { own.exited = true; own.exit = { code, signal }; });
    return own;
  };

  const untilReady = async own => {
    const deadline = Date.now() + readyTimeoutMs;
    while (Date.now() < deadline) {
      if ((await probe()).state === 'ready') return;
      await pause(500);
    }
    if (own.exited) throw new KaelEdgeError(`The Edge worker ended while starting (${JSON.stringify(own.exit ?? { error: own.failure?.message })}). ${tail.text().slice(-400)}`);
    throw new KaelEdgeError(`The Edge worker was not ready within ${readyTimeoutMs} ms.`);
  };

  const discard = async own => {
    if (!own.exited) {
      own.kill();
      for (let attempt = 0; attempt < 100 && !own.exited; attempt++) await pause(100);
    }
    await removeWorker();
  };

  const fail = error => {
    state.phase = 'failed';
    state.failure = error;
    log(`Kael Edge failed: ${error.message}`);
  };

  const untilServing = async () => {
    const deadline = Date.now() + readyTimeoutMs;
    while (!stopping && Date.now() < deadline) {
      if ((await probe()).state === 'ready') return true;
      await pause(500);
    }
    return false;
  };

  const supervise = async () => {
    let unhealthy = 0;
    let launcherReported = false;
    while (!stopping && state.phase !== 'failed') {
      await pause(probeIntervalMs);
      if (stopping) return;
      const own = child;
      if (own.exited && !launcherReported) {
        launcherReported = true;
        log(`Kael Edge launcher ended (${JSON.stringify(own.exit ?? { error: own.failure?.message })}); the stack owner keeps serving the registered worker on demand.`);
      }
      const verdict = await probe();
      unhealthy = verdict.state === 'ready' ? 0 : unhealthy + 1;
      if (unhealthy < unhealthyLimit) continue;
      if (stopping) return;
      state.phase = 'recovering';
      log(`Kael Edge unavailable (${verdict.state}); waiting up to ${readyTimeoutMs} ms for the owner to wake the worker`);
      if (await untilServing()) {
        state.phase = 'ready';
        unhealthy = 0;
        continue;
      }
      if (stopping) return;
      if (state.restarts >= maxRestarts) {
        await discard(own);
        return fail(new KaelEdgeError(`The Edge worker became unavailable (${verdict.state}) after ${state.restarts} restarts. ${tail.text().slice(-400)}`));
      }
      state.restarts += 1;
      state.phase = 'restarting';
      log(`Kael Edge restart ${state.restarts}/${maxRestarts} after ${verdict.state}`);
      try {
        await discard(own);
        await pause(backoffMs * state.restarts);
        await untilReady(launch());
        state.phase = 'ready';
        unhealthy = 0;
      } catch (error) {
        return fail(error);
      }
    }
  };

  try {
    await untilReady(launch());
  } catch (error) {
    stopping = true;
    if (child) await discard(child);
    throw error;
  }
  state.phase = 'ready';
  monitor = supervise().catch(fail);

  return {
    state: () => ({ ...state, failure: state.failure?.message ?? null }),
    assertHealthy() {
      if (state.phase === 'failed') throw state.failure;
      if (!['ready', 'recovering', 'restarting'].includes(state.phase)) throw new KaelEdgeError(`The Edge worker is ${state.phase}.`);
    },
    async stop() {
      stopping = true;
      await monitor;
      if (child) await discard(child);
      state.phase = state.phase === 'failed' ? 'failed' : 'stopped';
    },
  };
}

export async function ensureKaelEdge({ runtime, origin, publicKey, probe = () => probeKaelEdge(origin, publicKey), log = () => {}, ...options }) {
  const existing = await probe();
  if (existing.state === 'ready') {
    log('Using the Kael Edge worker already serving this stack.');
    return { adopted: true, state: () => ({ phase: 'adopted', restarts: 0, failure: null }), assertHealthy() {}, async stop() {} };
  }
  const preexisting = runtime.listKaelWorkers();
  const edge = await startKaelEdge({
    spawnWorker: () => runtime.spawnKael(),
    removeWorker: async () => { runtime.removeKaelWorker(preexisting); },
    probe, log, ...options,
  });
  return { adopted: false, ...edge };
}
