import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { root } from './tool-path.mjs';
import { git } from './repository-files.mjs';
import { assertEvidenceOutsideRepository, commitPattern } from './nqh-common.mjs';
import { environmentVerification, probeRequirements, probes } from './nqh-environment.mjs';
import { externalSuite, unprobed, writeSuiteEvidence } from './nqh-evidence.mjs';
import { changedFiles, diffDigest, executionPolicy, registryDigest, resultKind, resultSchemaVersion, verdictExitCodes } from './nqh-planner.mjs';
import { activeRun, commandTimeoutMs, extractCounts, interruptState, runCommand, tailDiagnostics } from './nqh-process.mjs';
import { redactText } from './nqh-redaction.mjs';
import { assertQualityResult, costSummary, resultVerdict, sealQualityResult, selectionDigest, suiteRecord, unselectedRecord, unstableReason } from './nqh-result.mjs';

async function executeSuite(suite, records, context) {
  const dependency = (suite.dependsOn ?? []).map(id => ({ id, record: records.find(item => item.id === id) })).find(({ record }) => record?.status !== 'PASS');
  if (context.cancelled()) return suiteRecord(suite, unprobed(suite, 'the run was cancelled'), 'NOT_RUN', 'run cancelled before this suite; no prerequisite was probed');
  if (dependency) return suiteRecord(suite, unprobed(suite, 'a dependency did not pass'), 'NOT_RUN', `depends on ${dependency.id} (${dependency.record?.status ?? 'not selected'}); no prerequisite was probed`);
  const supplied = suite.lane ? context.env[suite.lane.evidenceEnv] : undefined;
  if (supplied) return externalSuite(suite, context, supplied);
  const requires = probeRequirements(suite.requires ?? [], context.probes, context.observed);
  if (context.cancelled()) return suiteRecord(suite, requires, 'NOT_RUN', 'run cancelled during prerequisite probes');
  const errored = requires.filter(item => item.state === 'error');
  if (errored.length) return suiteRecord(suite, requires, 'FAIL', `prerequisite probe failed unexpectedly: ${errored.map(item => `${item.id}: ${item.detail}`).join('; ')}`);
  const unavailable = requires.filter(item => item.state === 'unavailable');
  if (unavailable.length) return suiteRecord(suite, requires, 'BLOCKED', `prerequisite unavailable: ${unavailable.map(item => `${item.id}: ${item.detail}`).join('; ')}`);
  if (suite.command === null || suite.command === undefined) return suiteRecord(suite, requires, 'NOT_RUN', suite.external ?? 'no runner is defined for this suite');
  console.log(`> ${suite.command}`);
  const run = await runCommand(suite.command, { cwd: context.cwd, timeoutMs: context.timeoutMs });
  const summary = {
    duration_ms: run.duration_ms,
    exit_status: run.exit_status ?? null,
    counts: extractCounts(run.output),
    diagnostics: run.status === 'FAIL' ? tailDiagnostics(run.output) : null,
  };
  if (suite.lane?.details === 'native' && [3, 4].includes(run.exit_status)) {
    const line = String(run.output ?? '').split('\n').reverse().find(item => item.startsWith('{'));
    let outcome = null;
    try { outcome = JSON.parse(line); } catch { outcome = null; }
    if (outcome !== null && ['BLOCKED', 'SMOKE'].includes(outcome.status) && typeof outcome.reason === 'string') {
      const detail = redactText(outcome.reason);
      const remedy = 'Run device acceptance on a provisioned macOS host and supply the signed evidence package through NESTSCOUT_EVIDENCE_NATIVE.';
      const missing = outcome.status === 'SMOKE' ? [...requires, { id: 'native-device-acceptance', state: 'unavailable', detail, remedy }] : requires.map((item, index) => (index === 0 ? { ...item, state: 'unavailable', detail, remedy } : item));
      return suiteRecord(suite, missing, 'BLOCKED', `native acceptance adapter: ${detail}`, { ...summary, diagnostics: null });
    }
    return suiteRecord(suite, requires, 'FAIL', 'native acceptance adapter exited with a blocking status but did not report a structured outcome', summary);
  }
  return suiteRecord(suite, requires, run.status, run.reason ?? null, summary);
}

export async function executeSuites(suites, options = {}) {
  activeRun.cancelled = interruptState.requested;
  const context = {
    cwd: options.cwd ?? root,
    timeoutMs: options.timeoutMs ?? commandTimeoutMs,
    probes: options.probes ?? probes,
    observed: options.observed ?? {},
    cancelled: () => activeRun.cancelled,
    env: options.env ?? process.env,
    candidate: options.candidate,
    preserve: options.preserve ?? null,
    repository: options.cwd ?? root,
  };
  const records = [];
  for (const suite of suites) {
    records.push(await executeSuite(suite, records, context));
  }
  return records;
}

function revisionSnapshot(repository, base) {
  const files = changedFiles(repository, base);
  return {
    files,
    commit_sha: git(repository, ['rev-parse', 'HEAD']).trim(),
    branch: git(repository, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(),
    worktree_clean: git(repository, ['status', '--porcelain']).trim() === '',
    changed_files: files.length,
    diff_sha256: diffDigest(repository, base),
  };
}

function revisionStable(repository, base, before) {
  try {
    const after = revisionSnapshot(repository, base);
    return after.commit_sha === before.commit_sha && after.diff_sha256 === before.diff_sha256;
  } catch {
    return false;
  }
}

export async function runQuality(plan, options = {}) {
  const repository = options.repository ?? root;
  const base = options.base;
  if (typeof base !== 'string' || !commitPattern.test(base)) throw new Error('A full base commit is required for quality provenance.');
  if (options.evidenceDir) assertEvidenceOutsideRepository(options.evidenceDir, repository);
  const before = revisionSnapshot(repository, base);
  const executionId = randomUUID();
  if (options.evidenceDir) mkdirSync(path.join(path.resolve(options.evidenceDir), executionId, 'suites'), { recursive: true });
  const observed = {};
  const started = new Date().toISOString();
  const records = await executeSuites(plan.suites, { cwd: repository, timeoutMs: options.timeoutMs, probes: options.probes, observed, env: options.env, candidate: { commit_sha: before.commit_sha, diff_sha256: before.diff_sha256 }, preserve: options.evidenceDir ? { directory: options.evidenceDir, executionId } : null });
  const completed = new Date().toISOString();
  const planCurrent = !Array.isArray(options.plannedFiles) || [...options.plannedFiles].sort().join('\0') === [...before.files].sort().join('\0');
  const stable = planCurrent && revisionStable(repository, base, before);
  const selected = new Set(plan.suites.map(suite => suite.id));
  const absent = plan.required.filter(id => !selected.has(id)).map(unselectedRecord);
  const all = [...records, ...absent];
  if (options.evidenceDir) writeSuiteEvidence(options.evidenceDir, executionId, all, repository);
  const verdict = resultVerdict(all, stable);
  const body = {
    schema_version: resultSchemaVersion,
    kind: resultKind,
    execution_id: executionId,
    started_at: started,
    completed_at: completed,
    mode: plan.requested_mode,
    effective_mode: plan.mode,
    reasons: stable ? plan.reasons : [...plan.reasons, unstableReason],
    environment: {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      execution: executionPolicy.scheduling,
      environments_used: [...new Set(all.map(record => record.environment))].sort(),
      verification: environmentVerification(repository, { commit_sha: before.commit_sha, branch: before.branch }, observed.localStackIdentity ?? null),
    },
    provenance: {
      commit_sha: before.commit_sha,
      branch: before.branch,
      base_sha: base,
      worktree_clean: before.worktree_clean,
      changed_files: before.changed_files,
      diff_sha256: before.diff_sha256,
      stable_during_run: stable,
    },
    registry: {
      digest: registryDigest(),
      critical_inputs_sha256: plan.registry.critical_inputs_sha256,
      selection_sha256: selectionDigest(all),
      execution_policy: { ...executionPolicy },
    },
    required_suites: [...plan.required],
    excluded_suites: plan.excluded.map(({ id, reason }) => ({ id, reason })),
    suites: all,
    external_evidence: observed.externalEvidence ?? [],
    failures: all.filter(record => record.status !== 'PASS').map(record => ({ suite_id: record.id, status: record.status, reason: record.reason })),
    cost: costSummary(all),
    verdict,
    exit_code: verdictExitCodes[verdict],
  };
  const result = sealQualityResult(body);
  assertQualityResult(result);
  return result;
}
