import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AdminClient } from './client';
import { loadJourneys, ReadError } from './data.ts';

type Result = { data: unknown; error: { code: string } | null; status: number };
const missing: Result = { data: null, error: { code: 'PGRST202' }, status: 404 };
const rows: Result = { data: [{ id: 'request' }], error: null, status: 200 };

function backend(results: Record<string, Result>) {
  const calls: [string, Record<string, unknown>][] = [];
  const client = { rpc: (name: string, args: Record<string, unknown>) => {
    calls.push([name, args]);
    return { abortSignal: async () => results[name] };
  } } as unknown as AdminClient;
  return { calls, load: (reference = '') => loadJourneys(client, 'all', null, 0, new AbortController().signal, { from: '', to: '' }, reference) };
}

test('journeys use the reference-aware read when the backend provides it', async () => {
  const { calls, load } = backend({ admin_journeys_with_references: rows });
  assert.deepEqual(await load('NS-AAAA-BBBB-CCCC'), rows.data);
  assert.deepEqual(calls, [['admin_journeys_with_references', { p_status: 'all', p_offset: 0, p_reference: 'NS-AAAA-BBBB-CCCC' }]]);
});

test('a backend without order references lists journeys but never answers a reference search', async () => {
  const listed = backend({ admin_journeys_with_references: missing, admin_journeys: rows });
  assert.deepEqual(await listed.load(), rows.data);
  assert.deepEqual(listed.calls.map(([name]) => name), ['admin_journeys_with_references', 'admin_journeys']);

  const searched = backend({ admin_journeys_with_references: missing, admin_journeys: rows });
  assert.equal(await searched.load('NS-AAAA-BBBB-CCCC'), null);
  assert.equal(searched.calls.length, 1);
});

test('a denied or failed journey read is not retried on the older read', async () => {
  for (const [code, status, denied] of [['42501', 403, true], ['XX000', 500, false]] as const) {
    const { calls, load } = backend({ admin_journeys_with_references: { data: null, error: { code }, status }, admin_journeys: rows });
    await assert.rejects(load(), (error: unknown) => error instanceof ReadError && error.denied === denied);
    assert.equal(calls.length, 1);
  }
});
