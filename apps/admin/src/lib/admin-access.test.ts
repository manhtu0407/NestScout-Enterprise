import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkAdminAccess } from './admin-access.ts';
import type { AdminClient } from './client';

test('regular Admin keeps legacy access without probing finance on any target', async () => {
  for (const target of ['production', 'canary']) {
    const calls: string[] = [];
    const client = { rpc: (name: string) => {
      calls.push(name);
      return { abortSignal: async () => ({ data: true, error: null, status: 200 }) };
    } } as unknown as AdminClient;
    assert.equal(await checkAdminAccess(client, target, new AbortController().signal), 'allowed');
    assert.deepEqual(calls, ['admin_access']);
  }
});

test('Canary requires the scoped MFA capability and distinguishes an unexpected failure', async () => {
  for (const [result, expected] of [
    [{ data: 'mfa_required', error: null, status: 200 }, 'mfa_required'],
    [{ data: 'allowed', error: null, status: 200 }, 'sandbox'],
    [{ data: 'denied', error: null, status: 200 }, 'denied'],
    [{ data: null, error: { code: 'PGRST202' }, status: 404 }, 'denied'],
    [{ data: null, error: { code: 'XX000' }, status: 500 }, 'error'],
  ] as const) {
    const client = { rpc: (name: string) => ({
      abortSignal: async () => name === 'admin_access' ? { data: null, error: { code: '42501' }, status: 403 } : result,
    }) } as unknown as AdminClient;
    const signal = new AbortController().signal;
    assert.equal(await checkAdminAccess(client, 'canary', signal), expected);
    assert.equal(await checkAdminAccess(client, 'production', signal), 'denied');
  }
});
