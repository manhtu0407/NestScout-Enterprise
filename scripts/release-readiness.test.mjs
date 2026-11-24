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
    const content = 'sanitized evidence';
    writeFileSync(path.join(directory, 'evidence.json'), content);
    const entry = { evidence: 'evidence.json', sha256: createHash('sha256').update(content).digest('hex') };
    const identity = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), dirty: false };
    const manifest = { repository: 'manhtu0407/NestScout-Enterprise', commit: identity.commit, tree: identity.tree,
      environment: 'hosted-canary', deployment: 'deployment', artifact: 'artifact', scope: 'scope',
      automated: { ...entry, exitCode: 0 }, preview: { ...entry, agent: 'agent', journey: 'journey' }, readiness: entry };
    assert.equal(validateEvidence(manifest, directory, identity), 'EVIDENCE_PRESENT_REVIEW_REQUIRED');
    assert.throws(() => validateEvidence({ ...manifest, preview: undefined }, directory, identity));
    assert.throws(() => validateEvidence({ ...manifest, automated: { ...entry, exitCode: 1 } }, directory, identity));
    assert.throws(() => validateEvidence({ ...manifest, environment: 'production' }, directory, identity));
    assert.throws(() => validateEvidence(manifest, directory, { ...identity, commit: 'c'.repeat(40) }));
    assert.throws(() => validateEvidence(manifest, directory, { ...identity, dirty: true }));
    assert.throws(() => validateEvidence({ ...manifest, readiness: { ...entry, evidence: '../outside' } }, directory, identity));
    writeFileSync(path.join(directory, 'evidence.json'), 'modified');
    assert.throws(() => validateEvidence(manifest, directory, identity));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
