import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitEnvironment } from './git-environment.mjs';
import { root } from './tool-path.mjs';

const sha = /^[a-f0-9]{40}$/u;
const digest = /^[a-f0-9]{64}$/u;
const requiredText = value => typeof value === 'string' && value.trim().length > 0;

export function validateEvidence(manifest, directory, identity) {
  if (manifest?.repository !== 'manhtu0407/NestScout-Enterprise' || !sha.test(manifest.commit ?? '')
    || !sha.test(manifest.tree ?? '') || manifest.commit !== identity.commit || manifest.tree !== identity.tree
    || identity.dirty) throw new Error('Candidate identity is missing, stale or dirty.');
  if (manifest.environment !== 'hosted-canary' || ![manifest.deployment, manifest.artifact, manifest.scope].every(requiredText)) {
    throw new Error('Hosted Canary deployment, artifact and scope are required.');
  }
  if (manifest.automated?.exitCode !== 0 || manifest.preview?.status !== 'PASS'
    || ![manifest.preview?.agent, manifest.preview?.journey, manifest.preview?.runId, manifest.preview?.role].every(requiredText)) {
    throw new Error('Successful automated results and an observed Preview journey are required.');
  }
  const base = realpathSync(directory);
  for (const section of ['automated', 'preview', 'readiness']) {
    const entry = manifest[section];
    if (!entry || !requiredText(entry.evidence) || !digest.test(entry.sha256 ?? '') || path.isAbsolute(entry.evidence)
      || !/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/u.test(entry.evidence)
      || entry.evidence.split('/').some(part => part === '.' || part === '..' || part.endsWith('.')
        || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part))) {
      throw new Error(`Missing ${section} evidence reference or digest.`);
    }
    const target = path.resolve(base, entry.evidence);
    const relative = path.relative(base, target);
    if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) throw new Error('Evidence path escapes its directory.');
    let current = base;
    for (const part of relative.split(path.sep)) {
      current = path.join(current, part);
      if (lstatSync(current).isSymbolicLink()) throw new Error('Evidence symlinks are not accepted.');
    }
    if (!lstatSync(target).isFile()) throw new Error('Evidence must be a regular file.');
    if (createHash('sha256').update(readFileSync(target)).digest('hex') !== entry.sha256) throw new Error(`${section} evidence digest mismatch.`);
    let record;
    try { record = JSON.parse(readFileSync(target, 'utf8')); } catch { throw new Error(`${section} evidence must be JSON.`); }
    if (record.kind !== section || record.commit !== manifest.commit || record.environment !== manifest.environment
      || record.deployment !== manifest.deployment || record.status !== 'PASS') throw new Error(`${section} evidence identity or status mismatch.`);
    if (section === 'automated' && (record.exitCode !== 0 || !requiredText(record.command)
      || !Number.isInteger(record.counts?.tests) || record.counts.tests < 1 || record.counts.passed !== record.counts.tests
      || record.counts.failed !== 0 || record.counts.skipped !== 0 || !Number.isFinite(Date.parse(record.started))
      || !Number.isFinite(Date.parse(record.finished)) || Date.parse(record.finished) < Date.parse(record.started))) {
      throw new Error('Automated execution evidence is incomplete.');
    }
    if (section === 'preview' && (record.runId !== manifest.preview.runId || record.agent !== manifest.preview.agent
      || record.role !== manifest.preview.role || ![record.tool, record.endpoint, record.expected, record.observed].every(requiredText)
      || !Array.isArray(record.screenshots) || record.screenshots.length === 0 || !record.screenshots.every(requiredText))) {
      throw new Error('Preview interaction evidence is incomplete.');
    }
  }
  return 'EVIDENCE_PRESENT_REVIEW_REQUIRED';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error('Provide one acceptance manifest path.');
  const file = path.resolve(process.argv[2]);
  const git = args => execFileSync('git', args, { cwd: root, env: gitEnvironment(), encoding: 'utf8' }).trim();
  if (realpathSync(git(['rev-parse', '--show-toplevel'])) !== realpathSync(root)) throw new Error('Git root mismatch.');
  const identity = { commit: git(['rev-parse', 'HEAD']), tree: git(['rev-parse', 'HEAD^{tree}']), dirty: Boolean(git(['status', '--porcelain'])) };
  const result = validateEvidence(JSON.parse(readFileSync(file, 'utf8')), path.dirname(file), identity);
  console.log(`${result}\nFOUNDER_APPROVAL: NOT VERIFIED\nPRODUCTION_PROMOTION: LOCKED`);
}
