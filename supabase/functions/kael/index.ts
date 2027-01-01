import { createKaelHost } from '../../../services/kael-core/src/gateway.ts';
import type { Json } from '../../../services/kael-core/src/gateway.ts';
import type { Sql } from 'postgres';

declare const Deno: {
  env: { get(name: string): string | undefined };
  readFile(path: URL): Promise<Uint8Array<ArrayBuffer>>;
  serve(handler: (request: Request) => Promise<Response>): unknown;
};
declare const EdgeRuntime: { waitUntil(task: Promise<unknown>): void } | undefined;

const databaseUrl = Deno.env.get('SUPABASE_DB_URL');
let database: Promise<Sql> | undefined;
let settings: Promise<Record<string, string>> | undefined;

async function canaryReservation(detail: Json) {
  if (!databaseUrl) throw new TypeError('The reservation database is not configured');
  const { session, fingerprint } = detail as { session: string; fingerprint: string };
  database ??= import('postgres').then(({ default: postgres }) => postgres(databaseUrl, { prepare: false, max: 1, connect_timeout: 4, idle_timeout: 5 }));
  const sql = await database;
  return sql.begin('read only', async transaction => {
    await transaction`set local statement_timeout = '3000ms'`;
    const [row] = await transaction<{ key_matches: boolean; expired: boolean; remaining: number }[]>`
      select extensions.digest(signing_key, 'sha256') = decode(${fingerprint}, 'hex') as key_matches,
        expires_at <= clock_timestamp() as expired, 3 - calls_used as remaining
      from nestscout_private.kael_vision_canary_sessions where id = ${session}::uuid`;
    if (!row || !row.key_matches) return { status: 'disabled' };
    if (row.expired) return { status: 'expired' };
    return { status: 'active', remaining: row.remaining };
  });
}

const kael = createKaelHost(() => Deno.readFile(new URL('./edge_vision.wasm', import.meta.url)), {
  answers: { canary_reservation: canaryReservation },
  ...(typeof EdgeRuntime === 'undefined' ? {} : { keep: (task: Promise<unknown>) => EdgeRuntime.waitUntil(task) }),
});

async function readSettings() {
  const names = await kael.call('names') as string[];
  return Object.fromEntries(names.flatMap(name => {
    const value = Deno.env.get(name);
    return value === undefined ? [] : [[name, value]];
  }));
}

Deno.serve(async request => {
  settings ??= readSettings().catch(error => {
    settings = undefined;
    throw error;
  });
  return kael.serve('edge', request, await settings);
});
