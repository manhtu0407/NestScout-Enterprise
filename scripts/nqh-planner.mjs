import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { root } from './tool-path.mjs';
import { git } from './repository-files.mjs';
import { canonicalJson, digestText } from './nqh-common.mjs';

export const impactModes = Object.freeze(['targeted', 'extended', 'full']);
export const modeRank = Object.freeze({ targeted: 0, extended: 1, full: 2 });
export const verdictNames = Object.freeze(['PASS', 'FAIL', 'BLOCKED', 'NOT_RUN']);
export const verdictExitCodes = Object.freeze({ PASS: 0, FAIL: 1, BLOCKED: 2, NOT_RUN: 3 });
export const resultSchemaVersion = 2;
export const resultKind = 'nestscout-quality-result';

export const executionPolicy = Object.freeze({ scheduling: 'sequential', retries: 0, parallelism: 1, failurePolicy: 'continue-with-dependencies' });
const cargoStable = 'cargo +1.90.0 test --locked';
const financeDatabaseTests = Object.freeze([
  'supabase/tests/database/finance-checkout.test.sql',
  'supabase/tests/database/finance-founder-policy.test.sql',
  'supabase/tests/database/finance-withdrawal.test.sql',
  'supabase/tests/database/worker-payout-accounting.test.sql',
  'supabase/tests/database/worker-payout-revalidation.test.sql',
]);
const financeRustManifest = 'services/finance/Cargo.toml';
const liveProviderExclusion = Object.freeze({ id: 'kael-live-provider', reason: 'Paid live provider execution needs separate owner authorization and is selected only by the explicit --kael-live option.' });
const intentionalExclusions = Object.freeze([
  { id: 'edge-vision-wasm', reason: 'The WASM artifact check can pass against an artifact that was not built from the current source, so it is not selected until a rebuild under a verified linker is recorded.' },
]);
export const suiteDefinitions = Object.freeze({
  'check-test-selection': { component: 'repository', tier: 'governance', command: 'npm run check:test-selection', environment: 'local', requires: [], covers: [] },
  'check-languages': { component: 'repository', tier: 'governance', command: 'npm run check:languages', environment: 'local', requires: [], covers: [] },
  'critical-mobile': { component: 'apps/mobile', tier: 'critical', environment: 'local', requires: [], covers: [], dynamic: 'mobile', invariant: true, registry: 'product' },
  'critical-admin': { component: 'apps/admin', tier: 'critical', invariant: true, command: 'npm run test:admin', environment: 'local', requires: [], covers: [] },
  'critical-scripts': { component: 'scripts', tier: 'critical', environment: 'local', requires: [], covers: [], dynamic: 'scripts', invariant: true, registry: 'product' },
  'database-reset': { component: 'supabase', tier: 'critical', stateful: true, command: 'npm run db:reset', environment: 'local-supabase', requires: ['docker', 'local-stack'], covers: [] },
  'database-pgtap': { component: 'supabase', tier: 'critical', stateful: true, command: 'npm run db:test', environment: 'local-supabase', requires: ['docker', 'local-stack'], covers: [], dependsOn: ['database-reset'], registry: 'finance-database' },
  'finance-rust': { component: 'services/finance', tier: 'critical', stateful: true, registry: 'finance-rust', command: `${cargoStable} --manifest-path ${financeRustManifest}`, environment: 'local', requires: ['cargo', 'linker'], covers: [] },
  'supabase-verify': { component: 'supabase', tier: 'impact', command: 'npm run verify:supabase', environment: 'local', requires: [], covers: [] },
  'database-types': { component: 'supabase', tier: 'impact', command: 'npm run typecheck:db', environment: 'local', requires: [], covers: [] },
  'mobile-related': { component: 'apps/mobile', tier: 'impact', environment: 'local', requires: [], covers: [], dynamic: 'mobile-related' },
  'mobile-testing': { component: 'apps/mobile', tier: 'impact', command: 'npm exec --workspace apps/mobile -- jest --ci src/testing', environment: 'local', requires: [], covers: [] },
  'typecheck-kael': { component: 'services/kael-core', tier: 'extended', command: 'npm run typecheck:kael', environment: 'local', requires: [], covers: [] },
  'kael-deterministic': { component: 'services/kael-core', tier: 'extended', command: 'node scripts/run-tests.mjs scripts/kael-core.test.mjs scripts/kael-evaluation.test.mjs scripts/kael-knowledge.test.mjs scripts/kael-live-evaluation.test.mjs scripts/kael-security-evaluation.test.mjs && npm run kael:knowledge:validate', environment: 'local', requires: [], covers: [] },
  'check-mobile': { component: 'apps/mobile', tier: 'extended', command: 'npm run check:mobile', environment: 'local', requires: [], covers: [] },
  'check-admin': { component: 'apps/admin', tier: 'extended', command: 'npm run check:admin', environment: 'local', requires: [], covers: [] },
  'kael-durable-rust': { component: 'services/kael-core', tier: 'extended', stateful: true, command: `${cargoStable} --manifest-path services/kael-core/durable/Cargo.toml`, environment: 'local', requires: ['cargo', 'linker'], covers: [] },
  'full-check': { component: 'repository', tier: 'full', command: 'npm run check', environment: 'local', requires: [], covers: ['check-mobile', 'check-admin', 'typecheck-kael', 'supabase-verify', 'database-types', 'mobile-related', 'mobile-testing'] },
  'verify-negative': { component: 'repository', tier: 'full', command: 'npm run verify:negative', environment: 'local', requires: [], covers: [] },
  'product-acceptance': { component: 'apps/mobile', tier: 'full', command: 'npm run verify:product', lane: { evidenceEnv: 'NESTSCOUT_EVIDENCE_PRODUCT', approval: true, approvalScope: 'canary-acceptance', details: 'product', artifacts: ['journeys.json', 'assertions.json'], screenshots: true }, external: 'Authorized Canary product acceptance runs npm run verify:product, which validates the approved contract, approval and candidate identity itself.', environment: 'hosted-canary', requires: ['product-inputs'], covers: [] },
  'kael-live-provider': { component: 'services/kael-core', tier: 'impact', command: null, lane: { evidenceEnv: 'NESTSCOUT_EVIDENCE_KAEL', approval: false, acceptedCommands: ['node scripts/kael-live-evaluation.mjs --execute'], details: 'kael', artifacts: ['evaluation-result.json', 'corpus.json', 'outputs.json'], screenshots: false, spend: true }, external: 'Paid live-provider evaluation runs under the existing kael-live-evaluation harness with its own authorization; its signed evidence package is supplied through NESTSCOUT_EVIDENCE_KAEL.', environment: 'live-provider', requires: ['live-spend-limit'], covers: [] },
  'native-ios-acceptance': { component: 'apps/mobile', tier: 'full', command: 'node scripts/check-test-selection.mjs --native-acceptance', lane: { evidenceEnv: 'NESTSCOUT_EVIDENCE_NATIVE', evidenceOnly: true, approval: false, details: 'native', artifacts: ['build.log', 'test-results.json', 'runtime.json'], screenshots: false }, external: 'Native iOS acceptance runs on a macOS host with Xcode; its signed evidence package is supplied through NESTSCOUT_EVIDENCE_NATIVE.', environment: 'native-ios', requires: ['macos-xcode'], covers: [] },
});
const mobilePrefix = 'apps/mobile/';
const mobileSource = /^apps\/mobile\/src\/(?!testing\/)[A-Za-z0-9._/-]+\.tsx?$/;
const testPath = /^[A-Za-z0-9._/-]+$/;
const sharedFoundation = /^(?:supabase\/(?:migrations|tests|functions)\/|apps\/(?:mobile|admin)\/src\/lib\/)/;
const fullCheckPaths = /^services\//;
const impactRules = Object.freeze([
  { when: /^supabase\/(?:migrations|tests)\//, run: ['supabase-verify', 'database-types', 'database-reset', 'database-pgtap'] },
  { when: /^supabase\/functions\//, run: ['supabase-verify', 'database-types', 'database-reset', 'database-pgtap'] },
  { when: /^apps\/admin\/src\/lib\/[^/]+\.ts$/, run: ['critical-admin'] },
  { when: /^services\/finance\//, run: ['finance-rust'] },
  { when: /^services\/kael-core\/durable\//, run: ['kael-durable-rust'] },
  { when: /^services\/kael-core\/src\//, run: ['typecheck-kael', 'kael-deterministic'] },
]);

const defaultExists = file => existsSync(path.join(root, file));
const fullCheckScript = 'check';
const unscopedJestFlags = new Set(['--ci', '--runInBand', '-i', '--silent', '--verbose', '--passWithNoTests', '--no-cache', '--coverage']);
const shellControl = /[;|&#()<>`$'"\\{}%^\r\n]/;
const shellReserved = new Set(['!', 'exit', 'return', 'builtin', 'command', 'eval', 'exec', 'source', 'cd', 'set', 'export', 'trap', 'break', 'continue', 'shift', 'if', 'then', 'else', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'function', 'time']);

export function readPackageScripts(repository = root) {
  const manifest = JSON.parse(readFileSync(path.join(repository, 'package.json'), 'utf8'));
  const workspaces = Object.fromEntries((manifest.workspaces ?? []).map(workspace => [workspace, JSON.parse(readFileSync(path.join(repository, workspace, 'package.json'), 'utf8')).scripts ?? {}]));
  return { root: manifest.scripts ?? {}, workspaces };
}

export function fullCheckInvocations(packages) {
  const invoked = [];
  const visit = (name, scope, chain) => {
    const scripts = scope === null ? packages.root : packages.workspaces[scope];
    const key = `${scope ?? 'root'}:${name}`;
    const body = scripts?.[name];
    if (typeof body !== 'string') throw new Error(`npm script ${name} is not defined${scope === null ? '' : ` in ${scope}`}`);
    if (chain.includes(key)) throw new Error(`npm script ${name} refers back to itself`);
    for (const raw of body.split('&&')) {
      const segment = raw.trim().replace(/\s+/g, ' ');
      const program = segment.split(' ')[0];
      if (shellControl.test(raw) || !/^[A-Za-z][\w.-]*$/.test(program) || shellReserved.has(program)) throw new Error(`npm script ${name} uses shell syntax the coverage proof does not read: ${raw.trim()}`);
      invoked.push({ scope, text: segment });
      const reference = /^npm run (\S+)(?: --workspace (\S+))?$/.exec(segment);
      if (reference) visit(reference[1], reference[2] ?? scope, [...chain, key]);
      const exec = /^npm exec --workspace (\S+) -- (.+)$/.exec(segment);
      if (exec) invoked.push({ scope: exec[1], text: exec[2] });
    }
  };
  visit(fullCheckScript, null, []);
  return invoked;
}

function isUnscopedJest(text) {
  const [program, ...args] = text.split(' ');
  return program === 'jest' && args.every(argument => unscopedJestFlags.has(argument));
}

function coverageDefect(definition, invoked, exists) {
  if (definition.dynamic === 'mobile-related') {
    return invoked.some(entry => entry.scope === 'apps/mobile' && isUnscopedJest(entry.text)) ? null : 'needs an unscoped jest run in apps/mobile, which full-check does not invoke';
  }
  const scoped = /^npm exec --workspace (\S+) -- jest(?: (.+))?$/.exec(definition.command ?? '');
  if (scoped) {
    const [, workspace, rest = ''] = scoped;
    if (!invoked.some(entry => entry.scope === workspace && isUnscopedJest(entry.text))) return `needs an unscoped jest run in ${workspace}, which full-check does not invoke`;
    const absent = rest.split(' ').filter(argument => argument.length > 0 && !argument.startsWith('-')).filter(target => !exists(path.posix.join(workspace, target)));
    return absent.length ? `scoped paths do not exist: ${absent.join(', ')}` : null;
  }
  if (typeof definition.command !== 'string') return 'declares no command that full-check could invoke';
  return invoked.some(entry => entry.scope === null && entry.text === definition.command) ? null : `${definition.command} is not invoked by npm run ${fullCheckScript}`;
}

export function proveFullCheckCoverage(options = {}) {
  const covers = options.covers ?? suiteDefinitions['full-check'].covers;
  const definitions = options.definitions ?? suiteDefinitions;
  const exists = options.exists ?? defaultExists;
  let invoked;
  try {
    invoked = fullCheckInvocations(options.packages ?? readPackageScripts());
  } catch (cause) {
    return { proven: [], unproven: covers.map(id => ({ id, reason: `full-check cannot be expanded: ${cause.message}` })) };
  }
  const proven = [];
  const unproven = [];
  for (const id of covers) {
    const definition = definitions[id];
    const defect = definition ? coverageDefect(definition, invoked, exists) : 'no suite definition';
    if (defect === null) proven.push(id);
    else unproven.push({ id, reason: defect });
  }
  return { proven, unproven };
}

export const declaredFullCheckCovers = Object.freeze([...suiteDefinitions['full-check'].covers]);
const fullCheckCoverage = proveFullCheckCoverage();
const fullCovered = new Set(fullCheckCoverage.proven);

export function readFeatureMap(file = path.join(root, 'scripts/product-feature-map.json')) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function registryDefinition() {
  return {
    schema_version: resultSchemaVersion,
    suites: Object.entries(suiteDefinitions).map(([id, definition]) => ({ id, ...definition })),
    impact_rules: impactRules.map(rule => ({ when: rule.when.source, run: rule.run })),
    shared_foundation: sharedFoundation.source,
    intentional_exclusions: intentionalExclusions,
    execution_policy: executionPolicy,
    verdict_exit_codes: verdictExitCodes,
    finance_database_tests: financeDatabaseTests,
    finance_rust_manifest: financeRustManifest,
  };
}

export function registryDigest() {
  return digestText(canonicalJson(registryDefinition()));
}

export function requiredSuiteIds(mode) {
  if (!impactModes.includes(mode)) throw new Error(`Use one test impact mode: ${impactModes.join(', ')}.`);
  const ids = Object.entries(suiteDefinitions).filter(([, definition]) => {
    if (definition.tier === 'governance' || definition.invariant === true) return true;
    if (mode === 'targeted') return false;
    if (definition.stateful === true) return mode === 'full';
    if (definition.tier === 'extended') return true;
    return mode === 'full' && definition.tier !== 'impact';
  }).map(([id]) => id);
  return mode === 'full' ? ids.filter(id => !fullCovered.has(id)) : ids;
}

export function withDependencies(ids) {
  const reached = new Set(ids);
  for (const id of reached) for (const dependency of suiteDefinitions[id]?.dependsOn ?? []) reached.add(dependency);
  return [...reached];
}

function productRegistry(featureMap, exists) {
  if (featureMap?.schema_version !== 1 || !Array.isArray(featureMap.features) || featureMap.features.length === 0) {
    throw new Error('product feature map has an unsupported schema');
  }
  const tests = new Set();
  for (const feature of featureMap.features) {
    if (typeof feature?.id !== 'string' || !Array.isArray(feature.tests) || feature.tests.length === 0
      || feature.tests.some(test => typeof test !== 'string' || !testPath.test(test))) {
      throw new Error(`feature ${feature?.id ?? '(unnamed)'} lists no valid test paths`);
    }
    for (const test of feature.tests) tests.add(test);
  }
  const sorted = [...tests].sort();
  const missing = sorted.filter(test => !exists(test));
  if (missing.length) throw new Error(`critical tests are missing: ${missing.join(', ')}`);
  const mobile = sorted.filter(test => test.startsWith(mobilePrefix)).map(test => test.slice(mobilePrefix.length));
  const scripts = sorted.filter(test => test.startsWith('scripts/') && /\.test\.mjs$/.test(test));
  const unrunnable = sorted.filter(test => !(test.startsWith(mobilePrefix) || test.startsWith('apps/admin/') || scripts.includes(test)));
  if (unrunnable.length) throw new Error(`critical tests have no runner: ${unrunnable.join(', ')}`);
  return {
    'critical-mobile': mobile.length ? `npm exec --workspace apps/mobile -- jest --ci --findRelatedTests ${mobile.join(' ')}` : null,
    'critical-scripts': scripts.length ? `node scripts/run-tests.mjs ${scripts.join(' ')}` : null,
    count: sorted.length,
  };
}

function attempt(build) {
  try {
    return { ok: true, value: build() };
  } catch (cause) {
    return { ok: false, reason: cause.message };
  }
}

const registryNames = Object.freeze(['product', 'finance-database', 'finance-rust']);

function financeRegistries(exists) {
  return {
    'finance-database': attempt(() => {
      const missing = financeDatabaseTests.filter(test => !exists(test));
      if (missing.length) throw new Error(`finance invariant pgTAP files are missing: ${missing.join(', ')}`);
      return { count: financeDatabaseTests.length };
    }),
    'finance-rust': attempt(() => {
      if (!exists(financeRustManifest)) throw new Error(`finance invariant Rust manifest is missing: ${financeRustManifest}`);
      return { count: 1 };
    }),
  };
}

function resolveRegistries(featureMap, exists) {
  return { product: attempt(() => productRegistry(featureMap, exists)), ...financeRegistries(exists) };
}

export function impactedVerification(files, exists = defaultExists, options = {}) {
  const requested = options.mode ?? 'targeted';
  if (!impactModes.includes(requested)) throw new Error(`Use one test impact mode: ${impactModes.join(', ')}.`);
  let featureMap = options.featureMap;
  if (featureMap === undefined) {
    try {
      featureMap = readFeatureMap();
    } catch {
      featureMap = null;
    }
  }
  const reasons = [];
  const registries = resolveRegistries(featureMap, exists);
  const unusable = new Set(registryNames.filter(name => !registries[name].ok));
  for (const name of unusable) reasons.push(`${name} registry unusable: ${registries[name].reason}`);
  for (const item of fullCheckCoverage.unproven) reasons.push(`full-check does not prove ${item.id}: ${item.reason}`);
  let mode = requested;
  if (requested === 'full') reasons.push('full mode requested');
  if (requested === 'extended') reasons.push('extended mode requested');
  const impact = new Map();
  const addImpact = (id, file) => {
    if (!impact.has(id)) impact.set(id, []);
    impact.get(id).push(file);
  };
  const mobileFiles = [];
  const ordered = [...files].sort();
  if (requested !== 'full') {
    if (ordered.length === 0) {
      mode = 'full';
      reasons.push('no changed files, so the selection cannot prove coverage');
    }
    for (const file of ordered) {
      if (!exists(file)) {
        mode = 'full';
        reasons.push(`${file} is deleted or unresolved`);
        continue;
      }
      if (fullCheckPaths.test(file)) {
        mode = 'full';
        reasons.push(`${file} is outside the mobile, Supabase and admin paths, so the full check runs`);
      }
      if (sharedFoundation.test(file) && mode === 'targeted') {
        mode = 'extended';
        reasons.push(`shared foundation changed: ${file}`);
      }
      if (mobileSource.test(file)) {
        mobileFiles.push(file.slice(mobilePrefix.length));
        continue;
      }
      const rule = impactRules.find(item => item.when.test(file));
      if (!rule) {
        mode = 'full';
        reasons.push(`${file} has no owning verification rule`);
        continue;
      }
      for (const id of rule.run) addImpact(id, file);
    }
  }
  if (mobileFiles.length) {
    addImpact('mobile-related', `${mobileFiles.length} mobile source file(s)`);
    addImpact('mobile-testing', `${mobileFiles.length} mobile source file(s)`);
  }
  const product = registries.product.ok ? registries.product.value : null;
  const dynamicCommands = {
    'critical-mobile': product?.['critical-mobile'] ?? null,
    'critical-scripts': product?.['critical-scripts'] ?? null,
    'mobile-related': mobileFiles.length ? `npm exec --workspace apps/mobile -- jest --ci --findRelatedTests ${mobileFiles.join(' ')}` : null,
  };
  if (options.kaelLive) addImpact('kael-live-provider', 'explicit --kael-live opt-in');
  const required = requiredSuiteIds(mode);
  for (const [id, definition] of Object.entries(suiteDefinitions)) {
    if (unusable.has(definition.registry) && !required.includes(id)) required.push(id);
  }
  const base = new Set([...required, ...impact.keys()]);
  const reached = new Set(withDependencies([...base].filter(id => !unusable.has(suiteDefinitions[id]?.registry))));
  for (const id of reached) if (!base.has(id)) addImpact(id, 'dependency of a selected suite');
  const orderedIds = Object.keys(suiteDefinitions).filter(id => reached.has(id));
  const excluded = [...(options.kaelLive ? [] : [liveProviderExclusion]), ...intentionalExclusions].map(item => ({ ...item }));
  const suites = [];
  for (const id of orderedIds) {
    const definition = suiteDefinitions[id];
    const isRequired = required.includes(id);
    if (!isRequired && !impact.has(id)) continue;
    if (unusable.has(definition.registry)) continue;
    if (!isRequired && mode === 'full' && fullCovered.has(id)) {
      excluded.push({ id, reason: 'covered by full-check in full mode' });
      continue;
    }
    const command = definition.dynamic ? dynamicCommands[id] : definition.command;
    if (definition.dynamic && command === null) continue;
    const suiteReasons = [];
    if (isRequired) {
      if (definition.tier === 'governance') suiteReasons.push('governance: required in every mode');
      else if (definition.invariant === true) suiteReasons.push(`invariant: required in every mode, read-only and bounded${definition.dynamic === 'mobile' && product ? ` (${product.count} product feature tests registered)` : ''}`);
      else if (definition.tier === 'critical') suiteReasons.push(`critical: ${mode} mode`);
      else if (definition.tier === 'extended') suiteReasons.push(`extended: ${mode} mode`);
      else suiteReasons.push('full: full mode');
    }
    if (id === 'database-pgtap') suiteReasons.push(`critical: finance invariant pgTAP files ${financeDatabaseTests.map(file => path.posix.basename(file)).join(', ')}`);
    if (id === 'finance-rust') suiteReasons.push(`critical: finance invariant Rust tests in ${path.posix.dirname(financeRustManifest)}`);
    for (const file of impact.get(id) ?? []) suiteReasons.push(`impact: ${file}`);
    suites.push({
      id,
      component: definition.component,
      tier: definition.tier,
      environment: definition.environment,
      command: command ?? null,
      requires: [...definition.requires],
      dependsOn: [...(definition.dependsOn ?? [])],
      external: definition.external ?? null,
      lane: definition.lane ?? null,
      registryCommand: definition.command ?? null,
      reasons: suiteReasons,
    });
  }
  return {
    requested_mode: requested,
    mode,
    full: mode === 'full',
    reasons,
    commands: suites.filter(suite => suite.command !== null).map(suite => suite.command),
    suites,
    required,
    excluded,
    registry: { digest: registryDigest(), critical_inputs_sha256: digestText(canonicalJson(featureMap ?? null)) },
  };
}

export function changedFiles(repository, base) {
  const tracked = git(repository, ['diff', '--no-renames', '--name-only', '--diff-filter=ACMRD', '-z', base, '--']).split('\0');
  const untracked = git(repository, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0');
  return [...new Set([...tracked, ...untracked].filter(Boolean))];
}

function hashUntracked(hash, target) {
  const stats = lstatSync(target);
  if (stats.isSymbolicLink()) hash.update(readlinkSync(target));
  else if (stats.isFile()) hash.update(readFileSync(target));
  else if (stats.isDirectory()) {
    for (const name of readdirSync(target).sort()) {
      hash.update(`\0${name}\0`);
      hashUntracked(hash, path.join(target, name));
    }
  }
}

export function diffDigest(repository, base) {
  const hash = createHash('sha256').update(git(repository, ['diff', '--binary', '--no-color', base, '--']));
  const untracked = git(repository, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean).sort();
  for (const file of untracked) {
    hash.update(`\0${file}\0`);
    hashUntracked(hash, path.join(repository, file));
  }
  return hash.digest('hex');
}
