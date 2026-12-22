import { readFileSync } from 'node:fs';
import { canonicalJson, collectStrings, commitPattern, digestPattern, digestText, sameKeys, uuidPattern } from './nqh-common.mjs';
import { executionPolicy, impactModes, modeRank, registryDigest, requiredSuiteIds, resultKind, resultSchemaVersion, suiteDefinitions, verdictExitCodes, verdictNames } from './nqh-planner.mjs';
import { containsSecret } from './nqh-redaction.mjs';

export function aggregateVerdict(records) {
  if (records.length === 0) return 'NOT_RUN';
  for (const verdict of ['FAIL', 'BLOCKED', 'NOT_RUN']) {
    if (records.some(record => record.status === verdict)) return verdict;
  }
  return 'PASS';
}

export function suiteRecord(suite, requires, status, reason, run = {}) {
  return {
    id: suite.id,
    component: suite.component ?? 'repository',
    tier: suite.tier ?? 'critical',
    environment: suite.environment ?? 'local',
    status,
    command: suite.command ?? null,
    reasons: suite.reasons?.length ? suite.reasons : ['selected by the caller'],
    requires,
    depends_on: suite.dependsOn ?? [],
    duration_ms: run.duration_ms ?? 0,
    exit_status: run.exit_status ?? null,
    counts: run.counts ?? null,
    reason,
    diagnostics: status === 'FAIL' ? run.diagnostics ?? null : null,
    evidence_refs: [],
  };
}

export function unselectedRecord(id) {
  const definition = suiteDefinitions[id];
  return {
    id,
    component: definition.component,
    tier: definition.tier,
    environment: definition.environment,
    status: 'FAIL',
    command: null,
    reasons: [absentReason],
    requires: [],
    depends_on: [],
    duration_ms: 0,
    exit_status: null,
    counts: null,
    reason: 'required suite was not selected for this run',
    diagnostics: null,
    evidence_refs: [],
  };
}

const integrityScope = 'canonical JSON of every other top-level field';

function selectionFields(record) {
  return { id: record.id, component: record.component, tier: record.tier, environment: record.environment, command: record.command, reasons: record.reasons, requires: record.requires.map(item => item.id), depends_on: record.depends_on };
}

export function selectionDigest(records) {
  return digestText(canonicalJson(records.map(selectionFields).sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))));
}

export function sealQualityResult(body) {
  const sealed = { ...body };
  delete sealed.integrity;
  return { ...sealed, integrity: { algorithm: 'sha256', scope: integrityScope, result_sha256: digestText(canonicalJson(sealed)) } };
}

export function costSummary(records) {
  const absent = records.filter(record => Array.isArray(record.reasons) && record.reasons.includes(absentReason));
  const duration = items => items.reduce((total, record) => total + (typeof record.duration_ms === 'number' ? record.duration_ms : 0), 0);
  return {
    selected_suites: records.length - absent.length,
    executed_suites: records.filter(record => record.exit_status !== null).length,
    blocked_suites: records.filter(record => record.status === 'BLOCKED').length,
    not_run_suites: records.filter(record => record.status === 'NOT_RUN').length,
    absent_required_suites: absent.length,
    suite_duration_ms: duration(records),
    critical_suite_duration_ms: duration(records.filter(record => record.tier === 'critical')),
    ai_tokens: 'NOT_MEASURED',
  };
}

export function evidenceFileFor(id) {
  return `suites/${id}.json`;
}

function verificationProblems(verification, suites) {
  const state = id => verification.find(item => item.id === id)?.state;
  const problems = [];
  if (canonicalJson([...verification.map(item => item.id)].sort()) !== canonicalJson([...verificationIds].sort())) problems.push('environment verification must state each fact exactly once');
  if (['worktree-registration', 'local-stack-identity'].some(id => !['VERIFIED', 'NOT_VERIFIED'].includes(state(id)))) problems.push('worktree and local stack facts must be VERIFIED or NOT_VERIFIED');
  if (state('hosted-backend') !== 'NOT_VERIFIED') problems.push('hosted backends must stay NOT_VERIFIED in this run');
  if (state('suite-isolation') !== 'DECLARED') problems.push('suite isolation must stay DECLARED');
  if (state('local-stack-identity') === 'VERIFIED' && !suites.some(suite => Array.isArray(suite.requires) && suite.requires.some(item => item !== null && typeof item === 'object' && item.id === 'local-stack' && item.state === 'available'))) problems.push('local stack identity cannot be VERIFIED without an available local-stack probe');
  return problems;
}

export const unstableReason = 'the working tree changed or could not be re-read while the suites ran; this run does not bind to one revision and cannot PASS';

export function resultVerdict(records, stable) {
  const verdict = aggregateVerdict(records);
  return verdict === 'PASS' && stable !== true ? 'FAIL' : verdict;
}

const resultKeys = ['schema_version', 'kind', 'execution_id', 'started_at', 'completed_at', 'mode', 'effective_mode', 'reasons', 'environment', 'provenance', 'registry', 'required_suites', 'excluded_suites', 'external_evidence', 'suites', 'failures', 'cost', 'verdict', 'exit_code', 'integrity'];
const suiteKeys = ['id', 'component', 'tier', 'environment', 'status', 'command', 'reasons', 'requires', 'depends_on', 'duration_ms', 'exit_status', 'counts', 'reason', 'diagnostics', 'evidence_refs'];
const requirementKeys = ['id', 'state', 'detail', 'remedy'];
const countKeys = ['total', 'passed', 'failed', 'skipped'];
const absentReason = 'required by the mode but absent from the selection';
const verificationStates = Object.freeze(['VERIFIED', 'DECLARED', 'NOT_VERIFIED']);
const verificationKeys = ['id', 'state', 'detail'];
const verificationIds = Object.freeze(['worktree-registration', 'local-stack-identity', 'hosted-backend', 'suite-isolation']);
const costKeys = ['selected_suites', 'executed_suites', 'blocked_suites', 'not_run_suites', 'absent_required_suites', 'suite_duration_ms', 'critical_suite_duration_ms', 'ai_tokens'];

const externalEntryKeys = ['suite_id', 'evidence_id', 'issuer_id', 'key_id', 'anchor_fingerprint', 'package_sha256', 'package_file', 'approval', 'artifacts', 'subject', 'completed_at', 'authorization_limit_cents'];
const approvalEntryKeys = ['approval_id', 'issuer_id', 'key_id', 'fingerprint', 'sha256', 'file'];

function externalEntryProblems(entries) {
  if (!Array.isArray(entries)) return ['external_evidence must be a list'];
  const problems = [];
  const seen = new Set();
  for (const entry of entries) {
    if (!sameKeys(entry, externalEntryKeys) || typeof entry.suite_id !== 'string' || !suiteDefinitions[entry.suite_id]?.lane) { problems.push('external evidence entry is malformed or names a suite with no external lane'); continue; }
    if (seen.has(entry.suite_id)) problems.push(`external evidence for ${entry.suite_id} appears twice`);
    seen.add(entry.suite_id);
    const fileOk = value => value === null || (typeof value === 'string' && /^external\/[a-z0-9-]+\/[A-Za-z0-9._-]+$/.test(value));
    if (!uuidPattern.test(entry.evidence_id) || !digestPattern.test(entry.anchor_fingerprint) || !digestPattern.test(entry.package_sha256) || !fileOk(entry.package_file) || typeof entry.issuer_id !== 'string' || typeof entry.key_id !== 'string') problems.push(`external evidence entry for ${entry.suite_id} is invalid`);
    if (entry.approval !== null && (!sameKeys(entry.approval, approvalEntryKeys) || !uuidPattern.test(entry.approval.approval_id) || !digestPattern.test(entry.approval.fingerprint) || !digestPattern.test(entry.approval.sha256) || !fileOk(entry.approval.file))) problems.push(`external approval entry for ${entry.suite_id} is invalid`);
    if (!Array.isArray(entry.artifacts) || entry.artifacts.some(item => !sameKeys(item, ['name', 'sha256', 'bytes']) || !digestPattern.test(item.sha256))) problems.push(`external artifact inventory for ${entry.suite_id} is invalid`);
    if (entry.authorization_limit_cents !== null && !(Number.isInteger(entry.authorization_limit_cents) && entry.authorization_limit_cents > 0)) problems.push(`authorization limit for ${entry.suite_id} is invalid`);
    if (!sameKeys(entry.subject, ['environment', 'commit_sha', 'diff_sha256']) || !commitPattern.test(entry.subject.commit_sha) || !digestPattern.test(entry.subject.diff_sha256)) problems.push(`external subject for ${entry.suite_id} is invalid`);
  }
  return problems;
}

export function validateQualityResult(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return ['result must be an object'];
  if (!sameKeys(value, resultKeys)) return [`result keys must be exactly ${resultKeys.join(', ')}`];
  const problems = [];
  if (value.schema_version !== resultSchemaVersion) problems.push('unsupported schema version');
  if (value.kind !== resultKind) problems.push('unsupported result kind');
  if (typeof value.execution_id !== 'string' || !uuidPattern.test(value.execution_id)) problems.push('execution_id must be a UUID');
  const started = Date.parse(value.started_at);
  const completed = Date.parse(value.completed_at);
  if (!Number.isFinite(started) || !Number.isFinite(completed) || started > completed) problems.push('timestamps must be ordered ISO times');
  if (!impactModes.includes(value.mode) || !impactModes.includes(value.effective_mode)) problems.push('modes must be known');
  else if (modeRank[value.effective_mode] < modeRank[value.mode]) problems.push('effective mode cannot be narrower than the requested mode');
  if (!Array.isArray(value.reasons) || value.reasons.some(reason => typeof reason !== 'string')) problems.push('reasons must be strings');
  problems.push(...externalEntryProblems(value.external_evidence));
  if (!sameKeys(value.environment, ['platform', 'arch', 'node', 'execution', 'environments_used', 'verification'])) problems.push('environment keys are invalid');
  else if (!['platform', 'arch', 'node', 'execution'].every(key => typeof value.environment[key] === 'string') || !Array.isArray(value.environment.environments_used) || value.environment.environments_used.some(item => typeof item !== 'string')) problems.push('environment values are invalid');
  else if (!Array.isArray(value.environment.verification) || value.environment.verification.some(item => !sameKeys(item, verificationKeys) || !verificationStates.includes(item.state) || typeof item.id !== 'string' || typeof item.detail !== 'string' || item.detail.length === 0 || item.detail.length > 300)) problems.push('environment verification states are invalid');
  if (!sameKeys(value.provenance, ['commit_sha', 'branch', 'base_sha', 'worktree_clean', 'changed_files', 'diff_sha256', 'stable_during_run'])) problems.push('provenance keys are invalid');
  else {
    const provenance = value.provenance;
    if (!commitPattern.test(provenance.commit_sha)) problems.push('commit_sha must be a full SHA');
    if (!commitPattern.test(provenance.base_sha)) problems.push('base_sha must be a full SHA');
    if (typeof provenance.branch !== 'string' || provenance.branch.length === 0 || provenance.branch.length > 200) problems.push('branch must be a short name');
    if (typeof provenance.worktree_clean !== 'boolean') problems.push('worktree_clean must be boolean');
    if (!Number.isInteger(provenance.changed_files) || provenance.changed_files < 0) problems.push('changed_files must be a count');
    if (!digestPattern.test(provenance.diff_sha256)) problems.push('diff_sha256 must be a SHA-256 digest');
    if (typeof provenance.stable_during_run !== 'boolean') problems.push('stable_during_run must be boolean');
  }
  if (!sameKeys(value.registry, ['digest', 'critical_inputs_sha256', 'selection_sha256', 'execution_policy'])) problems.push('registry keys are invalid');
  else {
    if (value.registry.digest !== registryDigest()) problems.push('registry digest differs from this selector registry');
    if (!digestPattern.test(value.registry.critical_inputs_sha256)) problems.push('critical_inputs_sha256 must be a SHA-256 digest');
    if (!digestPattern.test(value.registry.selection_sha256)) problems.push('selection_sha256 must be a SHA-256 digest');
    else if (Array.isArray(value.suites) && value.suites.every(suite => suite !== null && typeof suite === 'object' && Array.isArray(suite.requires) && suite.requires.every(item => item !== null && typeof item === 'object'))
      && value.registry.selection_sha256 !== selectionDigest(value.suites)) problems.push('selection digest does not match the selected suites');
    if (canonicalJson(value.registry.execution_policy) !== canonicalJson(executionPolicy)) problems.push('execution policy differs from the selector');
  }
  if (Array.isArray(value.required_suites) && impactModes.includes(value.effective_mode)) {
    const unusable = new Set((Array.isArray(value.reasons) ? value.reasons : []).map(reason => String(reason).match(/^(product|finance-database|finance-rust) registry unusable:/)?.[1]).filter(Boolean));
    const expected = [...new Set([...requiredSuiteIds(value.effective_mode), ...Object.keys(suiteDefinitions).filter(id => unusable.has(suiteDefinitions[id].registry))])];
    const missing = expected.filter(id => !value.required_suites.includes(id));
    const extra = value.required_suites.filter(id => !expected.includes(id));
    if (missing.length || new Set(value.required_suites).size !== value.required_suites.length || extra.length) problems.push('required suites do not match the effective mode');
  } else problems.push('required_suites must list the effective mode requirements');
  if (!Array.isArray(value.excluded_suites) || value.excluded_suites.some(item => !sameKeys(item, ['id', 'reason']) || typeof item.reason !== 'string' || item.reason.length === 0)) {
    problems.push('excluded_suites must carry reasons');
  }
  if (!Array.isArray(value.suites)) return [...problems, 'suites must be a list'];
  const ids = new Set();
  for (const suite of value.suites) {
    if (!sameKeys(suite, suiteKeys)) {
      problems.push('suite keys are invalid');
      continue;
    }
    const definition = suiteDefinitions[suite.id];
    if (definition === undefined) problems.push(`unknown suite ${suite.id}`);
    if (ids.has(suite.id)) problems.push(`duplicate suite ${suite.id}`);
    ids.add(suite.id);
    if (!verdictNames.includes(suite.status)) problems.push(`suite ${suite.id} has an unknown status`);
    if (!Number.isInteger(suite.duration_ms) || suite.duration_ms < 0) problems.push(`suite ${suite.id} duration must be a non-negative integer`);
    if (suite.exit_status !== null && !Number.isInteger(suite.exit_status)) problems.push(`suite ${suite.id} exit status is invalid`);
    if (!Array.isArray(suite.reasons) || suite.reasons.length === 0 || suite.reasons.some(item => typeof item !== 'string')) problems.push(`suite ${suite.id} needs selection reasons`);
    if (!Array.isArray(suite.requires) || suite.requires.some(item => !sameKeys(item, requirementKeys) || !['available', 'unavailable', 'error'].includes(item.state))) {
      problems.push(`suite ${suite.id} requirements are invalid`);
    } else if (definition && suite.requires.some(item => !definition.requires.includes(item.id) && !(definition.lane?.evidenceOnly === true && item.id === 'native-device-acceptance'))) {
      problems.push(`suite ${suite.id} lists a requirement it does not declare`);
    }
    if (Array.isArray(suite.reasons) && suite.reasons.includes(absentReason)) {
      if (!definition || canonicalJson({ ...suite, evidence_refs: [] }) !== canonicalJson(unselectedRecord(suite.id))) problems.push(`suite ${suite.id} is not the placeholder for an unselected required suite`);
      if (!Array.isArray(value.required_suites) || !value.required_suites.includes(suite.id)) problems.push(`suite ${suite.id} is an unselected placeholder outside the required suites`);
    } else if (definition) {
      if (suite.component !== definition.component || suite.tier !== definition.tier || suite.environment !== definition.environment) problems.push(`suite ${suite.id} does not match its registry definition`);
      if (Object.hasOwn(definition, 'command') && !definition.lane && (suite.command === null) !== (definition.command === null)) problems.push(`suite ${suite.id} command does not match its registry definition`);
      if (canonicalJson(suite.depends_on) !== canonicalJson(definition.dependsOn ?? [])) problems.push(`suite ${suite.id} dependencies do not match its registry definition`);
      const requirementIds = Array.isArray(suite.requires) ? canonicalJson(suite.requires.map(item => item?.id)) : null;
      if (requirementIds !== null && requirementIds !== canonicalJson(definition.requires) && !(definition.lane?.evidenceOnly === true && requirementIds === canonicalJson([...definition.requires, 'native-device-acceptance']))) problems.push(`suite ${suite.id} requirements do not match its registry definition`);
    }
    const countsValid = suite.counts === null || (sameKeys(suite.counts, countKeys)
      && countKeys.every(key => suite.counts[key] === null || (Number.isInteger(suite.counts[key]) && suite.counts[key] >= 0)));
    if (!countsValid) {
      problems.push(`suite ${suite.id} counts are invalid`);
    } else if (suite.counts !== null && suite.counts.passed !== null && suite.counts.failed !== null && suite.counts.skipped !== null
      && suite.counts.total !== suite.counts.passed + suite.counts.failed + suite.counts.skipped) {
      problems.push(`suite ${suite.id} counts do not add up`);
    }
    if (suite.status === 'PASS') {
      if (definition?.lane && (definition.lane.evidenceOnly === true || suite.command !== definition.command) && !(Array.isArray(value.external_evidence) && value.external_evidence.some(entry => entry?.suite_id === suite.id))) problems.push(`suite ${suite.id} passed without signed external evidence provenance`);
      if (suite.command === null || suite.exit_status !== 0) problems.push(`suite ${suite.id} passed without a successful command`);
      if (suite.reason !== null) problems.push(`suite ${suite.id} passed with a reason`);
      if (Array.isArray(suite.depends_on) && suite.depends_on.some(id => !value.suites.some(other => other?.id === id && other.status === 'PASS'))) problems.push(`suite ${suite.id} passed before a dependency passed`);
    } else if (typeof suite.reason !== 'string' || suite.reason.length === 0) problems.push(`suite ${suite.id} needs a reason`);
    if (suite.status === 'BLOCKED' && !(Array.isArray(suite.requires) && suite.requires.some(item => item !== null && typeof item === 'object' && item.state === 'unavailable'))) problems.push(`suite ${suite.id} is BLOCKED without an unavailable prerequisite`);
    if (suite.status !== 'FAIL' && suite.diagnostics !== null) problems.push(`suite ${suite.id} carries diagnostics without failing`);
    if (suite.diagnostics !== null && (typeof suite.diagnostics !== 'string' || suite.diagnostics.length > 6000)) problems.push(`suite ${suite.id} diagnostics are invalid`);
    if (!Array.isArray(suite.evidence_refs) || suite.evidence_refs.length > 1 || suite.evidence_refs.some(ref => !sameKeys(ref, ['file', 'sha256']) || !digestPattern.test(ref.sha256))) problems.push(`suite ${suite.id} evidence must be at most one reference with a SHA-256 digest`);
    else if (suite.evidence_refs.some(ref => ref.file !== evidenceFileFor(suite.id))) problems.push(`suite ${suite.id} evidence must name ${evidenceFileFor(suite.id)}`);
    if (typeof suite.environment !== 'string' || typeof suite.component !== 'string' || typeof suite.tier !== 'string') problems.push(`suite ${suite.id} metadata is invalid`);
  }
  if (Array.isArray(value.required_suites)) {
    for (const id of value.required_suites) if (!ids.has(id)) problems.push(`required suite ${id} is absent from the result`);
  }
  const wellFormed = value.suites.filter(suite => sameKeys(suite, suiteKeys));
  if (!sameKeys(value.cost, costKeys) || costKeys.some(key => key !== 'ai_tokens' && !Number.isInteger(value.cost[key]))) problems.push('cost keys are invalid');
  else if (value.cost.ai_tokens !== 'NOT_MEASURED') problems.push('ai tokens must be reported as NOT_MEASURED');
  else if (canonicalJson(value.cost) !== canonicalJson(costSummary(wellFormed))) problems.push('cost does not match the suite records');
  if (Array.isArray(value.environment?.verification) && value.environment.verification.every(item => sameKeys(item, verificationKeys) && verificationStates.includes(item.state))) problems.push(...verificationProblems(value.environment.verification, wellFormed));
  const failing = wellFormed.filter(suite => suite.status !== 'PASS');
  const expectedFailures = failing.map(suite => ({ suite_id: suite.id, status: suite.status, reason: suite.reason }));
  if (canonicalJson(value.failures) !== canonicalJson(expectedFailures)) problems.push('failures must mirror the non-passing suites');
  const verdict = resultVerdict(wellFormed, value.provenance?.stable_during_run === true);
  if (!verdictNames.includes(value.verdict) || value.verdict !== verdict) problems.push('verdict must be the deterministic aggregate of suite statuses, and never PASS for a tree that changed during the run');
  if (value.exit_code !== verdictExitCodes[value.verdict]) problems.push('exit code does not match the verdict');
  if (!sameKeys(value.integrity, ['algorithm', 'scope', 'result_sha256']) || value.integrity.algorithm !== 'sha256') {
    problems.push('integrity block is invalid');
  } else {
    const body = { ...value };
    delete body.integrity;
    if (value.integrity.result_sha256 !== digestText(canonicalJson(body))) problems.push('result integrity digest does not match the content');
  }
  for (const [location, text] of collectStrings(value, 'result', [])) {
    if (containsSecret(text)) problems.push(`unredacted secret-like text at ${location}`);
  }
  return problems;
}

export function assertQualityResult(value) {
  const problems = validateQualityResult(value);
  if (problems.length) throw new Error(`Invalid quality result: ${problems.join('; ')}`);
  return value;
}

export function readQualityResult(file) {
  return assertQualityResult(JSON.parse(readFileSync(file, 'utf8')));
}

function pluralize(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function countsText(counts) {
  if (counts === null) return 'not reported';
  const parts = [`total ${counts.total}`];
  if (counts.passed !== null) parts.push(`passed ${counts.passed}`);
  if (counts.failed !== null) parts.push(`failed ${counts.failed}`);
  if (counts.skipped !== null) parts.push(`skipped ${counts.skipped}`);
  return parts.join(', ');
}

function verificationText(items) {
  return items.map(item => `${item.id} ${item.state}`).join('; ');
}

function costText(cost) {
  return `${cost.selected_suites} selected, ${cost.executed_suites} executed, ${cost.blocked_suites} blocked, ${cost.not_run_suites} not run, ${cost.absent_required_suites} required absent; suite time ${cost.suite_duration_ms} ms (critical ${cost.critical_suite_duration_ms} ms); AI tokens ${cost.ai_tokens}`;
}

function renderFounder(result) {
  const blocking = result.suites.filter(suite => suite.status !== 'PASS');
  const failing = result.suites.filter(suite => suite.status === 'FAIL');
  const critical = blocking.filter(suite => suite.tier === 'critical');
  const prerequisites = [...new Set(result.suites.flatMap(suite => suite.requires.filter(item => item.state !== 'available').map(item => `${item.id}: ${item.detail}${item.remedy ? ` (${item.remedy})` : ''}`)))];
  const stable = result.provenance.stable_during_run === true;
  const fallback = prerequisites[0] ?? (blocking[0] ? `${blocking[0].id}: ${blocking[0].reason}` : stable ? 'none; the selected gates passed' : 'rerun from a working tree that stays unchanged while the suites run');
  const next = failing[0] ? `${failing[0].id} FAIL: ${failing[0].reason}; open the engineering view for its failure summary` : fallback;
  const effective = result.effective_mode === result.mode ? '' : ` (effective ${result.effective_mode})`;
  return [
    `Verdict: ${result.verdict} (exit ${result.exit_code})`,
    `Execution: ${result.execution_id}; commit ${result.provenance.commit_sha.slice(0, 12)}; mode ${result.mode}${effective}`,
    `Release risk: ${result.verdict === 'PASS' ? 'no selected gate is failing or blocked in this run' : blocking.length ? `not releasable from this run; ${pluralize(blocking.length, 'suite')} did not pass` : 'not releasable from this run; no selected suite failed, but the run cannot pass as it stands'}`,
    `Run stability: ${stable ? 'the working tree held still while the suites ran' : `not stable: ${unstableReason}`}`,
    `Failing suites: ${failing.length ? failing.map(suite => `${suite.id} (${suite.reason})`).join('; ') : 'none'}`,
    `Business-critical failures: ${critical.length ? critical.map(suite => `${suite.id} ${suite.status} (${suite.reason})`).join('; ') : 'none'}`,
    `Blocked prerequisites: ${prerequisites.length ? prerequisites.join('; ') : 'none'}`,
    `Evidence authenticity: ${externalSummary(result)}`,
    `Next action: ${next}`,
  ].join('\n');
}

function renderEngineering(result) {
  const failed = result.suites.filter(suite => suite.status === 'FAIL').map(suite => suite.id);
  const lines = [
    `Failed suites: ${failed.length ? failed.join(', ') : 'none'}`,
    `Verdict: ${result.verdict}`,
    `Stable during run: ${result.provenance.stable_during_run}`,
    `Environment verification: ${verificationText(result.environment.verification)}`,
    `Cost: ${costText(result.cost)}`,
  ];
  const components = [...new Set(result.suites.filter(suite => suite.status !== 'PASS').map(suite => suite.component))].sort();
  lines.push(`Affected components: ${components.length ? components.join(', ') : 'none'}`);
  for (const suite of result.suites.filter(item => item.status !== 'PASS')) {
    lines.push(`- ${suite.id} [${suite.status}] ${suite.component}: ${suite.reason}`);
    if (suite.command) lines.push(`  command: ${suite.command}`);
    if (suite.exit_status !== null) lines.push(`  exit status: ${suite.exit_status}`);
    lines.push(`  counts: ${countsText(suite.counts)}`);
    if (suite.diagnostics) lines.push(...suite.diagnostics.split('\n').map(line => `  | ${line}`));
    for (const ref of suite.evidence_refs) lines.push(`  evidence: ${ref.file} sha256 ${ref.sha256}`);
  }
  lines.push(`External evidence: ${externalSummary(result)}`);
  return lines.join('\n');
}

function externalLines(result) {
  return result.external_evidence.map(entry => {
    const approval = entry.approval ? entry.approval.approval_id + ' sha256 ' + entry.approval.sha256 + ' anchor ' + entry.approval.fingerprint : 'none';
    return `External evidence: ${entry.suite_id} package ${entry.evidence_id} issuer ${entry.issuer_id}/${entry.key_id} anchor sha256 ${entry.anchor_fingerprint} package sha256 ${entry.package_sha256} file ${entry.package_file ?? 'not preserved'} artifacts ${entry.artifacts.length} approval ${approval}`;
  });
}

function externalSummary(result) {
  const preserved = result.external_evidence.filter(entry => entry.package_file !== null).length;
  if (result.external_evidence.length === 0) return 'no external evidence was imported in this run';
  return `${result.external_evidence.length} external package(s) recorded for ${result.external_evidence.map(entry => entry.suite_id).join(', ')}; ${preserved} preserved; recorded, not authenticated by this view, so authenticate offline with --verify-package`;
}

function renderEvidence(result) {
  const lines = [
    `Result: schema ${result.schema_version}, ${result.kind}, execution ${result.execution_id}`,
    `Timing: started ${result.started_at}, completed ${result.completed_at}`,
    `Mode: requested ${result.mode}, effective ${result.effective_mode}`,
    `Commit: ${result.provenance.commit_sha}`,
    `Branch: ${result.provenance.branch}; base ${result.provenance.base_sha}`,
    `Worktree clean: ${result.provenance.worktree_clean}; changed files ${result.provenance.changed_files}; diff SHA-256 ${result.provenance.diff_sha256}; stable during run ${result.provenance.stable_during_run}`,
    `Environment: ${result.environment.platform} ${result.environment.arch}, ${result.environment.node}; ${result.environment.execution}; environments ${result.environment.environments_used.join(', ')}`,
    `Registry: digest ${result.registry.digest}; critical inputs ${result.registry.critical_inputs_sha256}; retries ${result.registry.execution_policy.retries}`,
    `Environment verification: ${verificationText(result.environment.verification)}`,
    `Cost: ${costText(result.cost)}`,
    `Required suites: ${result.required_suites.join(', ')}`,
    `Excluded suites: ${result.excluded_suites.map(item => `${item.id} (${item.reason})`).join('; ') || 'none'}`,
    'Suites:',
  ];
  for (const suite of result.suites) {
    lines.push(`- ${suite.id} | ${suite.status} | tier ${suite.tier} | ${suite.duration_ms} ms | ${countsText(suite.counts)} | refs ${suite.evidence_refs.map(ref => `${ref.file} ${ref.sha256}`).join(', ') || 'none'}`);
  }
  for (const suite of result.suites) for (const reason of suite.reasons) if (reason.startsWith('external evidence ')) lines.push(`Provenance: ${suite.id} - ${reason}`);
  lines.push(...externalLines(result));
  lines.push(`Integrity: ${result.integrity.algorithm} ${result.integrity.result_sha256}`);
  lines.push('Validation: passed for this rendering');
  return lines.join('\n');
}

export function renderQualityView(result, view) {
  assertQualityResult(result);
  if (view === 'founder') return renderFounder(result);
  if (view === 'engineering') return renderEngineering(result);
  if (view === 'evidence') return renderEvidence(result);
  throw new Error('Use one view: founder, engineering or evidence.');
}
