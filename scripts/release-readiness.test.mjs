import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { validateEvidence } from './release-readiness.mjs';

test('candidate evidence rejects missing, changed and stale material', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'nestscout-evidence-'));
  try {
    const identity = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), dirty: false };
    const evidence = (kind, extra = {}) => {
      const content = JSON.stringify({ kind, commit: identity.commit, environment: 'hosted-canary', deployment: 'deployment', status: 'PASS', ...extra });
      writeFileSync(path.join(directory, `${kind}.json`), content);
      return { evidence: `${kind}.json`, sha256: createHash('sha256').update(content).digest('hex') };
    };
    const automated = evidence('automated', { exitCode: 0, command: 'npm test', started: '2026-11-24T00:00:00Z', finished: '2026-11-24T00:01:00Z', counts: { tests: 1, passed: 1, failed: 0, skipped: 0 } });
    const preview = evidence('preview', { runId: 'run', agent: 'agent', role: 'customer', tool: 'browser', endpoint: 'local', expected: 'expected', observed: 'observed', screenshots: ['screen.png'] });
    const readiness = evidence('readiness');
    const manifest = { repository: 'manhtu0407/NestScout-Enterprise', commit: identity.commit, tree: identity.tree,
      environment: 'hosted-canary', deployment: 'deployment', artifact: 'artifact', scope: 'scope',
      automated: { ...automated, exitCode: 0 }, preview: { ...preview, status: 'PASS', runId: 'run', role: 'customer', agent: 'agent', journey: 'journey' }, readiness };
    assert.equal(validateEvidence(manifest, directory, identity), 'EVIDENCE_PRESENT_REVIEW_REQUIRED');
    assert.throws(() => validateEvidence({ ...manifest, preview: undefined }, directory, identity));
    assert.throws(() => validateEvidence({ ...manifest, automated: { ...automated, exitCode: 1 } }, directory, identity));
    assert.throws(() => validateEvidence({ ...manifest, preview: { ...manifest.preview, status: 'FAIL' } }, directory, identity));
    const failedPreview = evidence('preview', { status: 'FAIL', runId: 'run', agent: 'agent', role: 'customer', tool: 'browser', endpoint: 'local', expected: 'expected', observed: 'failure', screenshots: ['screen.png'] });
    assert.throws(() => validateEvidence({ ...manifest, preview: { ...manifest.preview, ...failedPreview } }, directory, identity));
    const wrongEnvironment = evidence('preview', { environment: 'production', runId: 'run', agent: 'agent', role: 'customer', tool: 'browser', endpoint: 'local', expected: 'expected', observed: 'observed', screenshots: ['screen.png'] });
    assert.throws(() => validateEvidence({ ...manifest, preview: { ...manifest.preview, ...wrongEnvironment } }, directory, identity));
    evidence('preview', { runId: 'run', agent: 'agent', role: 'customer', tool: 'browser', endpoint: 'local', expected: 'expected', observed: 'observed', screenshots: ['screen.png'] });
    assert.throws(() => validateEvidence({ ...manifest, environment: 'production' }, directory, identity));
    assert.throws(() => validateEvidence(manifest, directory, { ...identity, commit: 'c'.repeat(40) }));
    assert.throws(() => validateEvidence(manifest, directory, { ...identity, dirty: true }));
    assert.throws(() => validateEvidence({ ...manifest, readiness: { ...readiness, evidence: '../outside' } }, directory, identity));
    writeFileSync(path.join(directory, 'preview.json'), 'modified');
    assert.throws(() => validateEvidence(manifest, directory, identity));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
