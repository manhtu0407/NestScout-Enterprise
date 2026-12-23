import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomUUID, sign, verify as verifySignature } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { crc32, inflateSync } from 'node:zlib';
import { root } from './tool-path.mjs';
import { canary, canaryDatabaseQuery, canaryKeys } from './canary-environment.mjs';
import { git } from './repository-files.mjs';
import { validateOriginUrls } from './verify-repository.mjs';
import { hostedTargets } from '../apps/mobile/src/lib/environment-targets.ts';
import { createChunkedStorage } from '../apps/mobile/src/lib/chunked-storage.ts';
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
  && (Array.isArray(cleanup.browserLifecycles)
    && new Set(cleanup.browserLifecycles.map(item => item.id)).size === cleanup.browserLifecycles.length
    && (cleanup.browser === 'NONE_STARTED' ? cleanup.browserLifecycles.length === 0 : cleanup.browserLifecycles.length > 0)
    && cleanup.browserLifecycles.every(item => uuidPattern.test(item.id) && typeof item.scenario === 'string' && item.scenario.length > 0 && item.state === 'CLOSED'))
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
  requireValue([1, 2].includes(contract.schema_version) && contract.scope === 'product-acceptance' && /^[a-z0-9-]+$/.test(contract.mission_id), 'Unsupported contract schema or scope.');
  requireValue(contract.required_environment === 'hosted-canary' && (contract.independent_verification === 'required' || contract.schema_version === 2 && contract.independent_verification === 'optional') && contract.cleanup_required === true && contract.release_authorization === 'NOT_GRANTED', 'Contract authority downgrade.');
  requireValue(approval.schema_version === contract.schema_version && approval.mission_id === contract.mission_id && shaPattern.test(approval.contract_sha256) && approval.source && approval.package_sha256, 'Missing external approval source.');
  if (contract.schema_version === 2) {
    exact(approval, ['schema_version', 'mission_id', 'contract_sha256', 'source', 'package_sha256', 'required_scenario_ids'], 'local approved reference');
    requireValue(shaPattern.test(approval.package_sha256) && typeof approval.source === 'string' && approval.source.length <= 1000, 'Invalid authorized source reference.');
  }
  requireValue(objectDigest(contract) === approval.contract_sha256, 'Contract differs from independently supplied approval digest.');
  requireValue(Array.isArray(contract.scenarios) && contract.scenarios.length > 0 && contract.scenarios.some(item => item.required === true), 'Empty required scenario set.');
  const ids = new Set();
  for (const scenario of contract.scenarios) {
    exact(scenario, ['id', 'required', 'actor', 'surface', 'environment', 'prerequisites', 'actions', 'assertions', 'evidence', 'forbidden_substitutions', ...(contract.schema_version === 2 ? ['steps'] : [])], 'scenario');
    requireValue(typeof scenario.id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(scenario.id) && !ids.has(scenario.id) && scenario.required === true, 'Duplicate or downgraded scenario.');
    ids.add(scenario.id);
    requireValue(['guest', 'customer', 'worker', 'operator'].includes(scenario.actor) && scenario.surface === 'actual-web-preview-ui' && scenario.environment === contract.required_environment, 'Invalid actor, surface or environment.');
    for (const field of ['prerequisites', 'actions', 'evidence', 'forbidden_substitutions']) requireValue(Array.isArray(scenario[field]) && scenario[field].length > 0 && scenario[field].every(value => typeof value === 'string' && value.length > 0), `Missing ${field}.`);
    requireValue(Array.isArray(scenario.assertions) && scenario.assertions.length > 0 && new Set(scenario.assertions.map(item => item.id)).size === scenario.assertions.length, 'Missing or duplicate assertions.');
    for (const assertion of scenario.assertions) {
      exact(assertion, ['id', 'expected'], 'assertion');
      requireValue(typeof assertion.id === 'string' && assertion.expected === true, 'Invalid expected assertion.');
    }
    if (contract.schema_version === 2) validateSteps(scenario);
  }
  if (contract.schema_version === 2) requireValue(same([...ids].sort(), [...approval.required_scenario_ids].sort()), 'Missing approved required scenario.');
  requireValue(Array.isArray(contract.requirements) && contract.requirements.length > 0, 'Missing requirement mapping.');
  if (contract.mission_id === 'nestscout-verification-governance-v1') {
    const expected = [...Array.from({ length: 10 }, (_, i) => `G${String(i + 1).padStart(2, '0')}`), ...Array.from({ length: 26 }, (_, i) => `M${String(i + 1).padStart(2, '0')}`)];
    requireValue(same(contract.requirements.map(item => item.id).sort(), expected.sort()) && same([...ids].sort(), ['M07', 'M08', 'M09']), 'Missing mission requirement or pilot scenario.');
  }
  return contract;
}

export function validateSteps(scenario) {
  const operations = {
    goto: ['path'], click: ['target'], fill: ['target', 'value'], press: ['target', 'key'], back: [], reload: [], viewport: ['width', 'height'], checkpoint: [], account: [], 'sign-in': [], attribute: ['target', 'attribute', 'value'],
    visible: ['target'], hidden: ['target'], disabled: ['target'], enabled: ['target'], value: ['target', 'value'], url: ['path'], 'no-auth-requests': [], 'no-protected-requests': [], layout: [], 'owned-session': [], origins: [],
  };
  const assertions = new Set(['visible', 'hidden', 'disabled', 'enabled', 'value', 'url', 'no-auth-requests', 'no-protected-requests', 'layout', 'owned-session', 'origins', 'attribute']);
  requireValue(Array.isArray(scenario.steps) && scenario.steps.length > 0 && scenario.steps.length <= 80, 'Missing or oversized UI step plan.');
  for (const step of scenario.steps) {
    requireValue(Object.hasOwn(operations, step.op), 'Unsupported UI operation; scripts and state injection are forbidden.');
    exact(step, ['id', 'op', ...operations[step.op]], 'UI step');
    requireValue(typeof step.id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(step.id), 'Invalid step identity.');
    if (step.target) {
      exact(step.target, [step.target.role ? 'role' : 'text', ...(step.target.role ? ['name'] : [])], 'UI locator');
      requireValue(step.target.role ? ['button', 'textbox', 'heading', 'radio', 'checkbox'].includes(step.target.role) && typeof step.target.name === 'string' : typeof step.target.text === 'string', 'Invalid accessible UI locator.');
    }
    if (Object.hasOwn(step, 'path')) requireValue(typeof step.path === 'string' && /^\/(?!\/)[a-zA-Z0-9/?=&_-]*$/.test(step.path) && step.path.length < 200, 'UI navigation must be a relative App path.');
    if (Object.hasOwn(step, 'value')) requireValue(typeof step.value === 'string' && step.value.length <= 254 && !/\r|\n/.test(step.value), 'Invalid bounded form input.');
    if (step.op === 'press') requireValue(['Tab', 'Enter', 'Escape', 'Space'].includes(step.key), 'Unsupported interaction key.');
    if (step.op === 'attribute') requireValue(['type', 'aria-checked', 'aria-disabled', 'autocomplete'].includes(step.attribute), 'Unsupported observable attribute.');
    if (step.op === 'viewport') requireValue(Number.isSafeInteger(step.width) && step.width >= 320 && step.width <= 1920 && Number.isSafeInteger(step.height) && step.height >= 568 && step.height <= 1200, 'Unsupported viewport.');
    if (step.op === 'sign-in' || step.op === 'owned-session') requireValue(scenario.actor !== 'guest', 'Guest plan cannot use owned credentials.');
  }
  requireValue(same(scenario.steps.filter(step => !assertions.has(step.op)).map(step => step.id), scenario.actions)
    && same(scenario.steps.filter(step => assertions.has(step.op)).map(step => step.id), scenario.assertions.map(item => item.id)), 'UI plan differs from locked actions or assertions.');
  requireValue(new Set(scenario.steps.map(step => step.id)).size === scenario.steps.length && scenario.steps.some(step => step.op === 'checkpoint')
    && scenario.steps.some(step => ['click', 'fill', 'press', 'sign-in', 'back', 'account'].includes(step.op))
    && ['runner-action-trace', 'actual-assertions', 'screenshot', 'origin-observation', 'ui-inspection'].every(type => scenario.evidence.includes(type)), 'UI plan lacks meaningful interaction or inspection evidence.');
}

export function loadContract(contractFile, approvalFile) {
  externalDirectory(path.dirname(contractFile));
  externalDirectory(path.dirname(approvalFile));
  const contract = readJson(contractFile);
  const approval = readJson(approvalFile);
  if (contract.schema_version === 1) requireValue(contract.mission_id === 'nestscout-verification-governance-v1'
    && approval.package_sha256 === '614f6db0a24e4ba848311a27c463ec83bd9d40fa17679ba4810410e4222e422e'
    && approval.contract_sha256 === 'e58aac6956e63dedc840b9967676bd85eebb776a234d2d34e96e3f74bb6700db'
    && approval.source === 'Founder supplied Prompt 1 in this conversation; normative documents 01-04', 'Unapproved contract authority; the legacy contract remains pinned to its original Founder package.');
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

export function verificationNetwork() {
  const metadata = [];
  let auth = 0;
  let protectedRpc = 0;
  const record = request => {
    const url = new URL(request.url());
    if (url.origin !== canary.origin) return;
    if (/^\/auth\/v1\/(token|signup|otp)$/.test(url.pathname)) auth += 1;
    if (/^\/rest\/v1\/rpc\/(operator_escalation_queue|review_service_escalation|resolve_service_escalation)$/.test(url.pathname)) protectedRpc += 1;
    if (metadata.length < 300) metadata.push({ method: request.method(), origin: url.origin, path: url.pathname });
  };
  return { metadata, record, auth: () => auth, protectedRpc: () => protectedRpc };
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
  requireValue(manifest.schema_version === contract.schema_version && manifest.mission === contract.mission_id && manifest.contractDigest === objectDigest(contract) && manifest.approvalSource === approval.source, 'STALE contract identity.');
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
      requireValue(['runner-action-trace', 'actual-assertions', 'origin-observation', ...(contract.schema_version === 2 ? ['ui-inspection'] : [])].includes(artifact.type), 'Unsupported evidence type.');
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
    if (contract.schema_version === 2) {
      requireValue(same(trace.events.map(event => event.step), scenario.steps.filter(step => scenario.actions.includes(step.id))), 'Collected operations differ from the approved UI plan.');
      const inspection = evidence.find(item => item.type === 'ui-inspection').payload;
      let viewport = { width: 1280, height: 720 };
      const checkpoints = [];
      for (const step of scenario.steps) {
        if (step.op === 'viewport') viewport = { width: step.width, height: step.height };
        if (step.op === 'checkpoint') checkpoints.push({ id: step.id, viewport });
      }
      requireValue(Array.isArray(inspection.checkpoints) && same(inspection.checkpoints.map(item => ({ id: item.id, viewport: item.viewport })), checkpoints)
        && inspection.checkpoints.every(item => item.source === 'actual-guarded-browser-dom' && typeof item.accessibility === 'string' && item.accessibility.length > 0 && item.layout && evidence.some(file => file.path === item.screenshot && file.type === 'screenshot')), 'Missing collected DOM/viewport inspection.');
    }
    const assertionPayload = evidence.find(item => item.type === 'actual-assertions').payload;
    const assertions = assertionPayload.assertions;
    const actorProof = assertionPayload.actorProof;
    requireValue(actorProof && actorProof.role === scenario.actor && uuidPattern.test(actorProof.browserContext), 'Missing or mismatched actual actor proof.');
    exact(actorProof, ['role', 'browserContext', 'subjectDigest', 'ownedRun'], 'actor proof');
    requireValue(Array.isArray(manifest.cleanup.browserLifecycles) && manifest.cleanup.browserLifecycles.some(item => item.id === actorProof.browserContext && item.scenario === scenario.id && item.state === 'CLOSED'), 'Missing confirmed scenario browser lifecycle.');
    requireValue(scenario.actor === 'guest' ? actorProof.subjectDigest === null && actorProof.ownedRun === null
      : shaPattern.test(actorProof.subjectDigest) && uuidPattern.test(actorProof.ownedRun) && manifest.cleanup.ownedRuns?.includes(actorProof.ownedRun)
        && manifest.cleanup.absenceProofs?.some(proof => proof.run === actorProof.ownedRun && proof.accounts.some(account => account.role === scenario.actor && account.subjectDigest === actorProof.subjectDigest && account.present === false)), 'Missing owned actor/session identity or matching cleanup readback.');
    const ownedAssertions = scenario.steps?.filter(step => step.op === 'owned-session') ?? [];
    if (ownedAssertions.length) {
      const current = assertionPayload.sessionChecks;
      requireValue(Array.isArray(current) && same(current.map(item => item.assertion), ownedAssertions.map(step => step.id))
        && current.every(item => item.source === 'current-browser-storage-canary-user-and-session' && shaPattern.test(item.sessionDigest)
          && same(item.actorProof, actorProof) && shaPattern.test(item.actorProof.subjectDigest)
          && Date.parse(item.startedAt) >= Date.parse(manifest.started) && Date.parse(item.verifiedAt) >= Date.parse(item.startedAt)
          && Date.parse(item.verifiedAt) <= Date.parse(manifest.ended)), 'Missing current owned-session observation.');
    }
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

export async function observeOwnedSession(page, expected, { publishable, query = canaryDatabaseQuery } = {}) {
  const startedAt = new Date().toISOString();
  try {
    assertAppUrl(page.url(), expected.port);
    requireValue(uuidPattern.test(expected.userId) && uuidPattern.test(expected.accountRun) && uuidPattern.test(expected.browserContext)
      && ['customer', 'worker', 'operator'].includes(expected.role), 'Invalid owned actor.');
    const storage = createChunkedStorage({ getItemAsync: key => page.evaluate(key => window.localStorage.getItem(key), key) });
    const read = () => storage.getItem(`sb-${canary.ref}-auth-token`);
    const before = await read();
    requireValue(typeof before === 'string', 'Missing browser session.');
    const session = JSON.parse(before);
    const claims = JSON.parse(Buffer.from(session.access_token.split('.')[1], 'base64url').toString('utf8'));
    requireValue(Number.isFinite(session.expires_at) && session.expires_at * 1000 > Date.now() && Number.isFinite(claims.exp) && claims.exp * 1000 > Date.now()
      && uuidPattern.test(claims.session_id) && claims.sub === expected.userId && session.user?.id === expected.userId
      && session.user?.app_metadata?.test_role === expected.role && session.user?.app_metadata?.test_run === expected.accountRun, 'Invalid browser session.');
    const user = await page.evaluate(async ({ origin, token, key }) => {
      const response = await fetch(`${origin}/auth/v1/user`, { method: 'GET', headers: { apikey: key, Authorization: `Bearer ${token}` }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (!response.ok) return { status: response.status };
      const user = await response.json();
      return { status: response.status, id: user.id, role: user.app_metadata?.test_role, run: user.app_metadata?.test_run };
    }, { origin: canary.origin, token: session.access_token, key: publishable ?? canaryKeys().publishable });
    requireValue(user.status === 200 && user.id === expected.userId && user.role === expected.role && user.run === expected.accountRun, 'Current user mismatch.');
    const active = await query(`select count(*) from auth.sessions s join auth.users u on u.id=s.user_id where s.id='${claims.session_id}'::uuid and s.user_id='${expected.userId}'::uuid and (s.not_after is null or s.not_after>now()) and u.raw_app_meta_data->>'test_run'='${expected.accountRun}' and u.raw_app_meta_data->>'test_role'='${expected.role}';`);
    requireValue(Array.isArray(active) && active.length === 1 && active[0] && Object.keys(active[0]).join() === 'count' && [1, '1'].includes(active[0].count)
      && before === await read() && session.expires_at * 1000 > Date.now() && claims.exp * 1000 > Date.now(), 'Current session changed or was invalidated.');
    return { source: 'current-browser-storage-canary-user-and-session', startedAt, verifiedAt: new Date().toISOString(), sessionDigest: digest(claims.session_id),
      actorProof: { role: user.role, browserContext: expected.browserContext, subjectDigest: digest(user.id), ownedRun: user.run } };
  } catch {
    throw new Error('Actual current owned actor/session unavailable, changed or invalid.');
  }
}

export async function openAccountSection({ page, expect, action, record = true }) {
  const closeMenu = page.getByRole('button', { name: 'Đóng menu', exact: true });
  await expect.poll(async () => await closeMenu.isVisible() || await page.getByRole('button', { name: 'Mở menu', exact: true }).isVisible(), { timeout: 90000 }).toBe(true);
  if (await closeMenu.isVisible()) {
    await closeMenu.click();
    await expect(closeMenu).toBeHidden();
  }
  await page.getByRole('tab', { name: 'Cá nhân', exact: true }).click();
  await expect(page).toHaveURL(/\/me$/);
  if (record) action('open-account');
}

export const awaitTermsRead = page => page.waitForResponse(response => new URL(response.url()).pathname === '/rest/v1/terms_acceptances' && response.request().method() === 'GET');

export async function settleTerms({ page, expect, read }) {
  const response = await read;
  if (response.status() !== 200 || (await response.json()).length > 0) return false;
  await page.getByRole('checkbox', { name: 'Tôi đủ 18 tuổi và đồng ý với Điều khoản dịch vụ', exact: true }).click();
  const confirm = page.getByRole('button', { name: 'Đồng ý và tiếp tục', exact: true });
  await confirm.click();
  await expect(confirm).toBeHidden();
  return true;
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
    await page.screenshot({ path: file, ...(credentials ? { mask: [page.getByRole('textbox', { name: 'Email', exact: true }), page.getByRole('textbox', { name: 'Mật khẩu', exact: true })] } : {}) });
    screenshots.push(path.relative(observation ? evidence : root, file).split(path.sep).join('/'));
  }
  const press = name => page.getByRole('button', { name, exact: true }).click();
  async function expectGuestState() {
    await expect(page.getByText('Bạn đang dùng với tư cách khách', { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Đăng nhập với vai trò Khách hàng', exact: true })).toBeVisible();
  }
  async function driveSteps(context) {
    const consoleEvents = [];
    const traffic = verificationNetwork();
    const network = traffic.metadata;
    const sanitize = value => redact(value, credentials).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>').replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '<token>').slice(0, 24000);
    page.on('console', message => { if (consoleEvents.length < 50 && ['error', 'warning'].includes(message.type())) consoleEvents.push({ type: message.type(), message: sanitize(message.text()).slice(0, 300) }); });
    page.on('pageerror', error => { if (consoleEvents.length < 50) consoleEvents.push({ type: 'pageerror', message: sanitize(error.message).slice(0, 300) }); });
    context.on('request', traffic.record);
    const locate = target => target.role ? page.getByRole(target.role, { name: target.name, exact: true }) : page.getByText(target.text, { exact: true }).filter({ visible: true }).first();
    const layout = () => page.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight,
      controls: [...document.querySelectorAll('button,input,[role="button"],[role="radio"],[role="heading"]')].filter(element => element.getBoundingClientRect().width && element.getBoundingClientRect().height).slice(0, 60).map(element => {
        const rect = element.getBoundingClientRect(); const style = getComputedStyle(element);
        return { role: element.getAttribute('role') ?? element.tagName.toLowerCase(), label: (element.getAttribute('aria-label') ?? element.getAttribute('placeholder') ?? element.textContent ?? '').slice(0, 120), x: rect.x, y: rect.y, width: rect.width, height: rect.height, color: style.color, background: style.backgroundColor, fontSize: style.fontSize, disabled: element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true' };
      }) }));
    for (const step of observation.plan) {
      let actual;
      if (observation.probeFailure && step.id === observation.probeFailure) {
        observed(step.id, false);
        await expect(page.getByText('Governance deliberate absent marker', { exact: true })).toBeVisible({ timeout: 1000 });
      }
      if (step.op === 'goto') {
        const url = `${origin}${step.path}`; assertAppUrl(url, port); await page.goto(url, { timeout: 240000 });
      } else if (step.op === 'click') await locate(step.target).click();
      else if (step.op === 'account') await openAccountSection({ page, expect, action, record: false });
      else if (step.op === 'fill') await locate(step.target).fill(step.value);
      else if (step.op === 'press') await locate(step.target).press(step.key);
      else if (step.op === 'back') await page.goBack();
      else if (step.op === 'reload') await page.reload();
      else if (step.op === 'viewport') await page.setViewportSize({ width: step.width, height: step.height });
      else if (step.op === 'sign-in') {
        requireValue(credentials, 'Owned synthetic credentials unavailable.');
        await page.getByRole('textbox', { name: 'Email', exact: true }).fill(credentials.NS_EMAIL);
        await page.getByRole('textbox', { name: 'Mật khẩu', exact: true }).fill(credentials.NS_PASSWORD);
        const token = page.waitForResponse(response => response.url() === `${canary.origin}/auth/v1/token?grant_type=password` && response.request().method() === 'POST');
        const terms = awaitTermsRead(page);
        terms.catch(() => undefined);
        await press('Đăng nhập'); const response = await token;
        requireValue(response.status() === 200, `Canary sign-in returned ${response.status()}.`);
        const session = await response.json();
        const actor = { role: session.user?.app_metadata?.test_role, browserContext, subjectDigest: typeof session.user?.id === 'string' ? digest(session.user.id) : null, ownedRun: session.user?.app_metadata?.test_run };
        observation.authentication?.({ at: new Date().toISOString(), source: 'initial-password-response', actorProof: actor });
        observation.actor(actor);
        await settleTerms({ page, expect, read: terms });
      } else if (step.op === 'checkpoint') {
        await capture(step.id);
        const snapshot = sanitize(await page.locator('body').ariaSnapshot());
        const measured = await layout();
        measured.controls = measured.controls.map(control => ({ ...control, label: sanitize(control.label) }));
        observation.inspect({ id: step.id, at: new Date().toISOString(), url: page.url(), screenshot: screenshots.at(-1), viewport: page.viewportSize(), accessibility: snapshot, layout: measured, console: [...consoleEvents], network: [...network], requestCounts: { auth: traffic.auth(), protectedRpc: traffic.protectedRpc() }, source: 'actual-guarded-browser-dom' });
      } else {
        try {
          if (step.op === 'visible') await expect(locate(step.target)).toBeVisible();
          else if (step.op === 'hidden') await expect(locate(step.target)).toBeHidden();
          else if (step.op === 'disabled') await expect(locate(step.target)).toBeDisabled();
          else if (step.op === 'enabled') await expect(locate(step.target)).toBeEnabled();
          else if (step.op === 'value') await expect(locate(step.target)).toHaveValue(step.value);
          else if (step.op === 'attribute') {
            if (step.attribute === 'type') await expect(locate(step.target)).toHaveJSProperty('type', step.value);
            else await expect(locate(step.target)).toHaveAttribute(step.attribute, step.value);
          }
          else if (step.op === 'url') await expect(page).toHaveURL(`${origin}${step.path}`);
          else if (step.op === 'no-auth-requests') requireValue(traffic.auth() === 0, 'Unexpected authentication submission.');
          else if (step.op === 'no-protected-requests') requireValue(traffic.protectedRpc() === 0, 'Unexpected protected RPC request.');
          else if (step.op === 'layout') { const measured = await layout(); requireValue(measured.scrollWidth <= measured.width + 1, 'App horizontal viewport overflow.'); }
          else if (step.op === 'owned-session') {
            const current = await observeOwnedSession(page, { userId: observation.userId, role: observation.role, accountRun: observation.accountRun, browserContext, port });
            observation.sessionCheck({ assertion: step.id, ...current });
            observation.actor(current.actorProof);
          }
          else if (step.op === 'origins') requireValue(requests.length > 0 && requests.every(item => item.allowed), 'Unapproved or missing observed request origins.');
          else throw new Error('Unsupported UI assertion.');
          actual = true;
        } catch (error) { observed(step.id, false); throw error; }
        observed(step.id, actual);
      }
      if (actual === undefined) observation.action(step.id, step);
    }
    requireValue(requests.length > 0 && requests.every(item => item.allowed), 'Unapproved or missing observed request origins.');
    const origins = [...new Set(requests.filter(item => item.allowed).map(item => new URL(item.url).origin))];
    observation.origins(origins);
    return { browser: browser.version(), checks, screenshots, allowedRequestOrigins: origins, blockedProbes: 0 };
  }
  try {
    observation?.browserStarted(browserContext);
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
    observation?.actor({ role: 'guest', browserContext, subjectDigest: null, ownedRun: null });
    await guardContext(context, allowedBrowserOrigins(port), (url, allowed) => requests.push({ url, allowed }));
    if (observation) await context.route(`${canary.origin}/functions/v1/**`, route => {
      requests.push({ url: route.request().url(), allowed: false });
      return route.abort('blockedbyclient');
    });
    if (observation?.plan) await context.route(`${canary.origin}/auth/v1/**`, route => {
      const request = route.request(); const url = new URL(request.url());
      if (request.method() === 'POST' && !(url.pathname === '/auth/v1/token' && url.search === '?grant_type=password') && url.pathname !== '/auth/v1/logout') {
        requests.push({ url: request.url(), allowed: false });
        return route.abort('blockedbyclient');
      }
      return route.fallback();
    });
    page = await context.newPage();
    page.setDefaultTimeout(90000);
    if (observation?.plan) return await driveSteps(context);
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
    await openAccountSection({ page, expect, action });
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
      const terms = awaitTermsRead(page);
      terms.catch(() => undefined);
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
      await settleTerms({ page, expect, read: terms });
      await expect(page.getByRole('textbox', { name: 'Nhắn Kael' })).toBeVisible();
      await openAccountSection({ page, expect, action });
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
    try { await browser.close(); observation?.browserClosed(browserContext); }
    catch (error) { observation?.browserCloseFailed(browserContext); throw error; }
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
  const deps = { load: loadContract, runtime: readVerificationRuntime, identity: verificationIdentity, accounts: (action, run) => testAccounts(action, run, 'hosted-canary'), secrets: (run, role) => canarySecrets(run, role), portAvailable: assertPreviewPortAvailable, preview: startPreview, doctor: verificationDoctor, drive: driveApplication, write: writeJson, ...overrides };
  const { contract, approval, contractDigest } = deps.load(options.contract, options.approval);
  if (contract.schema_version === 2 && options['probe-failure']) requireValue(contract.scenarios.some(scenario => scenario.assertions.some(assertion => assertion.id === options['probe-failure'])), 'Unknown controlled failure assertion.');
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
  const cleanup = { browser: 'NONE_STARTED', browserLifecycles: [], preview: 'NOT_STARTED', syntheticAccounts: 'NONE_CREATED', ownedRuns: [], absenceProofs: [] };
  const finishBrowser = (id, state) => {
    const lifecycle = cleanup.browserLifecycles.find(item => item.id === id);
    requireValue(lifecycle, 'Unknown browser lifecycle.');
    if (state === 'FAILED' || lifecycle.state === 'OPEN') lifecycle.state = state;
    cleanup.browser = cleanup.browserLifecycles.every(item => item.state === 'CLOSED') ? 'CLOSED' : 'FAILED';
  };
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
      const sessionChecks = [];
      const authenticationEvents = [];
      if (prerequisite) { row.state = 'BLOCKED'; row.reason = prerequisite; continue; }
      if (contract.schema_version === 1 && !['M07', 'M08', 'M09'].includes(scenario.id)) { row.state = 'BLOCKED'; row.reason = 'No reviewed legacy runner for this scenario.'; continue; }
      const checkpoints = [];
      try {
        let credentials;
        let userId;
        if (scenario.actor !== 'guest') {
          if (!accountRun) {
            accountRun = (await deps.accounts('create')).run;
            cleanup.ownedRuns.push(accountRun);
            await deps.accounts('provision', accountRun);
          }
          const list = await deps.accounts('list', accountRun);
          userId = list.accounts.find(item => item.role === scenario.actor && item.present)?.userId;
          requireValue(userId, 'Owned actor unavailable.');
          credentials = deps.secrets(accountRun, scenario.actor);
        }
        const observation = {
          directory: output, run, nonce, scenario: scenario.id, userId, accountRun, role: scenario.actor, plan: scenario.steps,
          probeFailure: contract.schema_version === 2 ? options['probe-failure'] : options['probe-failure'] === 'M10' && scenario.id === 'M07',
          browserStarted: id => {
            requireValue(uuidPattern.test(id) && !cleanup.browserLifecycles.some(item => item.id === id), 'Invalid browser lifecycle.');
            cleanup.browserLifecycles.push({ id, scenario: scenario.id, state: 'OPEN' });
            cleanup.browser = 'FAILED';
          },
          browserClosed: id => finishBrowser(id, 'CLOSED'),
          browserCloseFailed: id => finishBrowser(id, 'FAILED'),
          sessionCheck: value => sessionChecks.push(value),
          authentication: value => authenticationEvents.push(value),
          actor: value => { actorProof = value; },
          action: (action, step) => events.push({ sequence: events.length, action, at: new Date().toISOString(), ...(step ? { step } : {}) }),
          assertion: (id, actual) => assertions.push({ id, expected: true, actual }),
          origins: values => { origins = values; },
          inspect: value => checkpoints.push(value),
        };
        const result = await deps.drive({ mode: scenario.actor !== 'guest' ? 'authenticated' : 'guest', port, credentials, observation });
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
        for (const [type, contents] of [['runner-action-trace', { events, error: row.reason }], ['actual-assertions', { assertions, actorProof, sessionChecks, authenticationEvents }], ['origin-observation', { origins }], ...(contract.schema_version === 2 ? [['ui-inspection', { checkpoints }]] : [])]) {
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
    schema_version: contract.schema_version, mission: contract.mission_id, contractDigest, approvalSource: approval.source, run, nonce, attempt: 1, parent: null, mode: options.mode,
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
  if (command === 'contract') return { status: 'PASS', digest: loaded.contractDigest, scenarios: loaded.contract.scenarios.map(item => item.id), requirements: loaded.contract.requirements.map(item => item.id), approvalTrust: loaded.approval.trust ?? 'authorized-mission-local-reference', activeEnforcement: loaded.contract.schema_version === 2 ? 'DEFERRED_BY_FOUNDER_SCOPE' : 'BLOCKED' };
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
  if (loaded.contract.schema_version === 1) return { status: aggregateVerification([local.status, independent.status, 'BLOCKED']), functional: local, independent, activeEnforcement: 'BLOCKED', releaseAuthorization: 'NOT_GRANTED', reason: 'Original security scope requires independently controlled protection; historical criteria are unchanged.' };
  return { status: aggregateVerification([local.status, ...(options.independent || loaded.contract.independent_verification === 'required' ? [independent.status] : [])]), functional: local, independent: options.independent || loaded.contract.independent_verification === 'required' ? independent : { status: 'NOT_REQUIRED_BY_CONTRACT' }, activeEnforcement: 'DEFERRED_BY_FOUNDER_SCOPE', claudeLiveDiscovery: 'DEFERRED_BY_FOUNDER_SCOPE', releaseAuthorization: 'NOT_GRANTED', sourceTrust: 'local-collector-shared-privileges', independentPrivileges: false };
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
