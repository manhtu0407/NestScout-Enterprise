import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveEnvironment } from './environment.ts';
import nextConfig from '../../next.config.ts';
import { formatDate, label } from './labels.ts';
import { hostedTargets } from '../../../mobile/src/lib/environment-targets.ts';

test('Canary accepts only its pinned origin and a publishable key', () => {
  const key = 'sb_publishable_example';
  assert.deepEqual(resolveEnvironment('canary', hostedTargets.canary.origin, key), { url: hostedTargets.canary.origin, key });
  assert.equal(resolveEnvironment('canary', hostedTargets.production.origin, key), null);
  assert.equal(resolveEnvironment('canary', hostedTargets.canary.origin + '/', key), null);
  assert.equal(resolveEnvironment('canary', hostedTargets.canary.origin, 'sb_secret_example'), null);
  assert.equal(resolveEnvironment(undefined, hostedTargets.canary.origin, key), null);
});

test('Production accepts only its pinned HTTPS origin and a publishable key', () => {
  const { origin } = hostedTargets.production;
  const key = 'sb_publishable_example';
  assert.deepEqual(resolveEnvironment('production', origin, key), { url: origin, key });
  assert.equal(resolveEnvironment('production', hostedTargets.canary.origin, key), null);
  assert.equal(resolveEnvironment('production', 'http://127.0.0.1:54321', key), null);
  assert.equal(resolveEnvironment('production', origin + '.invalid', key), null);
  assert.equal(resolveEnvironment('production', origin, 'sb_secret_example'), null);
});

test('local mode accepts loopback and rejects a privileged credential', () => {
  const url = 'http://127.0.0.1:54321';
  const key = 'sb_publishable_example';
  assert.deepEqual(resolveEnvironment('local', url, key), { url, key });
  assert.equal(resolveEnvironment('local', 'http://192.168.1.5:54321', key), null);
  const encoding = Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url');
  assert.equal(resolveEnvironment('local', url, 'x.' + encoding + '.signature'), null);
});

test('each dashboard keeps its own dev output where a production build does not delete it', () => {
  const previous = process.env.NEXT_PUBLIC_ADMIN_TARGET;
  try {
    const directories = ['canary', 'production'].map(target => {
      process.env.NEXT_PUBLIC_ADMIN_TARGET = target;
      assert.equal(nextConfig('phase-production-build').distDir, undefined);
      return nextConfig('phase-development-server').distDir;
    });
    assert.equal(new Set(directories).size, 2);
    for (const directory of directories) assert.match(directory ?? '', /^\.next\/cache\//u);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_ADMIN_TARGET;
    else process.env.NEXT_PUBLIC_ADMIN_TARGET = previous;
  }
});

test('persisted timestamps use ICT and unknown status is explicit', () => {
  assert.match(formatDate('2026-12-02T20:00:00Z'), /03:00.*3\/12\/26/u);
  assert.equal(label(null), 'Chưa ghi nhận');
  assert.equal(label('unknown'), 'Trạng thái chưa có nhãn');
});
