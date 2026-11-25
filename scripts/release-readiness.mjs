import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitEnvironment } from './git-environment.mjs';
import { root } from './tool-path.mjs';
import { automatedSuites } from './collect-test-evidence.mjs';
import { canary } from './canary-environment.mjs';

const sha = /^[a-f0-9]{40}$/u;
const digest = /^[a-f0-9]{64}$/u;
const requiredText = value => typeof value === 'string' && value.trim().length > 0;

function evidenceFile(directory, entry) {
  if (!entry || !requiredText(entry.evidence) || !digest.test(entry.sha256 ?? '') || path.isAbsolute(entry.evidence)
    || !/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/u.test(entry.evidence)
    || entry.evidence.split('/').some(part => part === '.' || part === '..' || part.endsWith('.')
      || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part))) throw new Error('Invalid evidence reference.');
  let target = realpathSync(directory);
  for (const part of entry.evidence.split('/')) {
    target = path.join(target, part);
    if (lstatSync(target).isSymbolicLink()) throw new Error('Evidence symlinks are not accepted.');
  }
  if (!lstatSync(target).isFile()) throw new Error('Evidence must be a regular file.');
  const content = readFileSync(target);
  if (createHash('sha256').update(content).digest('hex') !== entry.sha256) throw new Error('Evidence digest mismatch.');
  return content;
}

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
    let record;
    try { record = JSON.parse(evidenceFile(base, entry)); } catch { throw new Error(`${section} evidence reference, digest or JSON is invalid.`); }
    const environment = section === 'automated' ? 'local' : manifest.environment;
    if (record.kind !== section || record.commit !== manifest.commit || record.tree !== manifest.tree
      || record.environment !== environment || (section !== 'automated' && record.deployment !== manifest.deployment)
      || record.status !== 'PASS' || !requiredText(record.provenance)
      || !Number.isFinite(Date.parse(record.started)) || !Number.isFinite(Date.parse(record.finished))
      || Date.parse(record.finished) < Date.parse(record.started) || Date.parse(record.finished) > Date.now() + 300000) {
      throw new Error(`${section} evidence identity, timestamps, provenance or status mismatch.`);
    }
    if (section === 'automated') {
      const required = Object.values(automatedSuites).flat().map(command => `npm run ${command}`);
      if (record.suite !== 'mandatory' || !Array.isArray(record.executions) || record.executions.length !== required.length
        || required.some((command, index) => {
          const execution = record.executions[index];
          return execution.command !== command || execution.exitCode !== 0 || execution.status !== 'PASS'
            || !requiredText(execution.output) || !Number.isFinite(Date.parse(execution.started))
            || !Number.isFinite(Date.parse(execution.finished)) || Date.parse(execution.finished) < Date.parse(execution.started);
        })) throw new Error('Mandatory automated execution coverage is incomplete.');
    }
    if (section === 'automated' && (record.exitCode !== 0 || !requiredText(record.command)
      || !Number.isInteger(record.counts?.tests) || record.counts.tests < 1 || record.counts.passed !== record.counts.tests
      || record.counts.failed !== 0 || record.counts.skipped !== 0 || !Number.isFinite(Date.parse(record.started))
      || !Number.isFinite(Date.parse(record.finished)) || Date.parse(record.finished) < Date.parse(record.started))) {
      throw new Error('Automated execution evidence is incomplete.');
    }
    if (section === 'preview' && (record.runId !== manifest.preview.runId || record.agent !== manifest.preview.agent
      || record.role !== manifest.preview.role || ![record.tool, record.endpoint, record.expected, record.observed].every(requiredText)
      || record.project !== canary.ref || record.backend !== canary.origin || record.cleanup?.status !== 'PASS'
      || !requiredText(record.cleanup?.observed) || !Array.isArray(record.screenshots) || record.screenshots.length === 0)) {
      throw new Error('Preview interaction evidence is incomplete.');
    }
    if (section === 'preview') {
      for (const screenshot of record.screenshots) {
        const content = evidenceFile(base, screenshot);
        const png = content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        const jpeg = content.length > 4 && content[0] === 255 && content[1] === 216 && content[2] === 255
          && content.at(-2) === 255 && content.at(-1) === 217;
        if (!png && !jpeg) throw new Error('Preview screenshots must be captured PNG or JPEG files.');
      }
      if (!Array.isArray(record.scenarios) || !['customer', 'worker', 'operator'].every(role => record.scenarios.some(scenario =>
        scenario.role === role && scenario.status === 'PASS' && [scenario.runId, scenario.expected, scenario.observed, scenario.tool].every(requiredText)))) {
        throw new Error('Role-specific Canary observations are incomplete.');
      }
    }
    if (section === 'readiness' && (!Array.isArray(record.checks) || !['canary-isolation', 'production-protection', 'account-lifecycle', 'recovery', 'ci'].every(name =>
      record.checks.some(check => check.name === name && check.status === 'PASS' && requiredText(check.evidence))))) {
      throw new Error('Readiness checks remain incomplete or blocked.');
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
