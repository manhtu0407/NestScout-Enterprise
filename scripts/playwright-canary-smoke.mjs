import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomUUID, sign, verify as verifySignature } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { crc32, inflateSync } from 'node:zlib';
import { root } from './tool-path.mjs';
import { canary, canaryDatabaseQuery } from './canary-environment.mjs';
import { git } from './repository-files.mjs';
import { validateOriginUrls } from './verify-repository.mjs';
import { hostedTargets } from '../apps/mobile/src/lib/environment-targets.ts';
import { assertPreviewPortAvailable, previewPort } from './preview-web.mjs';
import { testAccounts } from './local-test-accounts.mjs';
import { allowedBrowserOrigins, assertAppUrl, browserChannel, browserLaunchArgs, canarySecrets, guardContext, isAllowedRequest, playwrightEnvironment, previewOrigin, verifyPreviewBackend } from './playwright-guard.mjs';

export const smokeModes = Object.freeze(['guest', 'authenticated']);
const defaultPort = 8095;
const cache = path.join(root, '.cache', 'playwright');
export const productionProbe = new URL('/auth/v1/health', hostedTargets.production.origin).href;

export const canonical = value => JSON.stringify(value, function (_key, item) {
  return item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item;
});
export const digest = value => createHash('sha256').update(value).digest('hex');
const objectDigest = value => digest(canonical(value));
const requireValue = (condition, reason) => { if (!condition) throw new Error(reason); };
const exact = (value, keys, label) => requireValue(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join() === [...keys].sort().join(), `Invalid ${label} fields.`);
const same = (left, right) => canonical(left) === canonical(right);
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const shaPattern = /^[a-f0-9]{64}$/;
const states = ['FAIL', 'BLOCKED', 'STALE', 'NOT_RUN', 'PASS'];
export function inspectScreenshot(bytes) {
  requireValue(bytes.length > 64 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), 'Invalid screenshot PNG signature.');
  let cursor = 8;
  let header;
  let ended = false;
  let closedData = false;
  const compressed = [];
  while (cursor < bytes.length) {
    requireValue(cursor + 12 <= bytes.length && !ended, 'Invalid screenshot PNG chunk bounds.');
    const length = bytes.readUInt32BE(cursor);
    const type = bytes.subarray(cursor + 4, cursor + 8).toString('ascii');
    const end = cursor + 8 + length;
    requireValue(end + 4 <= bytes.length && crc32(bytes.subarray(cursor + 4, end)) === bytes.readUInt32BE(end), 'Invalid screenshot PNG CRC or chunk size.');
    const payload = bytes.subarray(cursor + 8, end);
    if (!header) {
      requireValue(type === 'IHDR' && length === 13, 'Invalid screenshot PNG header.');
      const width = payload.readUInt32BE(0);
      const height = payload.readUInt32BE(4);
      requireValue(width > 0 && height > 0 && width <= 4096 && height <= 8192 && width * height <= 16 * 1024 * 1024 && payload[8] === 8 && [2, 6].includes(payload[9]) && payload[10] === 0 && payload[11] === 0 && payload[12] === 0, 'Unsupported screenshot PNG dimensions or encoding.');
      header = { width, height, channels: payload[9] === 6 ? 4 : 3 };
    } else if (type === 'IDAT') {
      requireValue(!closedData && length > 0, 'Invalid screenshot PNG data order.');
      compressed.push(payload);
    } else if (type === 'IEND') {
      requireValue(length === 0 && compressed.length > 0, 'Invalid screenshot PNG end.');
      ended = true;
    } else {
      requireValue(['sRGB', 'gAMA', 'cHRM', 'pHYs'].includes(type), 'Unsupported screenshot PNG metadata.');
      if (compressed.length) closedData = true;
    }
    cursor = end + 4;
  }
  requireValue(ended && cursor === bytes.length, 'Incomplete screenshot PNG.');
  const stride = header.width * header.channels + 1;
  const expectedSize = stride * header.height;
  const input = Buffer.concat(compressed);
  const decoded = inflateSync(input, { maxOutputLength: expectedSize, info: true });
  requireValue(decoded.buffer.length === expectedSize && decoded.engine.bytesWritten === input.length, 'Invalid screenshot PNG compressed pixels.');
  for (let row = 0; row < header.height; row++) requireValue(decoded.buffer[row * stride] <= 4, 'Invalid screenshot PNG filter.');
  return header;
}
export function aggregateVerification(results) {
  requireValue(Array.isArray(results) && results.length > 0 && results.every(result => states.includes(result)), 'Invalid or empty verdict set.');
  return states.find(state => results.includes(state));
}

const cleanupVerification = cleanup => ['CLOSED', 'NONE_STARTED'].includes(cleanup.browser) && cleanup.preview === 'STOPPED_AND_PORT_RELEASED'
  && Array.isArray(cleanup.ownedRuns) && Array.isArray(cleanup.absenceProofs)
  && (cleanup.syntheticAccounts === 'NONE_CREATED' ? cleanup.ownedRuns.length === 0 : cleanup.syntheticAccounts === 'REMOVED_AND_VERIFIED' && cleanup.ownedRuns.length > 0)
  && cleanup.ownedRuns.every(run => uuidPattern.test(run) && cleanup.absenceProofs.some(proof => proof.run === run && proof.alreadyAbsent === true && proof.source === 'lifecycle-cleanup-readback' && Array.isArray(proof.accounts) && proof.accounts.every(account => account.present === false))) ? 'PASS' : 'FAIL';

export function safeEvidencePath(directory, relative) {
  requireValue(typeof relative === 'string' && /^[a-zA-Z0-9._/-]+$/.test(relative) && !relative.startsWith('/') && relative.split('/').every(part => part && part !== '.' && part !== '..'), 'Unsafe artifact path.');
  const base = realpathSync(directory);
  let current = base;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    requireValue(!lstatSync(current).isSymbolicLink(), 'Linked artifact path.');
  }
  requireValue(lstatSync(current).isFile() && path.relative(base, realpathSync(current)) === relative.split('/').join(path.sep), 'Artifact escapes evidence directory.');
  return current;
}

export function externalDirectory(value, { create = false, repository = root } = {}) {
  requireValue(typeof value === 'string' && path.isAbsolute(value), 'Evidence and approval paths must be absolute.');
  const resolved = path.resolve(value);
  let current = path.parse(resolved).root;
  for (const part of resolved.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (existsSync(current)) requireValue(!lstatSync(current).isSymbolicLink(), 'External paths cannot contain links.');
    else if (create) mkdirSync(current);
    else throw new Error('External path is missing.');
  }
  const relative = path.relative(realpathSync(repository), realpathSync(resolved));
  requireValue(relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative), 'Durable evidence and authority must be outside the worktree.');
  return resolved;
}

function readJson(file) {
  const stat = lstatSync(file);
  requireValue(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= 4 * 1024 * 1024, 'Invalid metadata file.');
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function readVerificationRuntime(file) {
  externalDirectory(path.dirname(file));
  const runtime = readJson(file);
  exact(runtime, ['project', 'origin', 'migrationsDigest', 'migrations', 'latest', 'source', 'scope'], 'runtime');
  requireValue(runtime.project === canary.ref && runtime.origin === canary.origin && shaPattern.test(runtime.migrationsDigest)
    && Number.isSafeInteger(runtime.migrations) && runtime.migrations > 0 && /^[0-9]{14}$/.test(runtime.latest)
    && runtime.source === 'canary-read-only-migration-catalog' && runtime.scope === 'Auth and existing account/role UI; no Kael or finance deployment parity claim', 'Invalid Canary runtime observation.');
  return runtime;
}

export function validateContract(contract, approval) {
  exact(contract, ['schema_version', 'mission_id', 'scope', 'required_environment', 'independent_verification', 'cleanup_required', 'release_authorization', 'requirements', 'scenarios'], 'contract');
  requireValue(contract.schema_version === 1 && contract.scope === 'product-acceptance' && /^[a-z0-9-]+$/.test(contract.mission_id), 'Unsupported contract schema or scope.');
  requireValue(contract.required_environment === 'hosted-canary' && contract.independent_verification === 'required' && contract.cleanup_required === true && contract.release_authorization === 'NOT_GRANTED', 'Contract authority downgrade.');
  requireValue(approval.schema_version === 1 && approval.mission_id === contract.mission_id && shaPattern.test(approval.contract_sha256) && approval.source && approval.package_sha256, 'Missing external approval source.');
  requireValue(objectDigest(contract) === approval.contract_sha256, 'Contract differs from independently supplied approval digest.');
  requireValue(Array.isArray(contract.scenarios) && contract.scenarios.length > 0 && contract.scenarios.some(item => item.required === true), 'Empty required scenario set.');
  const ids = new Set();
  for (const scenario of contract.scenarios) {
    exact(scenario, ['id', 'required', 'actor', 'surface', 'environment', 'prerequisites', 'actions', 'assertions', 'evidence', 'forbidden_substitutions'], 'scenario');
    requireValue(typeof scenario.id === 'string' && !ids.has(scenario.id) && scenario.required === true, 'Duplicate or downgraded scenario.');
    ids.add(scenario.id);
    requireValue(['guest', 'customer', 'worker', 'operator'].includes(scenario.actor) && scenario.surface === 'actual-web-preview-ui' && scenario.environment === contract.required_environment, 'Invalid actor, surface or environment.');
    for (const field of ['prerequisites', 'actions', 'evidence', 'forbidden_substitutions']) requireValue(Array.isArray(scenario[field]) && scenario[field].length > 0 && scenario[field].every(value => typeof value === 'string' && value.length > 0), `Missing ${field}.`);
    requireValue(Array.isArray(scenario.assertions) && scenario.assertions.length > 0 && new Set(scenario.assertions.map(item => item.id)).size === scenario.assertions.length, 'Missing or duplicate assertions.');
    for (const assertion of scenario.assertions) {
      exact(assertion, ['id', 'expected'], 'assertion');
      requireValue(typeof assertion.id === 'string' && assertion.expected === true, 'Invalid expected assertion.');
    }
  }
  requireValue(Array.isArray(contract.requirements) && contract.requirements.length > 0, 'Missing requirement mapping.');
  if (contract.mission_id === 'nestscout-verification-governance-v1') {
    const expected = [...Array.from({ length: 10 }, (_, i) => `G${String(i + 1).padStart(2, '0')}`), ...Array.from({ length: 26 }, (_, i) => `M${String(i + 1).padStart(2, '0')}`)];
    requireValue(same(contract.requirements.map(item => item.id).sort(), expected.sort()) && same([...ids].sort(), ['M07', 'M08', 'M09']), 'Missing mission requirement or pilot scenario.');
  }
  return contract;
}

export function loadContract(contractFile, approvalFile) {
  externalDirectory(path.dirname(contractFile));
  externalDirectory(path.dirname(approvalFile));
  const contract = readJson(contractFile);
  const approval = readJson(approvalFile);
  requireValue(contract.mission_id === 'nestscout-verification-governance-v1'
    && approval.package_sha256 === '614f6db0a24e4ba848311a27c463ec83bd9d40fa17679ba4810410e4222e422e'
    && approval.contract_sha256 === 'e58aac6956e63dedc840b9967676bd85eebb776a234d2d34e96e3f74bb6700db'
    && approval.source === 'Founder supplied Prompt 1 in this conversation; normative documents 01-04', 'Unapproved contract authority; this bootstrap CLI admits only the Founder-supplied governance package.');
  validateContract(contract, approval);
  return { contract, approval, contractDigest: objectDigest(contract) };
}

export function verificationIdentity(repository = root) {
  const run = args => git(repository, args).trim();
  validateOriginUrls([...run(['remote', 'get-url', '--all', 'origin']).split(/\r?\n/), ...run(['remote', 'get-url', '--push', '--all', 'origin']).split(/\r?\n/)]);
  return { repository: 'manhtu0407/NestScout-Enterprise', repositoryId: 1432052547, head: run(['rev-parse', 'HEAD']), tree: run(['rev-parse', 'HEAD^{tree}']), base: run(['rev-parse', 'origin/main']), dirty: Boolean(run(['status', '--porcelain'])), diffDigest: digest(run(['diff', 'HEAD'])) };
}

export function checkFeatureMap(map = readJson(path.join(root, 'scripts/product-feature-map.json'))) {
  exact(map, ['schema_version', 'features'], 'feature map');
  requireValue(map.schema_version === 1 && Array.isArray(map.features) && same(map.features.map(item => item.id).sort(), ['ADMIN', 'AUTH', 'FIN', 'KAEL', 'ORDER', 'QUAL', 'QUOTE', 'ROLE']), 'Feature domains are incomplete.');
  for (const feature of map.features) {
    exact(feature, ['id', 'route', 'route_owner', 'route_token', 'owners', 'tests', 'prerequisites', 'surface', 'observable', 'evidence', 'runner', 'scenario_ids'], 'feature');
    for (const file of [feature.route_owner, ...feature.owners, ...feature.tests]) safeEvidencePath(root, file);
    const route = typeof feature.route === 'string' && /^\/([a-z0-9-]*)(?:\?id=([a-z0-9-]+))?$/.exec(feature.route);
    requireValue(route, `Stale route reference: ${feature.id}.`);
    const admin = feature.route_owner.startsWith('apps/admin/');
    const entry = `apps/${admin ? 'admin' : 'mobile'}/src/app/${route[1] || (admin ? 'page' : 'index')}.tsx`;
    requireValue(existsSync(path.join(root, entry)), `Stale route reference: ${feature.id}.`);
    safeEvidencePath(root, entry);
    requireValue(route[2] ? !admin && route[1] === 'section' && feature.route_token.includes(`'${route[2]}'`) : feature.route_owner === entry, `Stale route reference: ${feature.id}.`);
    requireValue(readFileSync(path.join(root, feature.route_owner), 'utf8').includes(feature.route_token), `Stale route reference: ${feature.id}.`);
    requireValue(feature.surface && feature.observable && feature.prerequisites.length && feature.evidence.length && feature.runner, 'Incomplete feature procedure.');
    requireValue(feature.scenario_ids.every(id => ['M07', 'M08', 'M09'].includes(id)), 'Unknown feature scenario.');
  }
  return { domains: map.features.map(item => item.id), maintenance: ['documentation-drift', 'harness-defect', 'product-regression'] };
}

export function observeCanaryRuntime() {
  const migrations = canaryDatabaseQuery('select version, name from supabase_migrations.schema_migrations order by version');
  requireValue(migrations.length > 0, 'Canary migration identity unavailable.');
  return { project: canary.ref, origin: canary.origin, migrationsDigest: objectDigest(migrations), migrations: migrations.length, latest: migrations.at(-1).version, source: 'canary-read-only-migration-catalog', scope: 'Auth and existing account/role UI; no Kael or finance deployment parity claim' };
}

export async function verificationDoctor({ port, expectedHead, runtime, candidate = root }) {
  const identity = verificationIdentity(candidate);
  requireValue(!identity.dirty && identity.head === expectedHead, 'Candidate is dirty or revision mismatched.');
  requireValue(path.resolve(candidate) === path.resolve(root), 'Doctor must launch from the candidate checkout.');
  const backend = await verifyPreviewBackend(port);
  requireValue(backend.revision === expectedHead, 'Served bundle revision mismatch.');
  const observed = observeCanaryRuntime();
  requireValue(same(observed, runtime), 'Canary runtime revision/config mismatch.');
  const require = createRequire(import.meta.url);
  return { identity, backend, runtime: observed, node: process.version, playwright: require('playwright-core/package.json').version, origin: previewOrigin(port) };
}

function writeJson(directory, file, value) {
  writeFileSync(path.join(directory, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}

export function registerCollection(registry, manifest) {
  externalDirectory(registry, { create: true });
  requireValue(uuidPattern.test(manifest.run) && uuidPattern.test(manifest.nonce), 'Invalid collection identity.');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const receipt = { run: manifest.run, nonce: manifest.nonce, manifestDigest: objectDigest(manifest), publicKey: publicKey.export({ type: 'spki', format: 'pem' }), signature: sign(null, Buffer.from(canonical(manifest)), privateKey).toString('base64') };
  writeJson(registry, `${manifest.run}.json`, receipt);
  return receipt;
}

export function validateProductEvidence({ contract, approval, manifest, directory, registry, identity, runtime, mode }) {
  validateContract(contract, approval);
  exact(manifest, ['schema_version', 'mission', 'contractDigest', 'approvalSource', 'run', 'nonce', 'attempt', 'parent', 'mode', 'runner', 'identity', 'runtime', 'doctor', 'started', 'ended', 'scenarios', 'artifacts', 'cleanup'], 'manifest');
  requireValue(manifest.schema_version === 1 && manifest.mission === contract.mission_id && manifest.contractDigest === objectDigest(contract) && manifest.approvalSource === approval.source, 'STALE contract identity.');
  requireValue(uuidPattern.test(manifest.run) && uuidPattern.test(manifest.nonce) && manifest.attempt === 1 && manifest.parent === null && ['self', 'independent'].includes(manifest.mode) && manifest.mode === mode, 'Invalid run lineage or execution mode.');
  requireValue(same(manifest.identity, identity) && !identity.dirty && same(manifest.runtime, runtime), 'STALE candidate, base or runtime identity.');
  requireValue(manifest.runner.sourceTrust === 'local-collector-shared-privileges' && shaPattern.test(manifest.runner.digest) && manifest.runner.session && manifest.runner.context && manifest.runner.reference, 'Unestablished collector identity.');
  requireValue(manifest.runner.digest === digest(readFileSync(fileURLToPath(import.meta.url))) && manifest.runner.reference === identity.head, 'Collector version or reference mismatch.');
  requireValue(Number.isFinite(Date.parse(manifest.started)) && Date.parse(manifest.ended) >= Date.parse(manifest.started) && Date.parse(manifest.ended) <= Date.now() + 5000 && Date.now() - Date.parse(manifest.ended) < 86400000, 'STALE run time.');
  const receipt = readJson(safeEvidencePath(registry, `${manifest.run}.json`));
  requireValue(receipt.run === manifest.run && receipt.nonce === manifest.nonce && receipt.manifestDigest === objectDigest(manifest) && verifySignature(null, Buffer.from(canonical(manifest)), receipt.publicKey, Buffer.from(receipt.signature, 'base64')), 'Collector provenance or replay rejected.');
  requireValue(Array.isArray(manifest.artifacts) && manifest.artifacts.length <= 100 && Array.isArray(manifest.scenarios), 'Invalid artifact/scenario list.');
  const files = new Map();
  for (const artifact of manifest.artifacts) {
    exact(artifact, ['path', 'sha256', 'size', 'type', 'redaction'], 'artifact');
    requireValue(!files.has(artifact.path) && artifact.redaction === 'allowlisted-no-credentials', 'Duplicate or unsanitized artifact.');
    const file = safeEvidencePath(directory, artifact.path);
    const size = lstatSync(file).size;
    requireValue(size > 0 && size <= 12 * 1024 * 1024 && size === artifact.size, 'Empty or oversized artifact.');
    const bytes = readFileSync(file);
    requireValue(digest(bytes) === artifact.sha256, 'Corrupt artifact digest.');
    if (artifact.type === 'screenshot') inspectScreenshot(bytes);
    else {
      requireValue(['runner-action-trace', 'actual-assertions', 'origin-observation'].includes(artifact.type), 'Unsupported evidence type.');
      const payload = JSON.parse(bytes.toString('utf8'));
      requireValue(payload.run === manifest.run && payload.nonce === manifest.nonce && payload.head === identity.head, 'Replayed artifact identity.');
      files.set(artifact.path, { ...artifact, payload });
      continue;
    }
    files.set(artifact.path, artifact);
  }
  requireValue(new Set(manifest.scenarios.map(item => item.id)).size === manifest.scenarios.length && manifest.scenarios.every(item => contract.scenarios.some(scenario => scenario.id === item.id)), 'Duplicate or unknown scenario results.');
  const results = contract.scenarios.map(scenario => {
    const row = manifest.scenarios.find(item => item.id === scenario.id);
    if (!row) return { id: scenario.id, status: 'NOT_RUN' };
    exact(row, ['id', 'state', 'actor', 'surface', 'environment', 'source', 'artifacts', 'reason'], 'scenario result');
    requireValue(['OBSERVED', 'FAIL', 'BLOCKED', 'NOT_RUN', 'STALE'].includes(row.state), 'Self-authored PASS or N/A is forbidden.');
    requireValue(row.actor === scenario.actor && row.surface === scenario.surface && row.environment === scenario.environment && row.source === 'real-canary-browser', 'Wrong actor, surface or evidence source.');
    if (row.state !== 'OBSERVED') return { id: row.id, status: row.state, reason: row.reason };
    requireValue(/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(manifest.runner.node) && Array.isArray(manifest.runner.browsers) && manifest.runner.browsers.length > 0 && manifest.runner.browsers.every(version => /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/.test(version)), 'Missing actual tool/browser runtime versions.');
    requireValue(same(manifest.doctor?.identity, identity) && same(manifest.doctor?.runtime, runtime) && manifest.doctor?.backend?.revision === identity.head && manifest.doctor.backend.target === 'hosted-canary' && manifest.doctor.backend.supabaseUrl === canary.origin && allowedBrowserOrigins(new URL(manifest.doctor.origin).port).includes(manifest.doctor.origin), 'Required doctor identity missing or mismatched.');
    const evidence = row.artifacts.map(file => files.get(file));
    requireValue(evidence.every(Boolean) && scenario.evidence.every(type => evidence.some(item => item.type === type)), 'Missing mandatory UI evidence; API or screenshot alone is insufficient.');
    requireValue(evidence.filter(item => item.payload).every(item => item.payload.scenario === scenario.id), 'Cross-scenario artifact reuse.');
    const trace = evidence.find(item => item.type === 'runner-action-trace').payload;
    requireValue(Array.isArray(trace.events) && trace.events.length > 0 && trace.events.every((item, index) => item.sequence === index && Number.isFinite(Date.parse(item.at)) && Date.parse(item.at) >= Date.parse(manifest.started) && Date.parse(item.at) <= Date.parse(manifest.ended) && (index === 0 || Date.parse(item.at) >= Date.parse(trace.events[index - 1].at))), 'Missing or unordered action provenance.');
    requireValue(same(trace.events.map(event => event.action), scenario.actions), 'Required UI action sequence missing.');
    const assertions = evidence.find(item => item.type === 'actual-assertions').payload.assertions;
    const actorProof = evidence.find(item => item.type === 'actual-assertions').payload.actorProof;
    requireValue(actorProof && actorProof.role === scenario.actor && uuidPattern.test(actorProof.browserContext), 'Missing or mismatched actual actor proof.');
    exact(actorProof, ['role', 'browserContext', 'subjectDigest', 'ownedRun'], 'actor proof');
    requireValue(scenario.actor === 'guest' ? actorProof.subjectDigest === null && actorProof.ownedRun === null
      : shaPattern.test(actorProof.subjectDigest) && uuidPattern.test(actorProof.ownedRun) && manifest.cleanup.ownedRuns?.includes(actorProof.ownedRun)
        && manifest.cleanup.absenceProofs?.some(proof => proof.run === actorProof.ownedRun && proof.accounts.some(account => account.role === scenario.actor && account.subjectDigest === actorProof.subjectDigest && account.present === false)), 'Missing owned actor/session identity or matching cleanup readback.');
    requireValue(Array.isArray(assertions) && same(assertions.map(item => ({ id: item.id, expected: item.expected })), scenario.assertions), 'Required assertions missing or weakened.');
    const origins = evidence.find(item => item.type === 'origin-observation').payload.origins;
    requireValue(Array.isArray(origins) && origins.length > 0 && origins.every(origin => isAllowedRequest(origin, [manifest.doctor.origin, canary.origin]) && !['data:', 'blob:'].includes(new URL(origin).protocol)), 'Wrong observed browser origins.');
    return { id: row.id, status: assertions.every(item => item.actual === item.expected) ? 'PASS' : 'FAIL' };
  });
  const cleanup = manifest.cleanup;
  const cleanupStatus = cleanupVerification(cleanup);
  const status = aggregateVerification([...results.map(result => result.status), cleanupStatus]);
  return { status, scenarios: results, cleanup: cleanupStatus, sourceTrust: manifest.runner.sourceTrust, independentPrivileges: false, releaseAuthorization: 'NOT_GRANTED' };
}

export function assertProductionRejected(port) {
  const production = new URL(hostedTargets.production.origin);
  if (production.protocol !== 'https:' || production.hostname !== `${hostedTargets.production.ref}.supabase.co` || production.origin === canary.origin) {
    throw new Error('Production identity is invalid; destination isolation cannot be verified.');
  }
  const rejected = [() => previewPort('8085'), () => assertAppUrl('http://localhost:8085/', port), () => assertAppUrl(productionProbe, port)];
  for (const attempt of rejected) {
    let accepted = true;
    try { attempt(); } catch { accepted = false; }
    if (accepted) throw new Error('A Production target was accepted by the browser guard.');
  }
  if (isAllowedRequest(productionProbe, allowedBrowserOrigins(port))) throw new Error('The request allowlist accepts Production.');
}

export function redact(message, secrets = {}) {
  return Object.values(secrets).reduce((text, value) => text.replaceAll(value, '<secret>'), String(message));
}

async function startPreview(port) {
  mkdirSync(cache, { recursive: true });
  const log = openSync(path.join(cache, `preview-${port}.log`), 'w');
  const child = spawn(process.execPath, [path.join(root, 'scripts', 'preview-web.mjs'), 'hosted-canary', String(port)], {
    cwd: root, env: process.env, stdio: ['ignore', log, log], windowsHide: true, detached: process.platform !== 'win32',
  });
  closeSync(log);
  let failure;
  child.on('error', error => { failure = error; });
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  async function stop() {
    if (!exited() && child.pid) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else process.kill(-child.pid, 'SIGTERM');
    }
    for (let attempt = 0; ; attempt += 1) {
      try { return await assertPreviewPortAvailable(port); } catch (error) {
        if (attempt === 40) throw new Error(`Preview on port ${port} did not release the port.`, { cause: error });
        await delay(500);
      }
    }
  }
  const ready = () => awaitPreviewReady(port, { stopped: () => Boolean(failure) || exited() });
  return { ready, stop };
}

export async function awaitPreviewReady(port, { stopped = () => false, timeout = 240000, interval = 1000, now = Date.now, wait = delay, request = fetch } = {}) {
  const origin = previewOrigin(port);
  const deadline = now() + timeout;
  while (now() < deadline) {
    if (stopped()) throw new Error(`Canary Preview exited before it was ready; see .cache/playwright/preview-${port}.log.`);
    const response = await request(`${origin}/`, { redirect: 'manual', signal: AbortSignal.timeout(Math.max(1, deadline - now())) }).catch(error => ({ ok: false, error }));
    await response.body?.cancel();
    if (response.status >= 300 && response.status < 400) throw new Error(`Preview readiness on ${origin} received an unsafe redirect (${response.status}); another process may own the port.`);
    if (now() >= deadline) break;
    if (response.ok) return;
    await wait(Math.min(interval, Math.max(0, deadline - now())));
  }
  throw new Error('Canary Preview did not become ready in time.');
}

export async function driveApplication({ mode, port, credentials, observation }) {
  const require = createRequire(import.meta.url);
  const { chromium } = require('playwright-core');
  const { expect: baseExpect } = require('@playwright/test');
  const expect = baseExpect.configure({ timeout: 90000 });
  const evidence = observation?.directory ?? path.join(cache, 'evidence', `canary-smoke-${mode}`);
  mkdirSync(evidence, { recursive: true });
  const requests = [];
  const screenshots = [];
  const checks = [];
  const origin = previewOrigin(port);
  const browser = await chromium.launch({ channel: browserChannel, headless: true, args: browserLaunchArgs(Number(port)), env: playwrightEnvironment() });
  const browserContext = randomUUID();
  const blockedProbe = `http://127.0.0.1:${port}/__nestscout_blocked_probe__`;
  let page;
  const action = name => observation?.action(name);
  const observed = (id, actual) => observation?.assertion(id, actual);
  async function capture(name) {
    const file = path.join(evidence, `${observation ? `${observation.scenario}-` : ''}${name}.png`);
    if (observation) await page.evaluate(label => {
      let badge = document.getElementById('verification-run');
      if (!badge) { badge = document.createElement('div'); badge.id = 'verification-run'; document.body.append(badge); }
      badge.textContent = label;
      badge.style.cssText = 'position:fixed;bottom:0;left:0;z-index:2147483647;background:white;color:black;font:10px monospace;pointer-events:none';
    }, `${observation.run}/${observation.nonce}/${observation.scenario}`);
    await page.screenshot({ path: file });
    screenshots.push(path.relative(observation ? evidence : root, file).split(path.sep).join('/'));
  }
  const press = name => page.getByRole('button', { name, exact: true }).click();
  async function expectGuestState() {
    await expect(page.getByText('Bạn đang dùng với tư cách khách', { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Đăng nhập với vai trò Khách hàng', exact: true })).toBeVisible();
  }
  async function openAccountSection() {
    if (!await page.getByRole('button', { name: 'Đóng menu', exact: true }).isVisible()) await press('Mở menu');
    if (!await page.getByRole('button', { name: 'Tài khoản và đăng nhập', exact: true }).isVisible()) await press('Hỗ trợ');
    await press('Tài khoản và đăng nhập');
    await expect(page).toHaveURL(/\/section\?id=profile$/);
    action('open-account');
  }
  try {
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
    observation?.actor({ role: 'guest', browserContext, subjectDigest: null, ownedRun: null });
    await guardContext(context, allowedBrowserOrigins(port), (url, allowed) => requests.push({ url, allowed }));
    if (observation) await context.route(`${canary.origin}/functions/v1/**`, route => {
      requests.push({ url: route.request().url(), allowed: false });
      return route.abort('blockedbyclient');
    });
    page = await context.newPage();
    page.setDefaultTimeout(90000);
    await page.goto(`${origin}/`, { timeout: 240000 });
    await expect(page.getByRole('textbox', { name: 'Nhắn Kael' })).toBeVisible({ timeout: 240000 });
    checks.push('application-loaded');
    action('open-app');
    await capture('guest-entry');
    if (observation?.scenario === 'M09') {
      const protectedRequests = () => requests.filter(entry => entry.allowed && /\/rest\/v1\/rpc\/(?:operator_escalation_queue|review_service_escalation|resolve_service_escalation)(?:\?|$)/.test(entry.url)).length;
      const before = protectedRequests();
      await page.goto(`${origin}/section?id=operator-escalations`);
      await expect(page.getByText('Cần đăng nhập', { exact: true })).toBeVisible();
      await expect(page.getByText('Đăng nhập bằng tài khoản được cấp quyền xử lý sự cố để xem mục này.', { exact: true })).toBeVisible();
      action('open-protected-route');
      observed('operator-denied', true);
      observed('no-protected-request', before === 0 && protectedRequests() === 0);
      await capture('operator-denied');
    } else {
    await openAccountSection();
    await expectGuestState();
    await capture('guest-account');
    if (observation?.scenario === 'M07') observed('guest-visible', true);
    if (observation?.probeFailure) await expect(page.getByText('Governance deliberate absent marker', { exact: true })).toBeVisible({ timeout: 1000 });
    await press('Đăng nhập với vai trò Khách hàng');
    await expect(page).toHaveURL(/\/phone\?role=client$/);
    await press('Tạo tài khoản bằng Email');
    await expect(page).toHaveURL(/\/email\?role=client$/);
    await press('Đã có tài khoản? Đăng nhập');
    await expect(page.getByRole('heading', { name: 'Đăng nhập bằng Email' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Đăng nhập', exact: true })).toBeDisabled();
    checks.push('guest-navigation-to-email-sign-in');
    action('open-sign-in');
    if (observation?.scenario === 'M07') observed('sign-in-visible', true);
    await capture('email-sign-in');
    const probe = await page.evaluate(url => fetch(url).then(() => 'reached', () => 'blocked'), blockedProbe);
    if (probe !== 'blocked' || !requests.some(entry => entry.url === blockedProbe && !entry.allowed)) {
      throw new Error('The in-page unauthorized loopback request was not blocked by the guard.');
    }
    checks.push('in-page-unauthorized-loopback-request-blocked');
    if (mode === 'authenticated') {
      await page.getByRole('textbox', { name: 'Email' }).fill(credentials.NS_EMAIL);
      await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(credentials.NS_PASSWORD);
      const token = page.waitForResponse(response => response.url() === `${canary.origin}/auth/v1/token?grant_type=password` && response.request().method() === 'POST');
      await press('Đăng nhập');
      const tokenResponse = await token;
      const status = tokenResponse.status();
      if (status !== 200) throw new Error(`Canary sign-in returned ${status}.`);
      if (observation) {
        const session = await tokenResponse.json();
        observed('customer-session', session.user?.id === observation.userId && session.user?.app_metadata?.test_role === 'customer' && session.user?.app_metadata?.test_run === observation.accountRun);
        observation.actor({ role: session.user?.app_metadata?.test_role, browserContext, subjectDigest: typeof session.user?.id === 'string' ? digest(session.user.id) : null, ownedRun: session.user?.app_metadata?.test_run });
      }
      action('sign-in');
      checks.push('synthetic-sign-in-against-canary');
      await expect(page.getByRole('textbox', { name: 'Nhắn Kael' })).toBeVisible();
      await openAccountSection();
      await expect(page.getByRole('button', { name: 'Đăng xuất' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Đổi vai trò, Khách hàng', exact: true })).toBeVisible();
      observed('customer-visible', true);
      checks.push('signed-in-account-navigation');
      await capture('signed-in-account');
      if (observation) {
        await press('Đăng xuất');
        await expectGuestState();
        action('sign-out');
        observed('guest-after-logout', true);
        await capture('guest-after-logout');
      }
    }
    }
    const unexpected = requests.filter(entry => !entry.allowed && entry.url !== blockedProbe);
    if (unexpected.length) throw new Error(`Application requested unapproved origins: ${[...new Set(unexpected.map(entry => new URL(entry.url).origin))].join(', ')}.`);
    const origins = {};
    for (const entry of requests.filter(item => item.allowed)) {
      const key = new URL(entry.url).origin;
      origins[key] = (origins[key] ?? 0) + 1;
    }
    checks.push('application-traffic-limited-to-preview-and-canary');
    observed('origins-allowed', true);
    if (observation) observation.origins(Object.keys(origins));
    return { browser: browser.version(), checks, screenshots, allowedRequestOrigins: origins, blockedProbes: 1 };
  } catch (error) {
    if (page) await capture('failure').catch(captureError => console.error(`Failure screenshot unavailable: ${redact(captureError.message, credentials)}`));
    throw new Error(`${redact(error.message, credentials)} (completed checks: ${checks.join(', ') || 'none'})`);
  } finally {
    await browser.close();
    observation?.browserClosed();
  }
}

const dependencies = {
  portAvailable: assertPreviewPortAvailable,
  accounts: (action, id) => testAccounts(action, id, 'hosted-canary'),
  secrets: runId => canarySecrets(runId, 'customer'),
  preview: startPreview,
  verify: verifyPreviewBackend,
  drive: driveApplication,
};

export async function runCanarySmoke({ mode, port }, overrides = {}) {
  const { portAvailable, accounts, secrets, preview, verify, drive } = { ...dependencies, ...overrides };
  if (!smokeModes.includes(mode)) throw new Error(`Choose a smoke mode: ${smokeModes.join(' or ')}.`);
  assertProductionRejected(port);
  await portAvailable(port);
  const cleanup = {};
  const failures = [];
  let run;
  let server;
  let report;
  try {
    if (mode === 'authenticated') {
      run = (await accounts('create')).run;
      await accounts('provision', run);
    }
    server = await preview(port);
    await server.ready();
    const backend = await verify(port);
    const result = await drive({ mode, port, credentials: run ? secrets(run) : undefined });
    report = { mode, port, backend, ...result, checks: ['production-targets-rejected', 'served-backend-is-canary', ...result.checks] };
  } catch (error) {
    failures.push(error);
  }
  if (run) {
    try {
      await accounts('cleanup', run);
      const verification = await accounts('cleanup', run);
      if (!verification.alreadyAbsent) throw new Error('Cleanup verification did not confirm absence.');
      cleanup.syntheticAccounts = 'REMOVED_AND_VERIFIED';
    } catch (error) {
      failures.push(new Error(`Synthetic account cleanup failed for run ${run}; run test:accounts:canary cleanup ${run}. ${error.message}`));
    }
  } else {
    cleanup.syntheticAccounts = 'NONE_CREATED';
  }
  if (server) {
    try {
      await server.stop();
      cleanup.preview = 'STOPPED_AND_PORT_RELEASED';
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new Error(`${failures.map(error => error.message).join(' | ')} Cleanup: ${JSON.stringify(cleanup)}`);
  return { status: 'PASS', ...report, cleanup,
    limitations: mode === 'guest' ? 'Authentication and synthetic account lifecycle NOT RUN. Not native or founder acceptance.' : 'Web Preview only. Not native or founder acceptance.' };
}

export async function runProductVerification(options, overrides = {}) {
  const deps = { load: loadContract, runtime: readVerificationRuntime, identity: verificationIdentity, accounts: (action, run) => testAccounts(action, run, 'hosted-canary'), secrets: run => canarySecrets(run, 'customer'), portAvailable: assertPreviewPortAvailable, preview: startPreview, doctor: verificationDoctor, drive: driveApplication, write: writeJson, ...overrides };
  const { contract, approval, contractDigest } = deps.load(options.contract, options.approval);
  const runtime = deps.runtime(options.runtime);
  const identity = deps.identity();
  requireValue(!identity.dirty && identity.head === options.head, 'Final acceptance requires the exact clean committed candidate.');
  requireValue(['self', 'independent'].includes(options.mode) && options.session && options.context, 'Explicit mode, session and context identity required.');
  const registry = externalDirectory(options.registry, { create: true });
  const output = externalDirectory(options.output, { create: true });
  requireValue(readdirSync(output).length === 0, 'Runs require a fresh empty directory and cannot overwrite earlier evidence.');
  const run = randomUUID();
  const nonce = randomUUID();
  const started = new Date().toISOString();
  const port = previewPort(options.port ?? '8097');
  const rows = [];
  const artifacts = [];
  const browsers = new Set();
  const cleanup = { browser: 'NONE_STARTED', preview: 'NOT_STARTED', syntheticAccounts: 'NONE_CREATED', ownedRuns: [], absenceProofs: [] };
  let server;
  let doctor;
  let prerequisite;
  let accountRun;
  const add = (file, type) => {
    const bytes = readFileSync(safeEvidencePath(output, file));
    artifacts.push({ path: file, sha256: digest(bytes), size: bytes.length, type, redaction: 'allowlisted-no-credentials' });
    return file;
  };
  try {
    assertProductionRejected(port);
    await deps.portAvailable(port);
    server = await deps.preview(port);
    await server.ready();
    doctor = await deps.doctor({ port, expectedHead: options.head, runtime });
  } catch (error) { prerequisite = error.message; }
  try {
    for (const scenario of contract.scenarios) {
      const row = { id: scenario.id, state: 'NOT_RUN', actor: scenario.actor, surface: scenario.surface, environment: scenario.environment, source: 'real-canary-browser', artifacts: [], reason: null };
      rows.push(row);
      const events = [];
      const assertions = [];
      let origins = [];
      let actorProof = null;
      if (prerequisite) { row.state = 'BLOCKED'; row.reason = prerequisite; continue; }
      if (!['M07', 'M08', 'M09'].includes(scenario.id)) { row.state = 'BLOCKED'; row.reason = 'No reviewed runner for this scenario.'; continue; }
      try {
        let credentials;
        let userId;
        if (scenario.id === 'M08') {
          accountRun = (await deps.accounts('create')).run;
          cleanup.ownedRuns.push(accountRun);
          await deps.accounts('provision', accountRun);
          const list = await deps.accounts('list', accountRun);
          userId = list.accounts.find(item => item.role === 'customer' && item.present)?.userId;
          requireValue(userId, 'Owned Customer actor unavailable.');
          credentials = deps.secrets(accountRun);
        }
        const observation = {
          directory: output, run, nonce, scenario: scenario.id, userId, accountRun,
          probeFailure: options['probe-failure'] === 'M10' && scenario.id === 'M07',
          browserClosed: () => { cleanup.browser = 'CLOSED'; },
          actor: value => { actorProof = value; },
          action: action => events.push({ sequence: events.length, action, at: new Date().toISOString() }),
          assertion: (id, actual) => assertions.push({ id, expected: true, actual }),
          origins: values => { origins = values; },
        };
        const result = await deps.drive({ mode: scenario.id === 'M08' ? 'authenticated' : 'guest', port, credentials, observation });
        if (result.browser) browsers.add(result.browser);
        for (const file of result.screenshots) row.artifacts.push(add(file, 'screenshot'));
        row.state = 'OBSERVED';
      } catch (error) {
        row.state = events.length ? 'FAIL' : 'BLOCKED';
        row.reason = error.message;
        const failure = `${scenario.id}-failure.png`;
        if (existsSync(path.join(output, failure))) row.artifacts.push(add(failure, 'screenshot'));
      } finally {
        const envelope = { run, nonce, scenario: scenario.id, head: identity.head };
        for (const [type, contents] of [['runner-action-trace', { events, error: row.reason }], ['actual-assertions', { assertions, actorProof }], ['origin-observation', { origins }]]) {
          const file = `${scenario.id}-${type}.json`;
          deps.write(output, file, { ...envelope, ...contents });
          row.artifacts.push(add(file, type));
        }
      }
    }
  } finally {
    if (accountRun) {
      try {
        const cleaned = await deps.accounts('cleanup', accountRun);
        const absent = await deps.accounts('cleanup', accountRun);
        requireValue(absent.alreadyAbsent, 'Synthetic cleanup absence unproven.');
        requireValue(Array.isArray(cleaned.accounts) && cleaned.accounts.every(account => account.present === false), 'Synthetic resource readback is incomplete.');
        cleanup.absenceProofs.push({ run: accountRun, alreadyAbsent: absent.alreadyAbsent, source: 'lifecycle-cleanup-readback', accounts: cleaned.accounts.map(account => ({ role: account.role, subjectDigest: account.userId ? digest(account.userId) : null, present: account.present })) });
        cleanup.syntheticAccounts = 'REMOVED_AND_VERIFIED';
      } catch (error) {
        cleanup.syntheticAccounts = 'FAILED';
        cleanup.reason = `Run ${accountRun}: ${error.message}`;
        console.error(`Synthetic cleanup failed: ${cleanup.reason}`);
      }
    }
    if (server) {
      try { await server.stop(); cleanup.preview = 'STOPPED_AND_PORT_RELEASED'; }
      catch (error) { cleanup.preview = 'FAILED'; cleanup.previewReason = error.message; }
    }
    if (prerequisite && !server) cleanup.preview = 'STOPPED_AND_PORT_RELEASED';
  }
  const finalIdentity = deps.identity();
  const stale = !same(identity, finalIdentity);
  const manifest = {
    schema_version: 1, mission: contract.mission_id, contractDigest, approvalSource: approval.source, run, nonce, attempt: 1, parent: null, mode: options.mode,
    runner: { session: options.session, context: options.context, reference: identity.head, digest: digest(readFileSync(fileURLToPath(import.meta.url))), sourceTrust: 'local-collector-shared-privileges', node: process.version, browsers: [...browsers] },
    identity, runtime, doctor: doctor ?? { blocked: prerequisite }, started, ended: new Date().toISOString(), scenarios: rows, artifacts, cleanup,
  };
  writeJson(output, 'manifest.json', manifest);
  registerCollection(registry, manifest);
  const staleRows = rows.map(row => ({ id: row.id, status: row.state === 'OBSERVED' ? 'STALE' : row.state, reason: row.reason }));
  const result = stale ? { status: aggregateVerification([...staleRows.map(row => row.status), cleanupVerification(cleanup), 'STALE']), reason: 'Candidate changed during collection; retained original observations cannot be accepted for the final identity.', scenarios: staleRows, cleanup, releaseAuthorization: 'NOT_GRANTED' }
    : validateProductEvidence({ contract, approval, manifest, directory: output, registry, identity, runtime, mode: options.mode });
  writeJson(output, 'verdict.json', result);
  return { ...result, run, output };
}

export async function productVerificationCommand(command, options) {
  if (command === 'map') return { status: 'PASS', ...checkFeatureMap() };
  if (command === 'runtime') return observeCanaryRuntime();
  const loaded = loadContract(options.contract, options.approval);
  if (command === 'contract') return { status: 'PASS', digest: loaded.contractDigest, scenarios: loaded.contract.scenarios.map(item => item.id), requirements: loaded.contract.requirements.map(item => item.id), approvalTrust: loaded.approval.trust, activeEnforcement: 'BLOCKED' };
  if (command === 'run') return runProductVerification(options);
  if (command === 'doctor') return verificationDoctor({ port: previewPort(options.port), expectedHead: options.head, runtime: readVerificationRuntime(options.runtime) });
  if (command === 'cleanup') {
    requireValue(uuidPattern.test(options['account-run']), 'Cleanup requires an owned synthetic account run.');
    await testAccounts('cleanup', options['account-run'], 'hosted-canary');
    requireValue((await testAccounts('cleanup', options['account-run'], 'hosted-canary')).alreadyAbsent, 'Cleanup absence unproven.');
    return { status: 'PASS', syntheticAccounts: 'REMOVED_AND_VERIFIED' };
  }
  requireValue(['validate', 'evidence'].includes(command), 'Unknown verification command.');
  const directory = externalDirectory(options.output);
  const manifest = readJson(safeEvidencePath(directory, 'manifest.json'));
  const identity = verificationIdentity(options.candidate ?? root);
  requireValue(identity.head === options.head, 'Expected head mismatch.');
  const runtime = readVerificationRuntime(options.runtime);
  requireValue(same(observeCanaryRuntime(), runtime), 'STALE live Canary runtime; capture a new approved runtime and rerun affected acceptance.');
  const local = validateProductEvidence({ ...loaded, manifest, directory, registry: externalDirectory(options.registry), identity, runtime, mode: options.mode });
  if (command === 'evidence') return { ...local, run: manifest.run, artifacts: manifest.artifacts, cleanup: manifest.cleanup };
  let independent = { status: 'BLOCKED', reason: 'Separate independent run not supplied.' };
  if (options.independent) {
    const otherDirectory = externalDirectory(options.independent);
    const other = readJson(safeEvidencePath(otherDirectory, 'manifest.json'));
    requireValue(other.run !== manifest.run && other.nonce !== manifest.nonce && other.runner.context !== manifest.runner.context && other.runner.session !== manifest.runner.session, 'Self run cannot impersonate independent context.');
    independent = validateProductEvidence({ ...loaded, manifest: other, directory: otherDirectory, registry: externalDirectory(options.registry), identity, runtime, mode: 'independent' });
  }
  return { status: aggregateVerification([local.status, independent.status, 'BLOCKED']), functional: local, independent, activeEnforcement: 'BLOCKED', releaseAuthorization: 'NOT_GRANTED', reason: 'Owner-controlled approved verifier, contract and trusted check source must be established and protected separately.' };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2] === 'verification') {
  try {
    const [command, ...args] = process.argv.slice(3);
    const options = {};
    for (let i = 0; i < args.length; i += 2) {
      requireValue(/^--[a-z-]+$/.test(args[i]) && args[i + 1] && !args[i + 1].startsWith('--') && !Object.hasOwn(options, args[i].slice(2)), 'Use unique --name value options.');
      options[args[i].slice(2)] = args[i + 1];
    }
    const result = await productVerificationCommand(command, options);
    console.log(JSON.stringify(result, null, 2));
    if (result.status && result.status !== 'PASS') process.exitCode = 1;
  } catch (error) { console.error(JSON.stringify({ status: 'FAIL', reason: error.message })); process.exitCode = 1; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2] !== 'verification') {
  const [mode, value, ...rest] = process.argv.slice(2);
  try {
    if (rest.length) throw new Error('Use playwright-canary-smoke.mjs guest|authenticated [port].');
    const port = value === undefined ? defaultPort : previewPort(value);
    console.log(JSON.stringify(await runCanarySmoke({ mode, port }), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ status: 'FAIL', reason: error.message }));
    process.exitCode = 1;
  }
}
