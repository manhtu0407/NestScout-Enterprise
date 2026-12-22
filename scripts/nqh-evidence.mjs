import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash, createPublicKey, verify } from 'node:crypto';
import path from 'node:path';
import { root } from './tool-path.mjs';
import { assertEvidenceOutsideRepository, canonicalJson, commitPattern, digestPattern, digestText, evidenceKinds, isInside, readStableFile, regularExternalFile, resolvedLocation, sameKeys, uuidPattern } from './nqh-common.mjs';
import { suiteDefinitions } from './nqh-planner.mjs';
import { containsSecret, redactText } from './nqh-redaction.mjs';
import { evidenceFileFor, readQualityResult, suiteRecord } from './nqh-result.mjs';

export function liveAuthorization(env = process.env, repository = root, now = Date.now()) {
  const file = env.NESTSCOUT_KAEL_LIVE_AUTHORIZATION;
  const remedy = 'Supply the Founder live-provider authorization as an absolute path in NESTSCOUT_KAEL_LIVE_AUTHORIZATION, outside the checkout.';
  if (!file) return { problem: 'live-provider authorization was not supplied to this run', remedy };
  const defect = regularExternalFile(file, 'live-provider authorization', repository);
  if (defect) return { problem: defect, remedy };
  const read = readStableFile(file, evidenceKinds.maxBytes);
  if (read.defect) return { problem: `live-provider authorization ${read.defect}`, remedy };
  let parsed;
  try { parsed = JSON.parse(read.buffer.toString('utf8')); } catch { return { problem: 'live-provider authorization is not valid JSON', remedy }; }
  if (!sameKeys(parsed, ['max_spend_usd_cents', 'issued_at', 'expires_at']) || !Number.isInteger(parsed.max_spend_usd_cents) || parsed.max_spend_usd_cents <= 0 || !(Date.parse(parsed.issued_at) <= now) || !(Date.parse(parsed.expires_at) > now)) return { problem: 'live-provider authorization has no positive spend limit or is expired', remedy };
  return { limit: parsed.max_spend_usd_cents, issuedAt: Date.parse(parsed.issued_at) };
}

const evidenceKeys = ['schema_version', 'kind', 'evidence_id', 'issuer', 'subject', 'execution', 'result', 'approval', 'details', 'artifacts', 'signature'];
const maxArtifacts = 64;
const maxPackageBytes = 256_000_000;
const safeArtifactName = /^(?!\.\.?$)[A-Za-z0-9._-]*[A-Za-z0-9_-]$/;
const approvalKeys = ['schema_version', 'kind', 'approval_id', 'issuer', 'approver', 'status', 'contract', 'journeys', 'subject', 'scope', 'issued_at', 'expires_at', 'signature'];
const anchorKeys = ['id', 'key_id', 'public_key_pem', 'suites', 'environments', 'roles', 'approvers', 'not_before', 'not_after', 'revoked_at'];
const reservedArtifactNames = new Set(['evidence.json', 'approval.json']);

function parseAnchor(item) {
  if (!sameKeys(item, anchorKeys)) return null;
  const text = ['id', 'key_id', 'public_key_pem'].every(key => typeof item[key] === 'string' && item[key] !== '');
  const lists = ['suites', 'environments', 'roles', 'approvers'].every(key => Array.isArray(item[key]) && item[key].every(value => typeof value === 'string'));
  const notBefore = Date.parse(item.not_before);
  const notAfter = Date.parse(item.not_after);
  const revoked = item.revoked_at === null ? null : Date.parse(item.revoked_at);
  if (!text || !lists || !Number.isFinite(notBefore) || !Number.isFinite(notAfter) || notBefore > notAfter || (revoked !== null && !Number.isFinite(revoked)) || item.roles.some(role => !['evidence', 'approval'].includes(role))) return null;
  let key;
  try { key = createPublicKey(item.public_key_pem); } catch { return null; }
  if (key.asymmetricKeyType !== 'ed25519') return null;
  return { ...item, key, notBefore, notAfter, revoked, fingerprint: createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex') };
}

function readTrustAnchors(file, repository) {
  const defect = regularExternalFile(file, 'trust anchor file', repository);
  if (defect) return { problems: [defect] };
  const read = readStableFile(file, evidenceKinds.maxBytes);
  if (read.defect) return { problems: [`trust anchor file ${read.defect}`] };
  let parsed;
  try { parsed = JSON.parse(read.buffer.toString('utf8')); } catch { return { problems: ['trust anchor file is not valid JSON'] }; }
  if (!sameKeys(parsed, ['schema_version', 'issuers']) || parsed.schema_version !== 2 || !Array.isArray(parsed.issuers)) return { problems: ['trust anchor file has an invalid shape'] };
  const issuers = parsed.issuers.map(parseAnchor);
  if (issuers.some(item => item === null)) return { problems: ['trust anchor file lists an invalid issuer entry'] };
  if (new Set(issuers.map(item => `${item.id}\u0000${item.key_id}`)).size !== issuers.length || new Set(issuers.map(item => item.fingerprint)).size !== issuers.length) return { problems: ['trust anchor file lists an issuer, key or fingerprint twice'] };
  return { issuers, problems: [] };
}

function resolveSigner(anchors, reference, { role, suiteId, environment, at, now }) {
  const signer = anchors.find(item => item.id === reference.id && item.key_id === reference.key_id);
  if (!signer) return { problem: 'issuer is not a trust anchor' };
  if (!signer.roles.includes(role)) return { problem: `issuer is not authorized for the ${role} role` };
  if (!signer.suites.includes(suiteId) || !signer.environments.includes(environment)) return { problem: 'issuer is not authorized for this suite and environment' };
  if (at < signer.notBefore || at > signer.notAfter || (now !== undefined && now > signer.notAfter)) return { problem: 'issuer key is outside its validity window' };
  if (signer.revoked !== null) return { problem: 'issuer key is revoked' };
  return { signer };
}

function signatureVerifies(body, signature, signer) {
  try {
    return verify(null, Buffer.from(canonicalJson(body)), signer.key, Buffer.from(signature.value, 'base64'));
  } catch { return false; }
}

const issuerShape = value => sameKeys(value, ['id', 'key_id']) && Object.values(value).every(item => typeof item === 'string' && item !== '');
const signatureShape = value => sameKeys(value, ['algorithm', 'value']) && value.algorithm === 'ed25519' && typeof value.value === 'string';
const subjectShape = value => sameKeys(value, ['suite_id', 'environment', 'commit_sha', 'diff_sha256']) && commitPattern.test(value.commit_sha) && digestPattern.test(value.diff_sha256);

function laneDetailsProblems(lane, details) {
  if (!lane) return [];
  if (lane.details === 'product') {
    const valid = sameKeys(details, ['contract_sha256', 'contract_version', 'journeys']) && digestPattern.test(details.contract_sha256) && typeof details.contract_version === 'string' && details.contract_version !== '' && Array.isArray(details.journeys) && details.journeys.length > 0
      && details.journeys.every(item => sameKeys(item, ['id', 'result']) && typeof item.id === 'string' && ['PASS', 'FAIL'].includes(item.result));
    return valid ? [] : ['product details must name the contract digest and every journey result'];
  }
  if (lane.details === 'native') {
    const valid = sameKeys(details, ['device']) && sameKeys(details.device, ['kind', 'name', 'os']) && ['simulator', 'device'].includes(details.device.kind) && ['name', 'os'].every(key => typeof details.device[key] === 'string' && details.device[key] !== '');
    return valid ? [] : ['native details must identify the simulator or device and its operating system'];
  }
  if (lane.details === 'kael') {
    const valid = sameKeys(details, ['corpus_sha256', 'scenarios_total', 'scenarios_passed', 'spend_usd_cents']) && digestPattern.test(details.corpus_sha256) && ['scenarios_total', 'scenarios_passed', 'spend_usd_cents'].every(key => Number.isInteger(details[key]) && details[key] >= 0) && details.scenarios_passed <= details.scenarios_total && details.scenarios_total > 0;
    return valid ? [] : ['kael details must name the corpus digest, scenario counts and spend'];
  }
  return [];
}

function laneArtifactProblems(lane, artifacts) {
  if (!lane) return [];
  const names = new Set(artifacts.map(item => item.name));
  const problems = (lane.artifacts ?? []).filter(name => !names.has(name)).map(name => `required artifact ${name} is missing from the package`);
  if (lane.screenshots && !artifacts.some(item => /^screenshot-[A-Za-z0-9._-]+\.png$/.test(item.name))) problems.push('at least one screenshot-*.png artifact is required');
  return problems;
}

function externalShapeProblems(pkg) {
  const problems = [];
  if (!sameKeys(pkg, evidenceKeys)) return ['evidence package does not have exactly the required fields'];
  if (pkg.schema_version !== evidenceKinds.schema || pkg.kind !== evidenceKinds.kind) problems.push('evidence schema version or kind is not supported');
  if (typeof pkg.evidence_id !== 'string' || !uuidPattern.test(pkg.evidence_id)) problems.push('evidence id must be a UUID');
  if (!issuerShape(pkg.issuer)) problems.push('issuer identity is invalid');
  if (!subjectShape(pkg.subject)) problems.push('subject binding is invalid');
  if (!sameKeys(pkg.execution, ['started_at', 'completed_at', 'command', 'exit_status', 'runtime']) || !sameKeys(pkg.execution.runtime, ['tool', 'version'])) problems.push('execution metadata is invalid');
  else if (typeof pkg.execution.command !== 'string' || pkg.execution.command === '' || !Number.isInteger(pkg.execution.exit_status) || Object.values(pkg.execution.runtime).some(item => typeof item !== 'string' || item === '')) problems.push('execution command, exit status or runtime is invalid');
  if (!['PASS', 'FAIL'].includes(pkg.result)) problems.push('result must be PASS or FAIL');
  else if (pkg.execution?.exit_status !== undefined && (pkg.result === 'PASS') !== (pkg.execution.exit_status === 0)) problems.push('result does not agree with the exit status');
  if (pkg.approval !== null && (!sameKeys(pkg.approval, ['approval_id', 'approval_sha256']) || !uuidPattern.test(pkg.approval.approval_id) || !digestPattern.test(pkg.approval.approval_sha256))) problems.push('approval reference is invalid');
  if (pkg.details === null || typeof pkg.details !== 'object' || Array.isArray(pkg.details)) problems.push('details must be an object');
  if (!Array.isArray(pkg.artifacts) || pkg.artifacts.some(item => !sameKeys(item, ['name', 'sha256', 'bytes']) || !safeArtifactName.test(item.name) || reservedArtifactNames.has(item.name.toLowerCase()) || !digestPattern.test(item.sha256) || !Number.isInteger(item.bytes) || item.bytes < 0)
    || new Set((pkg.artifacts ?? []).map(item => item?.name.toLowerCase())).size !== pkg.artifacts.length
    || pkg.artifacts.length > maxArtifacts || pkg.artifacts.reduce((total, item) => total + item.bytes, 0) > maxPackageBytes) problems.push('artifact list is invalid');
  if (!signatureShape(pkg.signature)) problems.push('signature must be ed25519');
  return problems;
}

function approvalShapeProblems(doc) {
  if (!sameKeys(doc, approvalKeys)) return ['approval does not have exactly the required fields'];
  const problems = [];
  if (doc.schema_version !== evidenceKinds.schema || doc.kind !== evidenceKinds.approvalKind) problems.push('approval schema version or kind is not supported');
  if (typeof doc.approval_id !== 'string' || !uuidPattern.test(doc.approval_id)) problems.push('approval id must be a UUID');
  if (!issuerShape(doc.issuer)) problems.push('approval issuer is invalid');
  if (typeof doc.approver !== 'string' || doc.approver === '' || typeof doc.scope !== 'string' || doc.scope === '') problems.push('approver and scope are required');
  if (doc.status !== 'APPROVED') problems.push('approval status is not APPROVED');
  if (!sameKeys(doc.contract, ['sha256', 'version']) || !digestPattern.test(doc.contract.sha256) || typeof doc.contract.version !== 'string' || doc.contract.version === '') problems.push('approval contract binding is invalid');
  if (!Array.isArray(doc.journeys) || doc.journeys.length === 0 || doc.journeys.some(item => typeof item !== 'string' || item === '')) problems.push('approval must name the required journeys');
  if (!subjectShape(doc.subject)) problems.push('approval subject binding is invalid');
  if (!Number.isFinite(Date.parse(doc.issued_at)) || !Number.isFinite(Date.parse(doc.expires_at)) || Date.parse(doc.issued_at) > Date.parse(doc.expires_at)) problems.push('approval validity window is invalid');
  if (!signatureShape(doc.signature)) problems.push('approval signature must be ed25519');
  return problems;
}

function verifyApprovalDocument(file, { anchors, candidate, suiteId, environment, at, now, repository, scope, startedAt }) {
  const defect = regularExternalFile(file, 'approval file', repository);
  if (defect) return { problems: [defect] };
  const read = readStableFile(file, evidenceKinds.maxBytes);
  if (read.defect) return { problems: [`approval file ${read.defect}`] };
  const { buffer } = read;
  let doc;
  try { doc = JSON.parse(buffer.toString('utf8')); } catch { return { problems: ['approval file is not valid JSON'] }; }
  const shape = approvalShapeProblems(doc);
  if (shape.length) return { problems: shape };
  const resolved = resolveSigner(anchors, doc.issuer, { role: 'approval', suiteId: doc.subject.suite_id, environment: doc.subject.environment, at, now });
  if (resolved.problem) return { problems: [`approval ${resolved.problem}`] };
  const { signature, ...body } = doc;
  if (!signatureVerifies(body, signature, resolved.signer)) return { problems: ['approval signature does not verify against the trusted issuer key'] };
  const problems = [];
  if (!resolved.signer.approvers.includes(doc.approver)) problems.push('approver is not authorized by the trust anchor');
  if (doc.subject.suite_id !== suiteId || doc.subject.environment !== environment) problems.push('approval is for a different suite or environment');
  if (scope !== undefined && doc.scope !== scope) problems.push('approval scope is not the scope this lane accepts');
  if (doc.subject.commit_sha !== candidate?.commit_sha || doc.subject.diff_sha256 !== candidate?.diff_sha256) problems.push('approval is bound to a different candidate commit or diff');
  if (at < Date.parse(doc.issued_at) || at > Date.parse(doc.expires_at)) problems.push('approval is outside its validity window');
  if (startedAt < Date.parse(doc.issued_at)) problems.push('approval was issued after the execution started');
  if (problems.length) return { problems };
  return { problems: [], doc, buffer, sha256: createHash('sha256').update(buffer).digest('hex'), fingerprint: resolved.signer.fingerprint };
}

export function verifyExternalEvidence(file, options) {
  const { suiteId, environment, candidate, anchorsFile, lane = null, approvalFile, registryCommand = null, now = Date.now(), repository = root, spendLimitCents } = options;
  const fail = problems => ({ ok: false, problems: problems.map(item => redactText(item)), package: null });
  const defect = regularExternalFile(file, 'evidence package', repository);
  if (defect) return fail([defect]);
  const read = readStableFile(file, evidenceKinds.maxBytes);
  if (read.defect) return fail([`evidence package ${read.defect}`]);
  const { buffer } = read;
  let pkg;
  try { pkg = JSON.parse(buffer.toString('utf8')); } catch { return fail(['evidence package is not valid JSON']); }
  const shape = externalShapeProblems(pkg);
  if (shape.length) return fail(shape);
  const anchors = readTrustAnchors(anchorsFile, repository);
  if (anchors.problems.length) return fail(anchors.problems);
  const completed = Date.parse(pkg.execution.completed_at);
  const started = Date.parse(pkg.execution.started_at);
  if (!Number.isFinite(started) || !Number.isFinite(completed) || started > completed) return fail(['execution timestamps are invalid']);
  const resolved = resolveSigner(anchors.issuers, pkg.issuer, { role: 'evidence', suiteId: pkg.subject.suite_id, environment: pkg.subject.environment, at: completed, now });
  if (resolved.problem) return fail([resolved.problem]);
  const { signature, ...body } = pkg;
  if (!signatureVerifies(body, signature, resolved.signer)) return fail(['signature does not verify against the trusted issuer key']);
  const problems = [];
  if (pkg.subject.suite_id !== suiteId) problems.push('evidence is for a different suite');
  if (pkg.subject.environment !== environment) problems.push('evidence is for a different environment');
  if (pkg.subject.commit_sha !== candidate?.commit_sha || pkg.subject.diff_sha256 !== candidate?.diff_sha256) problems.push('evidence is bound to a different candidate commit or diff');
  if (completed > now + evidenceKinds.skewMs) problems.push('evidence completes in the future');
  else if (now - completed > evidenceKinds.maxAgeMs) problems.push('evidence is stale');
  if (registryCommand !== null && pkg.execution.command !== registryCommand) problems.push('evidence command is not the registry command for this suite');
  problems.push(...laneDetailsProblems(lane, pkg.details), ...laneArtifactProblems(lane, pkg.artifacts));
  if (lane?.acceptedCommands && !lane.acceptedCommands.includes(pkg.execution.command)) problems.push('evidence command is not an accepted command for this lane');
  if (lane?.spend && pkg.result === 'PASS' && pkg.details?.scenarios_passed !== pkg.details?.scenarios_total) problems.push('a passing live evaluation must pass every scenario');
  if (lane?.spend && Number.isInteger(pkg.details?.spend_usd_cents) && (!Number.isInteger(spendLimitCents) || pkg.details.spend_usd_cents > spendLimitCents)) problems.push('recorded spend exceeds the authorized limit or no authorization was supplied');
  const directory = path.dirname(file);
  const files = [];
  if (approvalFile !== undefined && lane?.approval === false) problems.push('this lane does not take an approval file');
  for (const artifact of pkg.artifacts) {
    const location = path.join(directory, artifact.name);
    let stats;
    try { stats = lstatSync(location); } catch { problems.push(`artifact ${artifact.name} is missing`); continue; }
    if (stats.isSymbolicLink() || !stats.isFile()) { problems.push(`artifact ${artifact.name} is not a regular file`); continue; }
    if (stats.size > evidenceKinds.maxArtifactBytes || artifact.bytes > evidenceKinds.maxArtifactBytes) { problems.push(`artifact ${artifact.name} is larger than ${evidenceKinds.maxArtifactBytes} bytes`); continue; }
    const read = readStableFile(location, evidenceKinds.maxArtifactBytes);
    if (read.defect) { problems.push(`artifact ${artifact.name} ${read.defect}`); continue; }
    const bytes = read.buffer;
    if (bytes.length !== artifact.bytes || createHash('sha256').update(bytes).digest('hex') !== artifact.sha256) problems.push(`artifact ${artifact.name} does not match its recorded hash`);
    else files.push({ name: artifact.name, buffer: bytes });
  }
  let approval = null;
  if (lane?.approval) {
    if (pkg.approval === null) problems.push('this lane requires an approval binding');
    else {
      approval = verifyApprovalDocument(approvalFile, { anchors: anchors.issuers, candidate, suiteId, environment, at: completed, now, repository, scope: lane.approvalScope, startedAt: started });
      if (approval.problems.length === 0 && (approval.fingerprint === resolved.signer.fingerprint || approval.doc.issuer.id === pkg.issuer.id)) approval = { problems: ['approval was signed by the evidence issuer; the approver must be a different key'] };
      if (approval.problems.length) { problems.push(...approval.problems); approval = null; }
      else {
        if (approval.doc.approval_id !== pkg.approval.approval_id || approval.sha256 !== pkg.approval.approval_sha256) problems.push('approval binding does not match the supplied approval document');
        if (pkg.details?.contract_sha256 !== approval.doc.contract.sha256 || pkg.details?.contract_version !== approval.doc.contract.version) problems.push('evidence was produced against a different contract than the approval names');
        const results = new Map((pkg.details?.journeys ?? []).map(item => [item.id, item.result]));
        const missing = approval.doc.journeys.filter(id => !results.has(id) || (pkg.result === 'PASS' && results.get(id) !== 'PASS'));
        if (missing.length) problems.push(`required journeys are missing or not passing: ${missing.join(', ')}`);
      }
    }
  } else if (pkg.approval !== null) problems.push('this lane does not take an approval binding');
  if (problems.length) return fail(problems);
  return { ok: true, problems: [], package: pkg, buffer, files, package_sha256: createHash('sha256').update(buffer).digest('hex'), fingerprint: resolved.signer.fingerprint, approval };
}

function externalProvenance(result) {
  return `external evidence ${result.package.evidence_id} issuer ${result.package.issuer.id} key ${result.package.issuer.key_id} package sha256 ${result.package_sha256}; signature verified against a trust anchor, candidate bound`;
}

function preserveExternal(verified, suiteId, preserve) {
  if (!preserve) return { package_file: null, approval_file: null };
  const target = path.join(path.resolve(preserve.directory), preserve.executionId, 'external', suiteId);
  mkdirSync(target, { recursive: true });
  writeFileSync(path.join(target, 'evidence.json'), verified.buffer);
  for (const item of verified.files) writeFileSync(path.join(target, item.name), item.buffer);
  if (verified.approval) writeFileSync(path.join(target, 'approval.json'), verified.approval.buffer);
  return { package_file: `external/${suiteId}/evidence.json`, approval_file: verified.approval ? `external/${suiteId}/approval.json` : null };
}

export function approvalReuse(ledgerDirectory, approvalId, evidenceId, repository) {
  if (!ledgerDirectory) return null;
  if (!path.isAbsolute(ledgerDirectory) || isInside(path.resolve(ledgerDirectory), repository)) return 'approval ledger must be an absolute directory outside the checkout';
  const checkout = realpathSync.native(repository);
  if (isInside(resolvedLocation(ledgerDirectory), checkout)) return 'approval ledger must be an absolute directory outside the checkout';
  mkdirSync(ledgerDirectory, { recursive: true });
  if (lstatSync(ledgerDirectory).isSymbolicLink() || !lstatSync(ledgerDirectory).isDirectory()) return 'approval ledger is not a directory';
  if (isInside(realpathSync.native(ledgerDirectory), checkout)) return 'approval ledger must be an absolute directory outside the checkout';
  const entry = path.join(ledgerDirectory, approvalId);
  try {
    writeFileSync(entry, evidenceId, { flag: 'wx' });
    return null;
  } catch (error) {
    if (error.code !== 'EEXIST') return `approval ledger could not be written (${error.code ?? 'error'})`;
  }
  let holder;
  try { holder = readFileSync(entry, 'utf8'); } catch { return 'approval ledger entry is unreadable'; }
  return holder === evidenceId ? null : `approval was already used by evidence ${redactText(holder.slice(0, 64))}`;
}

function externalEntry(suiteId, verified, files, limit) {
  const { package: pkg } = verified;
  return {
    suite_id: suiteId,
    evidence_id: pkg.evidence_id,
    issuer_id: pkg.issuer.id,
    key_id: pkg.issuer.key_id,
    anchor_fingerprint: verified.fingerprint,
    package_sha256: verified.package_sha256,
    package_file: files.package_file,
    approval: verified.approval ? { approval_id: verified.approval.doc.approval_id, issuer_id: verified.approval.doc.issuer.id, key_id: verified.approval.doc.issuer.key_id, fingerprint: verified.approval.fingerprint, sha256: verified.approval.sha256, file: files.approval_file } : null,
    artifacts: pkg.artifacts,
    subject: { environment: pkg.subject.environment, commit_sha: pkg.subject.commit_sha, diff_sha256: pkg.subject.diff_sha256 },
    completed_at: pkg.execution.completed_at,
    authorization_limit_cents: limit ?? null,
  };
}

export function unprobed(suite, why) {
  return (suite.requires ?? []).map(id => ({ id, state: 'unavailable', detail: `not probed: ${why}`, remedy: null }));
}

export function externalSuite(suite, context, file) {
  const requires = (suite.requires ?? []).map(id => ({ id, state: 'available', detail: 'not probed locally: signed external evidence supplies this lane', remedy: null }));
  const authorization = suite.lane.spend ? liveAuthorization(context.env, context.repository ?? root) : null;
  if (authorization?.problem) {
    const blockedRequires = requires.map(item => ({ ...item, state: 'unavailable', detail: authorization.problem, remedy: authorization.remedy }));
    return suiteRecord(suite, blockedRequires, 'BLOCKED', `prerequisite unavailable: ${blockedRequires.map(item => `${item.id}: ${item.detail}`).join('; ')}`);
  }
  const verified = verifyExternalEvidence(file, { suiteId: suite.id, environment: suite.environment, candidate: context.candidate, anchorsFile: context.env.NESTSCOUT_TRUST_ANCHORS, lane: suite.lane, approvalFile: suite.lane.approval ? context.env.NESTSCOUT_PRODUCT_APPROVAL : undefined, registryCommand: suite.lane.evidenceOnly ? null : suite.registryCommand ?? null, spendLimitCents: authorization?.limit });
  const rejected = problems => suiteRecord({ ...suite, command: null }, requires, 'FAIL', `external evidence rejected: ${problems.join('; ')}`, { diagnostics: null });
  if (!verified.ok) return rejected(verified.problems);
  const { package: pkg } = verified;
  if (authorization && Date.parse(pkg.execution.started_at) < authorization.issuedAt) return rejected(['live-provider authorization was issued after the paid run started']);
  if (verified.approval) {
    const reused = approvalReuse(context.env.NESTSCOUT_APPROVAL_LEDGER, verified.approval.doc.approval_id, pkg.evidence_id, context.repository ?? root);
    if (reused) return rejected([reused]);
  }
  const preserved = preserveExternal(verified, suite.id, context.preserve);
  (context.observed.externalEvidence ??= []).push(externalEntry(suite.id, verified, preserved, authorization?.limit));
  const { execution } = pkg;
  const run = { duration_ms: Math.max(0, Date.parse(execution.completed_at) - Date.parse(execution.started_at)), exit_status: execution.exit_status, diagnostics: null };
  return suiteRecord({ ...suite, command: redactText(execution.command), reasons: [...suite.reasons, externalProvenance(verified)] }, requires, pkg.result, pkg.result === 'PASS' ? null : `external evidence reports exit status ${execution.exit_status}`, run);
}

function assertRedactedFields(value) {
  if (typeof value === 'string') {
    if (containsSecret(value)) throw new Error('Suite evidence still contains secret-like text after redaction.');
    return;
  }
  if (Array.isArray(value)) value.forEach(assertRedactedFields);
  else if (value !== null && typeof value === 'object') Object.values(value).forEach(assertRedactedFields);
}

export function writeSuiteEvidence(directory, executionId, records, repository = root) {
  const target = path.resolve(directory, executionId);
  assertEvidenceOutsideRepository(target, repository);
  if (records.some(record => !/^[a-z0-9-]+$/.test(record.id))) throw new Error('Suite id cannot name an evidence file.');
  records.forEach(record => assertRedactedFields(record));
  mkdirSync(path.join(target, 'suites'), { recursive: true });
  for (const record of records) {
    const file = evidenceFileFor(record.id);
    const text = `${JSON.stringify(record, null, 2)}\n`;
    writeFileSync(path.join(target, file), text);
    record.evidence_refs = [{ file, sha256: digestText(text) }];
  }
  return target;
}

export function verifySuiteEvidence(evidenceRoot, result) {
  const directory = path.join(evidenceRoot, result.execution_id);
  const problems = [];
  for (const suite of result.suites) {
    if (suite.evidence_refs.length === 0) problems.push(`suite ${suite.id} has no evidence reference`);
    for (const ref of suite.evidence_refs) {
      let text;
      try {
        text = readFileSync(path.join(directory, ref.file), 'utf8');
      } catch {
        problems.push(`suite ${suite.id} evidence file is missing`);
        continue;
      }
      if (digestText(text) !== ref.sha256) {
        problems.push(`suite ${suite.id} evidence digest does not match its file`);
        continue;
      }
      let recorded;
      try {
        recorded = JSON.parse(text);
      } catch {
        problems.push(`suite ${suite.id} evidence is not JSON`);
        continue;
      }
      if (canonicalJson(recorded) !== canonicalJson({ ...suite, evidence_refs: [] })) problems.push(`suite ${suite.id} evidence does not match the sealed record`);
    }
  }
  return problems;
}

export function verifyEvidencePackage(resultFile, evidenceRoot, anchorsFile, repository = root) {
  let result;
  try { result = readQualityResult(resultFile); } catch (error) { return [error.message]; }
  const problems = [...verifySuiteEvidence(evidenceRoot, result)];
  const directory = path.join(evidenceRoot, result.execution_id);
  const candidate = { commit_sha: result.provenance.commit_sha, diff_sha256: result.provenance.diff_sha256 };
  for (const entry of result.external_evidence) {
    const definition = suiteDefinitions[entry.suite_id];
    const suite = result.suites.find(item => item.id === entry.suite_id);
    const label = entry.suite_id;
    if (entry.package_file === null) { problems.push(`${label}: the signed package was not preserved in the evidence directory`); continue; }
    const file = path.join(directory, entry.package_file);
    const approvalFile = entry.approval?.file ? path.join(directory, entry.approval.file) : undefined;
    if (!isInside(path.resolve(file), directory) || (approvalFile && !isInside(path.resolve(approvalFile), directory))) { problems.push(`${label}: a preserved file escapes the evidence directory`); continue; }
    const verified = verifyExternalEvidence(file, { suiteId: entry.suite_id, environment: definition.environment, candidate, anchorsFile, lane: definition.lane, approvalFile, registryCommand: definition.lane.evidenceOnly ? null : definition.command ?? null, now: Date.parse(result.completed_at), repository, spendLimitCents: entry.authorization_limit_cents ?? undefined });
    if (!verified.ok) { problems.push(...verified.problems.map(item => `${label}: ${item}`)); continue; }
    const rebuilt = externalEntry(entry.suite_id, verified, { package_file: entry.package_file, approval_file: entry.approval?.file ?? null }, entry.authorization_limit_cents);
    if (canonicalJson(rebuilt) !== canonicalJson(entry)) problems.push(`${label}: the recorded evidence entry does not match the verified package, signer, trust anchor, approval or artifacts`);
    if (suite?.status !== verified.package.result || suite.exit_status !== verified.package.execution.exit_status || suite.command !== redactText(verified.package.execution.command)) problems.push(`${label}: the suite record does not match the signed package`);
  }
  for (const suite of result.suites) {
    const definition = suiteDefinitions[suite.id];
    if (definition?.lane && suite.status === 'PASS' && (definition.lane.evidenceOnly === true || suite.command !== definition.command) && !result.external_evidence.some(entry => entry.suite_id === suite.id)) problems.push(`${suite.id}: PASS without external evidence`);
  }
  return problems;
}
