export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type KaelEvent = Record<string, unknown>;

export type KaelHooks = {
  fetcher?: typeof fetch;
  log?: (event: KaelEvent) => void;
  now?: () => Date;
  keep?: (task: Promise<unknown>) => void;
  answers?: Record<string, (detail: Json) => unknown>;
};

export type KaelCall = { signal?: AbortSignal; onText?: (delta: string) => void; fetcher?: typeof fetch };

type Exports = {
  memory: WebAssembly.Memory;
  kael_serve_buffer(size: number): number;
  kael_serve_output(): number;
  kael_serve_open(mono: number, wall: number): number;
  kael_serve_settle(id: number, kind: number, status: number, head: number, mono: number, wall: number, busy: number): number;
  kael_serve_wake(mono: number, wall: number, busy: number): number;
  kael_serve_cancel(mono: number, wall: number, busy: number): number;
};

type Command =
  | { op: 'fetch'; id: number; url: string; method: string; headers: Record<string, string>; body: [number, number] | null; text: boolean; strict: boolean }
  | { op: 'read'; id: number; from: number }
  | { op: 'collect'; id: number; from: number; limit: number | null }
  | { op: 'drop'; id: number }
  | { op: 'inbound'; id: number; limit: number }
  | { op: 'ask'; id: number; name: string; detail: Json }
  | { op: 'share'; id: number; key: string; ttl: number }
  | { op: 'publish'; key: string; value: Json }
  | { op: 'hold'; id: number; name: string; limit: number }
  | { op: 'log'; event: KaelEvent }
  | { op: 'reply'; status: number; headers: Record<string, string>; text?: string; from?: number }
  | { op: 'stream'; status: number; headers: Record<string, string> }
  | { op: 'chunk'; text: string }
  | { op: 'close' };

type Drive = { commands: Command[]; wake: number | null; finished: boolean };
type Shared = { at: number; value: Promise<Json>; publish: (value: Json) => void; abandon: () => void; settled: boolean };
type Source = { response?: Response; reader?: ReadableStreamDefaultReader<Uint8Array>; controller: AbortController; handed: boolean };
type Session = { response: Promise<Response>; finished: Promise<void> };
type Work = { open: Json; request?: Request; onText?: (delta: string) => void; onReply?: (status: number, text: string) => void; signal?: AbortSignal; fetcher?: typeof fetch };

const idleInstances = 4;
const reusableBytes = 48 * 1024 * 1024;
const encoder = new TextEncoder();
const empty = new Uint8Array(0);

function failureName(error: unknown): string {
  return error instanceof Error && error.name ? error.name : 'unknown';
}

async function gather(reader: ReadableStreamDefaultReader<Uint8Array>, limit: number | null): Promise<Uint8Array | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (limit !== null && size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.byteLength;
  }
  return whole;
}

export function createKaelHost(wasm: WebAssembly.Module | (() => Promise<Uint8Array<ArrayBuffer>>), hooks: KaelHooks = {}) {
  const log = hooks.log ?? ((event: KaelEvent) => console.log(JSON.stringify(event)));
  const wall = () => hooks.now?.().getTime() ?? Date.now();
  const idle: Exports[] = [];
  const shared = new Map<string, Shared>();
  const held = new Map<string, number>();
  let loading: Promise<{ module: WebAssembly.Module; digest: string }> | undefined;

  async function load() {
    if (wasm instanceof WebAssembly.Module) return { module: wasm, digest: '' };
    loading ??= wasm().then(async bytes => {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      return { module: await WebAssembly.compile(bytes), digest: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') };
    });
    loading.catch(() => { loading = undefined; });
    return loading;
  }

  function run(core: Exports, digest: string, work: Work): Session {
    const sources = new Map<number, Source>();
    const holds: string[] = [];
    const owned = new Set<Shared>();
    const waiting: (() => number)[] = [];
    const reply = Promise.withResolvers<Response>();
    const finish = Promise.withResolvers<void>();
    const fetcher = work.fetcher ?? hooks.fetcher ?? fetch;
    let body: ReadableStreamDefaultController<Uint8Array> | null = null;
    let busy = 0;
    let stepping = false;
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const clock = () => [performance.now(), wall(), busy] as const;
    const cancel = () => enter(() => core.kael_serve_cancel(...clock()));
    const place = (head: Uint8Array, content: Uint8Array) => {
      const at = core.kael_serve_buffer(head.byteLength + content.byteLength);
      const inbox = new Uint8Array(core.memory.buffer, at, head.byteLength + content.byteLength);
      inbox.set(head);
      inbox.set(content, head.byteLength);
    };
    const settle = (id: number, kind: number, status = 0, head: unknown = null, content: Uint8Array = empty) => enter(() => {
      const words = encoder.encode(JSON.stringify(head ?? null));
      place(words, content);
      return core.kael_serve_settle(id, kind, status, words.byteLength, ...clock());
    });
    const fail = (id: number, error: unknown) => settle(id, 1, 0, { name: failureName(error) });

    function conclude() {
      over = true;
      clearTimeout(timer);
      work.signal?.removeEventListener('abort', cancel);
      for (const source of sources.values()) if (!source.handed) source.controller.abort();
      for (const name of holds) held.set(name, (held.get(name) ?? 1) - 1);
      for (const entry of owned) if (!entry.settled) entry.abandon();
      finish.resolve();
    }

    function broken(error: unknown) {
      log({ event: 'kael_runtime_trap', reason: failureName(error) });
      if (body) {
        try { body.close(); } catch { body = null; }
      }
      reply.resolve(Response.json({ error: { code: 'internal', message: 'Kael tạm thời gặp lỗi. Vui lòng thử lại.' } }, { status: 500, headers: { 'access-control-allow-origin': '*' } }));
      conclude();
    }

    function enter(step: () => number) {
      if (over) return;
      waiting.push(step);
      if (stepping) return;
      stepping = true;
      try {
        for (let next = waiting.shift(); next && !over; next = waiting.shift()) {
          clearTimeout(timer);
          const started = performance.now();
          const size = next();
          busy += performance.now() - started;
          if (size === 0) throw new TypeError('The Kael runtime refused its input');
          const drive = JSON.parse(new TextDecoder().decode(new Uint8Array(core.memory.buffer, core.kael_serve_output(), size))) as Drive;
          for (const command of drive.commands) perform(command);
          if (drive.finished) {
            conclude();
            if (idle.length < idleInstances && core.memory.buffer.byteLength <= reusableBytes) idle.push(core);
          } else if (drive.wake !== null) {
            timer = setTimeout(() => enter(() => core.kael_serve_wake(...clock())), Math.min(Math.ceil(drive.wake), 2_147_483_647));
          }
        }
      } catch (error) {
        broken(error);
      } finally {
        stepping = false;
      }
    }

    function send(command: Extract<Command, { op: 'fetch' }>) {
      const controller = new AbortController();
      sources.set(command.id, { controller, handed: false });
      const bytes = command.body ? new Uint8Array(core.memory.buffer, ...command.body).slice() : undefined;
      const init: RequestInit = { method: command.method, headers: command.headers, signal: controller.signal };
      if (command.strict) init.redirect = 'error';
      if (bytes) init.body = command.text ? new TextDecoder().decode(bytes) : bytes;
      Promise.resolve().then(() => fetcher(command.url, init)).then(response => {
        const source = sources.get(command.id);
        if (!source || over) return void response.body?.cancel().catch(() => {});
        source.response = response;
        settle(command.id, 0, response.status, { headers: Object.fromEntries(response.headers), body: response.body !== null });
      }, error => fail(command.id, error));
    }

    function reader(from: number) {
      const source = sources.get(from);
      const stream = source?.response?.body;
      if (!source || !stream) return null;
      return source.reader ??= stream.getReader();
    }

    function drop(id: number) {
      const source = sources.get(id);
      sources.delete(id);
      if (source?.reader) source.reader.cancel().catch(() => {});
      else if (source?.response?.body && !source.response.body.locked) source.response.body.cancel().catch(() => {});
      source?.controller.abort();
    }

    function receive(id: number, limit: number) {
      const stream = work.request?.body;
      if (!stream) return settle(id, 0);
      const incoming = stream.getReader();
      const stop = () => { incoming.cancel().catch(() => {}); };
      work.signal?.addEventListener('abort', stop, { once: true });
      gather(incoming, limit).then(content => content ? settle(id, 0, 0, null, content) : settle(id, 2), error => fail(id, error))
        .finally(() => work.signal?.removeEventListener('abort', stop));
    }

    function answer(id: number, name: string, detail: Json) {
      const known: Record<string, (detail: Json) => unknown> = { background: () => hooks.keep !== undefined, wasm_sha256: () => digest, ...hooks.answers };
      const respond = known[name];
      if (!respond) return fail(id, new TypeError('unknown question'));
      Promise.resolve().then(() => respond(detail)).then(value => settle(id, 0, 0, value), error => fail(id, error));
    }

    function join(id: number, key: string, ttl: number) {
      const current = shared.get(key);
      if (current && performance.now() - current.at < ttl) {
        current.value.then(value => settle(id, 0, 0, value), error => fail(id, error));
        return;
      }
      const { promise, resolve, reject } = Promise.withResolvers<Json>();
      promise.catch(() => {});
      const entry: Shared = { at: performance.now(), value: promise, settled: false,
        publish: value => { entry.settled = true; resolve(value); },
        abandon: () => { if (shared.get(key) === entry) shared.delete(key); reject(new Error('abandoned')); } };
      shared.set(key, entry);
      owned.add(entry);
      settle(id, 2);
    }

    function perform(command: Command) {
      switch (command.op) {
        case 'fetch': return send(command);
        case 'read': {
          const stream = reader(command.from);
          if (!stream) return settle(command.id, 2);
          stream.read().then(({ done, value }) => done ? settle(command.id, 2) : settle(command.id, 0, 0, null, value), error => fail(command.id, error));
          return;
        }
        case 'collect': {
          const stream = reader(command.from);
          if (!stream) return settle(command.id, 0);
          gather(stream, command.limit).then(content => content ? settle(command.id, 0, 0, null, content) : settle(command.id, 2), error => fail(command.id, error));
          return;
        }
        case 'drop': return drop(command.id);
        case 'inbound': return receive(command.id, command.limit);
        case 'ask': return answer(command.id, command.name, command.detail);
        case 'share': return join(command.id, command.key, command.ttl);
        case 'publish': return shared.get(command.key)?.publish(command.value);
        case 'hold': {
          const count = held.get(command.name) ?? 0;
          if (count >= command.limit) return settle(command.id, 2);
          held.set(command.name, count + 1);
          holds.push(command.name);
          return settle(command.id, 0);
        }
        case 'log': return log(command.event);
        case 'reply': {
          if (work.onReply) return work.onReply(command.status, command.text ?? 'null');
          const source = command.from === undefined ? undefined : sources.get(command.from);
          if (source) source.handed = true;
          reply.resolve(new Response(source?.response?.body ?? command.text ?? null, { status: command.status, headers: command.headers }));
          return;
        }
        case 'stream': {
          const stream = new ReadableStream<Uint8Array>({ start(controller) { body = controller; }, cancel() { body = null; cancel(); } });
          reply.resolve(new Response(stream, { status: command.status, headers: command.headers }));
          return;
        }
        case 'chunk': {
          if (work.onText) work.onText(command.text);
          else body?.enqueue(encoder.encode(command.text));
          return;
        }
        case 'close': {
          body?.close();
          body = null;
          return;
        }
      }
    }

    enter(() => {
      place(encoder.encode(JSON.stringify(work.open)), empty);
      return core.kael_serve_open(performance.now(), wall());
    });
    if (work.signal?.aborted) cancel();
    else work.signal?.addEventListener('abort', cancel, { once: true });
    return { response: reply.promise, finished: finish.promise };
  }

  async function start(work: Work): Promise<Session> {
    const { module, digest } = await load();
    const core = idle.pop() ?? (await WebAssembly.instantiate(module, {})).exports as unknown as Exports;
    return run(core, digest, work);
  }

  async function serve(entry: 'edge' | 'gateway', request: Request, env: Json, options: Json = null): Promise<Response> {
    const open = { entry, env, options, seed: crypto.randomUUID(), request: { method: request.method, url: request.url, headers: Object.fromEntries(request.headers) } };
    const session = await start({ open, request, signal: request.signal });
    hooks.keep?.(session.finished);
    return session.response;
  }

  function asked(name: string, input: Json, { signal, onText, fetcher }: KaelCall) {
    let found: Json | undefined;
    const open = { entry: name === 'names' ? 'names' : 'call', name, input, seed: crypto.randomUUID() };
    const work: Work = { open, signal, fetcher, onText: onText ?? (() => {}), onReply: (status, text) => { if (status === 200) found = JSON.parse(text) as Json; } };
    return { work, answer() {
      if (found === undefined) throw new Error(`Kael runtime call ${name} gave no answer`);
      return found;
    } };
  }

  async function call(name: string, input: Json = null, options: KaelCall = {}): Promise<Json> {
    const { work, answer } = asked(name, input, options);
    await (await start(work)).finished;
    return answer();
  }

  function evaluate(name: string, input: Json = null): Json {
    if (!(wasm instanceof WebAssembly.Module)) throw new TypeError('Synchronous calls need a compiled module');
    const { work, answer } = asked(name, input, {});
    run(idle.pop() ?? new WebAssembly.Instance(wasm, {}).exports as unknown as Exports, '', work);
    return answer();
  }

  return { serve, call, evaluate };
}
