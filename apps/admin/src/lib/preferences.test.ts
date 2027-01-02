import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaults, parsePreferences, queueKeys, queueRoute } from './preferences.ts';
import { queues } from './operator-queues.ts';

test('Dashboard preferences reject unknown destinations and malformed storage', () => {
  for (const value of [null, '{', 'null', '[]', '{"home":"constructor","days":9,"workers":"unknown","compact":"false","pins":["unknown"]}']) {
    assert.deepEqual(parsePreferences(value), defaults);
  }
});

test('Dashboard stores a single shortcut per allowed queue and keeps settings independent', () => {
  const settings = { home: 'ho-tro', days: 14, workers: 'all', compact: true, pins: ['operator_escalation_queue', 'operator_open_service_cases'] };
  assert.deepEqual(parsePreferences(JSON.stringify({ ...settings, pins: [...settings.pins, ...settings.pins, 'operator_access'] })), settings);
  assert.deepEqual(parsePreferences(JSON.stringify({ ...settings, days: 0 })), { ...settings, days: 30 });
});

test('Dashboard only opens queues from their exact route', () => {
  for (const key of queueKeys) assert.equal(queueRoute(queues[key].path), key);
  for (const path of ['rut-tien/tranh-chap', 'ho-tro/constructor', 'tho', 'ho-tro/']) assert.equal(queueRoute(path), undefined);
});
