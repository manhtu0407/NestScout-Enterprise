type Basis = {
  gross: string;
  discount: string;
  policy: string;
  limit: string;
  balance: string;
  reserved: string;
  held: string;
};

type Withdrawal = { key: string; amount: string };
type PaymentMethod = 'direct' | 'enterprise_qr';
type Repayment = { repayment: 'open' } | { repayment: 'simulate'; reference: string };
type Command = { job: string; method?: PaymentMethod; simulate?: true } | Withdrawal | { reward: true } | Repayment;

type FinanceWasm = {
  reward_increment(target: bigint, released: bigint, cap: bigint, remaining: bigint): bigint;
  withdrawal_allowed(balance: bigint, reserved: bigint, held: bigint, requested: bigint): number;
  checkout_commission(gross: bigint, discount: bigint): bigint;
  checkout_discount(gross: bigint, promotion: number): bigint;
  checkout_direct_allowed(balance: bigint, reserved: bigint, held: bigint, commission: bigint, limit: bigint): number;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const integer = /^-?\d{1,19}$/u;
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

let finance: Promise<FinanceWasm> | undefined;

function wasm() {
  finance ??= Deno.readFile(new URL('./finance.wasm', import.meta.url))
    .then(bytes => WebAssembly.instantiate(bytes))
    .then(module => module.instance.exports as unknown as FinanceWasm);
  return finance;
}

function response(status: number, value: unknown) {
  return Response.json(value, { status, headers: { ...cors, 'Cache-Control': 'no-store' } });
}

function problem(status: number, code: string) {
  return response(status, { code });
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function validBasis(value: unknown): value is Basis {
  const row = record(value);
  return row !== null && ['gross', 'discount', 'policy', 'limit', 'balance', 'reserved', 'held'].every(key =>
    typeof row[key] === 'string' && integer.test(row[key]));
}

async function readCommand(request: Request): Promise<Command | null> {
  const stream = request.body?.getReader();
  if (!stream) return null;
  const buffer = new Uint8Array(256);
  let length = 0;
  try {
    for (;;) {
      const chunk = await stream.read();
      if (chunk.done) break;
      if (length + chunk.value.length > buffer.length) {
        await stream.cancel();
        return null;
      }
      buffer.set(chunk.value, length);
      length += chunk.value.length;
    }
    const body = record(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length))));
    if (!body) return null;
    if (Object.keys(body).length === 1 && body.action === 'reward') return { reward: true };
    if (Object.keys(body).length === 1 && body.action === 'open_debt_repayment') return { repayment: 'open' };
    if (Object.keys(body).length === 2 && body.action === 'simulate_debt_repayment'
      && typeof body.reference === 'string' && uuid.test(body.reference)) {
      return { repayment: 'simulate', reference: body.reference };
    }
    if (typeof body.job_id === 'string' && uuid.test(body.job_id)) {
      const fields = Object.keys(body).length;
      if (fields === 1) return { job: body.job_id };
      if (fields === 2 && (body.method === 'direct' || body.method === 'enterprise_qr')) {
        return { job: body.job_id, method: body.method };
      }
      if (fields === 2 && body.action === 'simulate_qr') return { job: body.job_id, simulate: true };
    }
    if (Object.keys(body).length === 3 && body.action === 'withdraw' && typeof body.key === 'string' && uuid.test(body.key)
      && typeof body.amount === 'string' && /^[1-9][0-9]{0,15}$/u.test(body.amount) && Number.isSafeInteger(Number(body.amount))) {
      return { key: body.key, amount: body.amount };
    }
    return null;
  } catch {
    return null;
  } finally {
    stream.releaseLock();
  }
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return problem(405, 'method_not_allowed');
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
    return problem(415, 'content_type_required');
  }
  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) return problem(401, 'authentication_required');

  const command = await readCommand(request);
  if (!command) return problem(400, 'invalid_checkout');

  const base = Deno.env.get('SUPABASE_URL');
  const publicKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !publicKey || !serviceKey) return problem(503, 'checkout_unavailable');

  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(8000)]);
  function rpc(name: string, data: object, key: string, bearer: string) {
    return fetch(new URL('/rest/v1/rpc/' + name, base), {
      method: 'POST',
      headers: { apikey: key, authorization: bearer, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal,
    });
  }

  try {
    const identity = await fetch(new URL('/auth/v1/user', base), { headers: { apikey: publicKey, authorization }, signal });
    if (identity.status === 401 || identity.status === 403) return problem(401, 'authentication_required');
    if (!identity.ok) return problem(503, 'checkout_unavailable');
    const user = record(await identity.json());
    const actor = user?.id;
    if (typeof actor !== 'string' || !uuid.test(actor) || user?.is_anonymous !== false) return problem(401, 'authentication_required');

    const serviceAuthorization = 'Bearer ' + serviceKey;
    if ('repayment' in command) {
      if (command.repayment === 'open') {
        const result = await rpc('finance_open_debt_repayment', { p_worker: actor }, serviceKey, serviceAuthorization);
        if (!result.ok) return problem(503, 'repayment_unavailable');
        const intent: unknown = await result.json();
        return intent === null ? problem(409, 'repayment_unavailable') : response(200, intent);
      }
      const context = await rpc('finance_debt_repayment_context', {
        p_worker: actor, p_reference: command.reference,
      }, serviceKey, serviceAuthorization);
      if (!context.ok) return problem(503, 'repayment_unavailable');
      const evidence = record(await context.json());
      if (!evidence) return problem(409, 'repayment_unavailable');
      const result = await rpc('finance_record_debt_repayment', {
        p_worker: actor, p_reference: command.reference, p_event: command.reference, p_scope: evidence.scope,
        p_amount: evidence.amount, p_currency: 'VND', p_final: true,
      }, serviceKey, serviceAuthorization);
      return result.ok ? response(200, await result.json()) : problem(409, 'repayment_unavailable');
    }
    if ('key' in command) {
      const context = await rpc('finance_withdrawal_basis', { p_actor: actor }, serviceKey, serviceAuthorization);
      if (!context.ok) return problem(503, 'withdrawal_unavailable');
      const basis = record(await context.json());
      let allowed = false;
      if (basis) {
        const balance = BigInt(String(basis.balance));
        const reserved = BigInt(String(basis.reserved));
        const held = BigInt(String(basis.held));
        allowed = Boolean((await wasm()).withdrawal_allowed(balance, reserved, held, BigInt(command.amount)));
      }
      const outcome = await rpc('finance_request_withdrawal', {
        p_actor: actor, p_key: command.key, p_amount: command.amount, p_basis: basis, p_approved: allowed,
      }, serviceKey, serviceAuthorization);
      if (outcome.ok) return response(200, await outcome.json());
      const fault = record(await outcome.json());
      if (fault?.code === '40001' || fault?.code === '22023') return problem(409, 'withdrawal_unavailable');
      return problem(503, 'withdrawal_unavailable');
    }

    if ('reward' in command) {
      const context = await rpc('finance_reward_basis', { p_worker: actor }, serviceKey, serviceAuthorization);
      if (!context.ok) return problem(503, 'reward_unavailable');
      const basis = record(await context.json());
      if (!basis || basis.target == null) return problem(409, 'reward_unavailable');
      const amount = (await wasm()).reward_increment(BigInt(String(basis.target)), BigInt(String(basis.released)),
        BigInt(String(basis.worker_cap)), BigInt(String(basis.remaining)));
      if (amount <= 0n) return problem(409, 'reward_unavailable');
      const outcome = await rpc('finance_credit_reward', {
        p_actor: actor, p_basis: basis, p_amount: amount.toString(),
      }, serviceKey, serviceAuthorization);
      if (outcome.ok) return response(200, await outcome.json());
      const fault = record(await outcome.json());
      if (fault?.code === '40001' || fault?.code === '22023') return problem(409, 'reward_unavailable');
      return problem(503, 'reward_unavailable');
    }


    const { job, method, simulate } = command;
    if (simulate) {
      const context = await rpc('finance_simulation_context', { p_job: job, p_actor: actor }, serviceKey, serviceAuthorization);
      if (!context.ok) return problem(503, 'simulation_unavailable');
      const evidence = record(await context.json());
      if (!evidence) return problem(409, 'simulation_unavailable');
      const posted = await rpc('finance_record_collection', {
        p_job: job, p_actor: actor, p_event: evidence.reference, p_reference: evidence.reference,
        p_scope: evidence.scope, p_amount: evidence.amount, p_currency: evidence.currency, p_final: true,
      }, serviceKey, serviceAuthorization);
      return posted.ok ? response(200, await posted.json()) : problem(409, 'simulation_unavailable');
    }

    const checkout = await rpc('finance_checkout_read', { p_job: job }, publicKey, authorization);
    if (!checkout.ok) return problem(503, 'checkout_unavailable');
    const order = record(await checkout.json());
    if (order?.reference && order.worker_earnings == null) {
      return order.method === (method ?? 'direct') ? response(200, order) : problem(409, 'method_conflict');
    }
    if (order?.state !== 'ready') return problem(409, 'checkout_unavailable');

    if (order.synthetic_qr === true) {
      const context = await rpc('finance_v2_checkout_basis', { p_job: job, p_actor: actor }, serviceKey, serviceAuthorization);
      if (!context.ok) return problem(503, 'checkout_unavailable');
      const basis = record(await context.json());
      if (!basis || typeof basis.gross !== 'string' || !integer.test(basis.gross)
        || typeof basis.promotion !== 'number') return problem(409, 'checkout_changed');
      const core = await wasm();
      const gross = BigInt(basis.gross);
      const commission = core.checkout_commission(gross, 0n);
      const discount = core.checkout_discount(gross, basis.promotion);
      if (commission < 0n || discount < 0n) return problem(409, 'checkout_unavailable');
      const opened = await rpc('finance_v2_open', {
        p_job: job, p_actor: actor, p_method: method ?? 'direct', p_basis: basis,
        p_commission: commission.toString(), p_discount: discount.toString(),
      }, serviceKey, serviceAuthorization);
      if (opened.ok) return response(200, await opened.json());
      const fault = record(await opened.json());
      if (fault?.code === '40001') return problem(409, 'checkout_changed');
      if (fault?.code === '22023') return problem(409, method === 'enterprise_qr' ? 'checkout_changed' : 'direct_unavailable');
      return problem(503, 'checkout_unavailable');
    }
    if (method === 'enterprise_qr') return problem(409, 'checkout_unavailable');

    const context = await rpc('finance_checkout_basis', { p_job: job, p_actor: actor }, serviceKey, serviceAuthorization);
    if (!context.ok) return problem(503, 'checkout_unavailable');
    const basis: unknown = await context.json();
    if (basis === null) return problem(409, 'checkout_unavailable');
    if (!validBasis(basis)) return problem(503, 'checkout_unavailable');

    const core = await wasm();
    const commission = core.checkout_commission(BigInt(basis.gross), BigInt(basis.discount));
    if (commission < 0n) return problem(409, 'checkout_unavailable');
    if (!core.checkout_direct_allowed(BigInt(basis.balance), BigInt(basis.reserved), BigInt(basis.held), commission, BigInt(basis.limit))) {
      return problem(409, 'direct_unavailable');
    }
    const opened = await rpc('finance_open_direct', {
      p_job: job, p_actor: actor, p_basis: basis, p_commission: commission.toString(),
    }, serviceKey, serviceAuthorization);
    if (opened.ok) return response(200, await opened.json());
    const fault = record(await opened.json());
    if (fault?.code === '40001') return problem(409, 'checkout_changed');
    return problem(503, 'checkout_unavailable');
  } catch {
    return problem(503, 'checkout_unavailable');
  }
});
