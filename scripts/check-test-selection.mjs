import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { localStackNotStartedMessage } from './supabase-local.mjs';
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { git, repositoryFiles } from './repository-files.mjs';
import { checkPath } from './check-hygiene.mjs';
import { root } from './tool-path.mjs';

const runners = ['verify:foundation', 'verify:supabase', 'verify:negative', 'db:mcp:test'];
const requiredChecks = [
  'check:reserved', 'check:hygiene', 'check:comments', 'check:format', 'check:languages', 'check:metadata', 'lint:markdown',
  'lint:yaml', 'lint:workflows', 'scan:secrets', 'verify:supabase',
  'typecheck:db', 'typecheck:kael', 'verify:foundation', 'check:test-selection', 'check:capabilities', 'check:lessons', 'check:skills',
  'check:mobile', 'check:admin',
];
const testName = /\.(?:test|spec)\.mjs$/i;
const reporterPath = 'scripts/test-integrity-reporter.mjs';
const runnerPath = 'scripts/run-tests.mjs';
const mobileManifestPath = 'apps/mobile/package.json';
const mobileTestGlob = /^\*\*\/src\/\*\*\/\*\.test\.tsx?$/;
const applicationTest = /^apps\/.+\.test\.tsx?$/;
const applicationSource = /^apps\/.+\.(?:tsx?|mjs|cjs|js)$/;
const adminManifestPath = 'apps/admin/package.json';
const adminExecutedTest = /^apps\/admin\/src\/lib\/[^/]+\.test\.ts$/;
const adminTestFile = /^apps\/admin\/.+\.test\.[cm]?[jt]sx?$/;
const disabledTest = /\b(?:it|test|describe)\s*(?:\.\s*concurrent\s*)?\.\s*(?:skip|only|todo|failing)\b|\bx(?:it|test|describe)\b|\b(?:fit|fdescribe)\s*(?:\(|\.each\b)|\b(?:skip|todo)\s*:\s*(?!false\b)[^\s,}]|\bonly\s*:\s*true\b|\bt\.(?:skip|todo)\s*\(|\[\s*['"`](?:skip|only|todo)['"`]\s*\]|\{[^}]*\b(?:skip|only|todo)\b[^}]*\}\s*=\s*(?:it|test|describe)\b|\bjest\.retryTimes\s*\(|\bretryTimes\b/;
const filteringConfiguration = ['testPathIgnorePatterns', 'modulePathIgnorePatterns', 'projects', 'retryTimes', 'bail', 'testNamePattern', 'onlyChanged', 'findRelatedTests', 'testFailureExitCode', 'testRunner', 'globalSetup', 'globalTeardown', 'rootDir', 'testSequencer', 'reporters'];

function checkMobileTestDiscovery(current, state) {
  const manifest = current.find(item => item.file === mobileManifestPath);
  if (!manifest) throw new Error(state + ': ' + mobileManifestPath + ' missing');
  let mobile;
  try {
    mobile = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest.content));
  } catch {
    throw new Error(state + ': invalid ' + mobileManifestPath);
  }
  if (mobile?.scripts?.test !== 'jest --ci') throw new Error(state + ': mobile test command must be exactly jest --ci');
  const jest = mobile?.jest;
  if (jest?.preset !== 'jest-expo') throw new Error(state + ': mobile Jest must use the jest-expo preset');
  if (jest?.passWithNoTests !== false) throw new Error(state + ': mobile Jest must fail when it finds no tests');
  if (jest.roots !== undefined) throw new Error(state + ': mobile Jest roots must stay unset so diff review can evaluate test selection');
  const filtering = filteringConfiguration.filter(key => jest[key] !== undefined);
  if (filtering.length) throw new Error(state + ': mobile Jest must not filter, retry or stop early: ' + filtering.join(', '));
  if (jest.testRegex !== undefined || !Array.isArray(jest.testMatch) || jest.testMatch.length === 0
    || jest.testMatch.some(pattern => typeof pattern !== 'string' || !mobileTestGlob.test(pattern))) {
    throw new Error(state + ': mobile Jest testMatch must use rootDir-independent **/src/**/*.test.ts(x) globs');
  }
}

function checkAdminTestCommand(current, state) {
  const manifest = current.find(item => item.file === adminManifestPath);
  if (!manifest) throw new Error(state + ': ' + adminManifestPath + ' missing');
  let admin;
  try {
    admin = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest.content));
  } catch {
    throw new Error(state + ': invalid ' + adminManifestPath);
  }
  if (admin?.scripts?.test !== 'node --test src/lib/*.test.ts') throw new Error(state + ': admin test command must be exactly node --test src/lib/*.test.ts');
}

function selectedTests(scripts, state) {
  const selected = new Set();
  for (const runner of runners) {
    const value = scripts[runner];
    if (typeof value !== 'string') throw new Error(state + ': missing test runner ' + runner);
    const commands = value.split(' && ');
    if (runner === 'verify:negative') {
      if (commands.length !== 2 || commands[0] !== 'node scripts/verify-negative.mjs') {
        throw new Error(state + ': negative fixture verification must run before unit tests');
      }
    } else if (commands.length !== 1) throw new Error(state + ': unexpected test runner command ' + runner);
    const tokens = commands[commands.length - 1].split(' ');
    if (tokens.length < 3 || tokens[0] !== 'node' || tokens[1] !== runnerPath) {
      throw new Error(state + ': test runner must execute node ' + runnerPath + ': ' + runner);
    }
    for (const file of tokens.slice(2)) {
      try {
        if (!file.startsWith('scripts/') || !testName.test(file)) throw new Error('Expected a scripts test path.');
        checkPath(file);
      } catch (cause) {
        throw new Error(state + ': invalid or unsafe test target ' + file, { cause });
      }
      if (selected.has(file)) throw new Error(state + ': persistent test selected more than once: ' + file);
      selected.add(file);
    }
  }
  return selected;
}

export function checkTestSelection(repository = root) {
  const files = repositoryFiles(repository);
  for (const state of ['index', 'working']) {
    const current = files.filter(item => item.state === state);
    const manifest = current.find(item => item.file === 'package.json');
    if (!manifest) throw new Error(state + ': package.json missing');
    let packageFile;
    try {
      packageFile = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest.content));
    } catch {
      throw new Error(state + ': invalid package.json');
    }
    const scripts = packageFile?.scripts;
    if (!scripts || typeof scripts !== 'object') throw new Error(state + ': scripts are missing');
    if (scripts['check:test-selection'] !== 'node scripts/check-test-selection.mjs') {
      throw new Error(state + ': test-selection guard disabled');
    }
    if (typeof scripts.check !== 'string') throw new Error(state + ': aggregate check missing');
    const checks = scripts.check.split(' && ');
    if (checks.some(command => !/^npm run [a-z][a-z0-9:-]*$/.test(command))
      || new Set(checks).size !== checks.length) {
      throw new Error(state + ': unexpected, duplicated or masked aggregate check');
    }
    for (const check of requiredChecks) {
      if (!checks.includes('npm run ' + check)) throw new Error(state + ': mandatory check omitted: ' + check);
    }
    const selected = selectedTests(scripts, state);
    const present = new Set(current.map(item => item.file).filter(file => testName.test(file)));
    for (const file of present) if (!selected.has(file)) {
      throw new Error(state + ': unselected persistent test ' + file);
    }
    for (const file of selected) if (!present.has(file)) {
      throw new Error(state + ': missing selected persistent test ' + file);
    }
    for (const [file, label] of [[runnerPath, 'test runner script'], [reporterPath, 'test integrity reporter']]) {
      if (!current.some(item => item.file === file)) throw new Error(state + ': missing ' + label);
    }
    checkMobileTestDiscovery(current, state);
    checkAdminTestCommand(current, state);
    for (const item of current) {
      if (adminTestFile.test(item.file) && !adminExecutedTest.test(item.file)) {
        throw new Error(state + ': admin test outside the executed src/lib glob: ' + item.file);
      }
      const decoded = () => new TextDecoder('utf-8', { fatal: true }).decode(item.content);
      if (applicationTest.test(item.file) && disabledTest.test(decoded())) {
        throw new Error(state + ': skipped, focused, todo or retried application test: ' + item.file);
      }
      if (applicationSource.test(item.file) && !applicationTest.test(item.file) && /\bretryTimes\s*\(/.test(decoded())) {
        throw new Error(state + ': retried application test setup: ' + item.file);
      }
    }
  }
}

const testStem = /^(.+)\.(?:test|spec)\.(?:mjs|tsx?|sql)$/;
const unresolvedBase = /^0*$/;

export function targetBase(repository = root) {
  const given = process.env.BASE_SHA;
  if (given !== undefined && given !== '' && !unresolvedBase.test(given)) return given;
  try {
    return git(repository, ['merge-base', 'origin/main', 'HEAD']).trim();
  } catch {
    return null;
  }
}

function skipUnresolvedBase() {
  if (process.env.GITHUB_ACTIONS === 'true') throw new Error('No comparison base resolved for the pull request or push.');
}

export function checkNewTestSuites(repository = root, base = targetBase(repository)) {
  if (base === null) return skipUnresolvedBase();
  const added = git(repository, ['diff', '--cached', '--no-renames', '--name-only', '--diff-filter=A', '-z', base, '--']).split('\0').filter(Boolean);
  const present = git(repository, ['ls-files', '-z']).split('\0').filter(Boolean);
  for (const file of added) {
    const match = testStem.exec(path.posix.basename(file));
    if (!match) continue;
    const directory = path.posix.dirname(file);
    const siblings = present.filter(other => other !== file && path.posix.dirname(other) === directory);
    if (siblings.some(other => path.posix.basename(other).startsWith(`${match[1]}.`) && !testStem.test(path.posix.basename(other)))) continue;
    const owner = siblings.find(other => testStem.test(path.posix.basename(other)) && match[1].startsWith(`${testStem.exec(path.posix.basename(other))[1]}-`));
    if (owner) throw new Error(`New test suite ${file} fragments ${owner}; extend the owning suite instead of adding a file.`);
  }
}

const impactModes = Object.freeze(['targeted', 'extended', 'full']);
const modeRank = Object.freeze({ targeted: 0, extended: 1, full: 2 });
const verdictNames = Object.freeze(['PASS', 'FAIL', 'BLOCKED', 'NOT_RUN']);
const verdictExitCodes = Object.freeze({ PASS: 0, FAIL: 1, BLOCKED: 2, NOT_RUN: 3 });
const resultSchemaVersion = 2;
const resultKind = 'nestscout-quality-result';
const commandTimeoutMs = 60 * 60 * 1000;
const probeTimeoutMs = 2 * 60 * 1000;
const outputLimit = 200000;
const executionPolicy = Object.freeze({ scheduling: 'sequential', retries: 0, parallelism: 1, failurePolicy: 'continue-with-dependencies' });
const cargoStable = 'cargo +1.90.0 test --locked';
const financeDatabaseTests = Object.freeze([
  'supabase/tests/database/finance-checkout.test.sql',
  'supabase/tests/database/finance-founder-policy.test.sql',
  'supabase/tests/database/finance-withdrawal.test.sql',
  'supabase/tests/database/worker-payout-accounting.test.sql',
  'supabase/tests/database/worker-payout-revalidation.test.sql',
]);
const financeRustManifest = 'services/finance/Cargo.toml';
const intentionalExclusions = Object.freeze([
  { id: 'kael-live-provider', reason: 'Paid live provider execution needs separate owner authorization and is never selected automatically.' },
  { id: 'edge-vision-wasm', reason: 'The WASM artifact check can pass against an artifact that was not built from the current source, so it is not selected until a rebuild under a verified linker is recorded.' },
]);
const suiteDefinitions = Object.freeze({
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
  'check-mobile': { component: 'apps/mobile', tier: 'extended', command: 'npm run check:mobile', environment: 'local', requires: [], covers: [] },
  'check-admin': { component: 'apps/admin', tier: 'extended', command: 'npm run check:admin', environment: 'local', requires: [], covers: [] },
  'kael-durable-rust': { component: 'services/kael-core', tier: 'extended', stateful: true, command: `${cargoStable} --manifest-path services/kael-core/durable/Cargo.toml`, environment: 'local', requires: ['cargo', 'linker'], covers: [] },
  'full-check': { component: 'repository', tier: 'full', command: 'npm run check', environment: 'local', requires: [], covers: ['check-mobile', 'check-admin', 'typecheck-kael', 'supabase-verify', 'database-types', 'mobile-related', 'mobile-testing'] },
  'verify-negative': { component: 'repository', tier: 'full', command: 'npm run verify:negative', environment: 'local', requires: [], covers: [] },
  'product-acceptance': { component: 'apps/mobile', tier: 'full', command: 'npm run verify:product', external: 'Authorized Canary product acceptance runs npm run verify:product, which validates the approved contract, approval and candidate identity itself.', environment: 'hosted-canary', requires: ['product-inputs'], covers: [] },
  'native-ios-acceptance': { component: 'apps/mobile', tier: 'full', command: null, external: 'Native iOS acceptance has no runner in the repository; it needs a macOS host with Xcode and its own evidence.', environment: 'native-ios', requires: ['macos-xcode'], covers: [] },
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
  { when: /^services\/kael-core\/src\//, run: ['typecheck-kael'] },
]);
const activeRun = { child: null, stop: null, cancelled: false };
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
const commitPattern = /^[0-9a-f]{40}$/;
const digestPattern = /^[0-9a-f]{64}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const secretPatterns = Object.freeze([
  /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{12,}/,
  /\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{12,}/,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bxox[bp]-[A-Za-z0-9-]{10,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{8,}/,
]);
const keyedSecret = /(\b[\w.-]*(?:api[_-]?key|secret|token|password|passwd|authorization|service[_-]?role|bearer|credential)[\w.-]*["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',}]+/gi;

export function redactText(text) {
  const tokens = secretPatterns.reduce((value, pattern) => value.replace(new RegExp(pattern.source, 'g'), '[REDACTED]'), text);
  return tokens.replace(keyedSecret, '$1[REDACTED]');
}

export function createStreamRedactor(write, { holdBack = 512 } = {}) {
  let pending = '';
  const flush = final => {
    const newline = pending.lastIndexOf('\n') + 1;
    const cut = final ? pending.length : newline > 0 ? newline : Math.max(0, pending.length - holdBack * 2);
    if (cut <= 0) return;
    const keep = final || newline > 0 ? 0 : holdBack;
    write(redactText(pending.slice(0, cut - keep)));
    pending = pending.slice(cut - keep);
  };
  return { push(text) { pending += text; flush(false); }, end() { flush(true); } };
}

export function containsSecret(text) {
  return redactText(text) !== text;
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function digestText(text) {
  return createHash('sha256').update(text).digest('hex');
}

function isInside(file, directory) {
  const relative = path.relative(directory, file);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function lstatExists(file) {
  try {
    lstatSync(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function resolvedLocation(file) {
  const missing = [];
  let existing = path.resolve(file);
  while (!lstatExists(existing)) {
    missing.unshift(path.basename(existing));
    const parent = path.dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }
  try {
    return path.join(realpathSync.native(existing), ...missing);
  } catch {
    throw new Error('Quality evidence path cannot be resolved safely.');
  }
}

export function assertEvidenceOutsideRepository(file, repository = root) {
  if (isInside(resolvedLocation(file), realpathSync.native(repository))) throw new Error('Write quality evidence outside the repository.');
  return path.resolve(file);
}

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
  const required = requiredSuiteIds(mode);
  for (const [id, definition] of Object.entries(suiteDefinitions)) {
    if (unusable.has(definition.registry) && !required.includes(id)) required.push(id);
  }
  const base = new Set([...required, ...impact.keys()]);
  const reached = new Set(withDependencies([...base].filter(id => !unusable.has(suiteDefinitions[id]?.registry))));
  for (const id of reached) if (!base.has(id)) addImpact(id, 'dependency of a selected suite');
  const orderedIds = Object.keys(suiteDefinitions).filter(id => reached.has(id));
  const excluded = intentionalExclusions.map(item => ({ ...item }));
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

function changedFiles(repository, base) {
  const tracked = git(repository, ['diff', '--no-renames', '--name-only', '--diff-filter=ACMRD', '-z', base, '--']).split('\0');
  const untracked = git(repository, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0');
  return [...new Set([...tracked, ...untracked].filter(Boolean))];
}

function diffDigest(repository, base) {
  const hash = createHash('sha256').update(git(repository, ['diff', '--binary', '--no-color', base, '--']));
  const untracked = git(repository, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean).sort();
  for (const file of untracked) {
    const target = path.join(repository, file);
    hash.update(`\0${file}\0`);
    const stats = lstatSync(target);
    if (stats.isSymbolicLink()) hash.update(readlinkSync(target));
    else if (stats.isFile()) hash.update(readFileSync(target));
  }
  return hash.digest('hex');
}

export function aggregateVerdict(records) {
  if (records.length === 0) return 'NOT_RUN';
  for (const verdict of ['FAIL', 'BLOCKED', 'NOT_RUN']) {
    if (records.some(record => record.status === verdict)) return verdict;
  }
  return 'PASS';
}

function terminateTree(child) {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

function runCommand(command, { cwd, timeoutMs }) {
  return new Promise(resolve => {
    const started = Date.now();
    let child;
    let settled = false;
    let output = '';
    const finish = (status, reason, extra = {}) => {
      if (settled) return;
      settled = true;
      if (child !== undefined && activeRun.child === child) {
        activeRun.child = null;
        activeRun.stop = null;
      }
      resolve({ status, reason, duration_ms: Date.now() - started, output, ...extra });
    };
    const sinks = { out: createStreamRedactor(text => { process.stdout.write(text); output = (output + text).slice(-outputLimit); }), err: createStreamRedactor(text => { process.stderr.write(text); output = (output + text).slice(-outputLimit); }) };
    const emit = (chunk, stream) => (stream === process.stderr ? sinks.err : sinks.out).push(chunk.toString('utf8'));
    try {
      child = spawn(command, { cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
    } catch (error) {
      finish('FAIL', `could not start: ${error.message}`);
      return;
    }
    child.stdout.on('data', chunk => emit(chunk, process.stdout));
    child.stderr.on('data', chunk => emit(chunk, process.stderr));
    let stopReason = null;
    const stop = reason => {
      if (stopReason !== null) return;
      stopReason = reason;
      terminateTree(child);
    };
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    activeRun.child = child;
    activeRun.stop = stop;
    child.once('error', error => {
      clearTimeout(timer);
      finish('FAIL', `could not start: ${error.message}`);
    });
    child.once('close', (status, signal) => {
      clearTimeout(timer);
      sinks.out.end();
      sinks.err.end();
      if (stopReason === 'cancelled') finish('NOT_RUN', 'cancelled by operator; process tree terminated', { exit_status: null, signal });
      else if (stopReason !== null) finish('FAIL', `timed out after ${timeoutMs} ms; process tree terminated`, { exit_status: null, signal });
      else if (status === 0) finish('PASS', null, { exit_status: 0, signal: null });
      else finish('FAIL', `exited with status ${status ?? 'none'}`, { exit_status: status, signal });
    });
  });
}

function countOf(text, label) {
  const match = new RegExp(`(\\d+) ${label}`).exec(text);
  return match ? Number(match[1]) : 0;
}

export function extractCounts(output) {
  const jest = /^Tests:\s+(.+)$/m.exec(output);
  if (jest) {
    const summary = jest[1];
    return { total: countOf(summary, 'total'), passed: countOf(summary, 'passed'), failed: countOf(summary, 'failed'), skipped: countOf(summary, 'skipped') };
  }
  const cargo = [...output.matchAll(/test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored/g)];
  if (cargo.length) {
    const passed = cargo.reduce((sum, match) => sum + Number(match[1]), 0);
    const failed = cargo.reduce((sum, match) => sum + Number(match[2]), 0);
    const skipped = cargo.reduce((sum, match) => sum + Number(match[3]), 0);
    return { total: passed + failed + skipped, passed, failed, skipped };
  }
  const pgtap = /Files=\d+, Tests=(\d+)/.exec(output);
  if (pgtap) return { total: Number(pgtap[1]), passed: null, failed: null, skipped: null };
  return null;
}

export function tailDiagnostics(output) {
  const lines = output.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').split(/\r?\n/).filter(line => line.trim() !== '');
  return redactText(lines.slice(-40).join('\n')).slice(-4000);
}

function toolProbe(command, args, label, remedy) {
  return () => {
    let result;
    try {
      result = spawnSync(command, args, { encoding: 'utf8', timeout: probeTimeoutMs, windowsHide: true });
    } catch (error) {
      return { state: 'error', detail: `${label} probe could not run: ${error.message}` };
    }
    if (result.error?.code === 'ENOENT') return { state: 'unavailable', detail: `${label} is not installed`, remedy };
    if (result.error) return { state: 'error', detail: `${label} probe failed: ${result.error.code ?? result.error.message}` };
    if (result.status === 0) return { state: 'available', detail: `${label} available` };
    return { state: 'unavailable', detail: `${label} reported status ${result.status}`, remedy };
  };
}

const dockerProbe = toolProbe('docker', ['info', '--format', '{{.ServerVersion}}'], 'Docker daemon', 'Start Docker Desktop and wait until it reports ready, then rerun this gate.');

const localStackRemedy = 'Start the stack with npm run db:start, then rerun this gate.';
const localStackNotRunning = /Local stack owner is unavailable|Start the local stack first|Another worktree owns this stack/;
const localStackLockBusy = /Local operation failed \(EEXIST|^EEXIST: the local operation/m;

export function interpretLocalStack(result) {
  if (result.error) return { state: 'error', detail: `local stack probe failed: ${result.error.code ?? result.error.message}` };
  const text = `${result.stdout}${result.stderr}`;
  if (result.status !== 0 && text.includes(localStackNotStartedMessage)) {
    return { state: 'unavailable', detail: 'local Supabase stack is not started for this worktree', remedy: localStackRemedy };
  }
  if (result.status !== 0 && localStackNotRunning.test(text)) {
    return { state: 'unavailable', detail: 'local Supabase stack is not running for this worktree', remedy: localStackRemedy };
  }
  if (result.status !== 0 && localStackLockBusy.test(text)) {
    return { state: 'unavailable', detail: 'another local stack operation holds the lock or left it behind', remedy: 'Wait for the other local stack operation to finish, or resolve the lock as its output directs, then rerun this gate.' };
  }
  if (result.status !== 0) return { state: 'error', detail: `local stack status exited with ${result.status}` };
  let status;
  try {
    status = JSON.parse(result.stdout);
  } catch {
    return { state: 'error', detail: 'local stack status was not valid JSON' };
  }
  if (typeof status?.id === 'string' && status.id.length > 0 && status.endpoints !== null && typeof status.endpoints === 'object') {
    return { state: 'available', detail: 'local Supabase stack is running', identity: { id: status.id, branch: typeof status.branch === 'string' ? status.branch : null } };
  }
  return { state: 'error', detail: 'local stack status lacks the verified identity and endpoints' };
}

function runLocalStackStatus() {
  return spawnSync(process.execPath, [path.join(root, 'scripts/supabase-local.mjs'), 'status'], { cwd: root, encoding: 'utf8', timeout: probeTimeoutMs, windowsHide: true });
}

export function localStackProbe(observed = {}, deps = {}) {
  observed.localStackIdentity = null;
  const docker = (deps.docker ?? dockerProbe)();
  if (docker.state !== 'available') return docker;
  try {
    const outcome = interpretLocalStack((deps.status ?? runLocalStackStatus)());
    if (outcome.state === 'available') observed.localStackIdentity = outcome.identity;
    return outcome;
  } catch (error) {
    return { state: 'error', detail: `local stack probe could not run: ${error.message}` };
  }
}

function linkerProbe() {
  if (process.platform !== 'win32') return toolProbe('cc', ['--version'], 'C toolchain (cc)', 'Install a C toolchain, then rerun this gate.')();
  let result;
  try {
    result = spawnSync('link', ['/?'], { encoding: 'utf8', timeout: probeTimeoutMs, windowsHide: true });
  } catch (error) {
    return { state: 'error', detail: `linker probe could not run: ${error.message}` };
  }
  if (result.error?.code === 'ENOENT') return { state: 'unavailable', detail: 'link.exe is not on PATH', remedy: 'Install Visual Studio Build Tools with the C++ workload so the Microsoft linker is first on PATH, then rerun.' };
  if (result.error) return { state: 'error', detail: `linker probe failed: ${result.error.code ?? result.error.message}` };
  if (/Microsoft/.test(`${result.stdout}${result.stderr}`)) return { state: 'available', detail: 'Microsoft linker (link.exe) available' };
  return { state: 'unavailable', detail: 'link.exe on PATH is not the Microsoft linker', remedy: 'Install Visual Studio Build Tools with the C++ workload so the Microsoft link.exe is first on PATH, then rerun.' };
}

function productInputsProbe() {
  const contract = process.env.NESTSCOUT_PRODUCT_CONTRACT;
  const approval = process.env.NESTSCOUT_PRODUCT_APPROVAL;
  const remedy = 'Supply the approved contract and approval as absolute paths in NESTSCOUT_PRODUCT_CONTRACT and NESTSCOUT_PRODUCT_APPROVAL, outside the checkout.';
  if (!contract || !approval) return { state: 'unavailable', detail: 'approved product contract and approval were not supplied to this run', remedy };
  for (const [label, file] of [['contract', contract], ['approval', approval]]) {
    if (!path.isAbsolute(file)) return { state: 'unavailable', detail: `supplied ${label} is not an absolute path`, remedy };
    let stats;
    try { stats = lstatSync(file); } catch { return { state: 'unavailable', detail: `supplied ${label} does not exist`, remedy }; }
    if (stats.isSymbolicLink() || !stats.isFile()) return { state: 'unavailable', detail: `supplied ${label} is not a regular file (symbolic links are refused)`, remedy };
    if (isInside(realpathSync(file), realpathSync(root))) return { state: 'unavailable', detail: `supplied ${label} is inside the checkout`, remedy };
    let parsed;
    try { parsed = JSON.parse(readFileSync(file, 'utf8')); } catch { return { state: 'unavailable', detail: `supplied ${label} is not valid JSON`, remedy }; }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length === 0) return { state: 'unavailable', detail: `supplied ${label} is not a non-empty JSON object`, remedy };
  }
  return { state: 'available', detail: 'contract and approval are regular, non-empty JSON files outside the checkout; the product runner validates their identity and scope' };
}

function macosProbe() {
  if (process.platform !== 'darwin') return { state: 'unavailable', detail: 'native iOS acceptance requires a macOS host', remedy: 'Run native iOS acceptance on a macOS host with Xcode.' };
  return toolProbe('xcodebuild', ['-version'], 'Xcode', 'Install Xcode and accept its license, then rerun.')();
}

export const probes = Object.freeze({
  docker: dockerProbe,
  'local-stack': localStackProbe,
  cargo: toolProbe('cargo', ['+1.90.0', '--version'], 'cargo 1.90.0 toolchain', 'Install the pinned toolchain with rustup install 1.90.0, then rerun.'),
  linker: linkerProbe,
  'product-inputs': productInputsProbe,
  'macos-xcode': macosProbe,
});

function probeRequirements(ids, registry, observed) {
  return ids.map(id => {
    let outcome;
    try {
      outcome = registry[id] ? registry[id](observed) : { state: 'error', detail: `no probe is registered for ${id}` };
    } catch (error) {
      outcome = { state: 'error', detail: `probe threw: ${error.message}` };
    }
    if (outcome === null || typeof outcome !== 'object' || !['available', 'unavailable', 'error'].includes(outcome.state) || typeof outcome.detail !== 'string') {
      outcome = { state: 'error', detail: `probe ${id} returned an invalid result` };
    }
    return { id, state: outcome.state, detail: redactText(outcome.detail), remedy: typeof outcome.remedy === 'string' ? redactText(outcome.remedy) : null };
  });
}

function suiteRecord(suite, requires, status, reason, run = {}) {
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

function unprobed(suite, why) {
  return (suite.requires ?? []).map(id => ({ id, state: 'unavailable', detail: `not probed: ${why}`, remedy: null }));
}

async function executeSuite(suite, records, context) {
  const dependency = (suite.dependsOn ?? []).map(id => ({ id, record: records.find(item => item.id === id) })).find(({ record }) => record?.status !== 'PASS');
  if (context.cancelled()) return suiteRecord(suite, unprobed(suite, 'the run was cancelled'), 'NOT_RUN', 'run cancelled before this suite; no prerequisite was probed');
  if (dependency) return suiteRecord(suite, unprobed(suite, 'a dependency did not pass'), 'NOT_RUN', `depends on ${dependency.id} (${dependency.record?.status ?? 'not selected'}); no prerequisite was probed`);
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
  return suiteRecord(suite, requires, run.status, run.reason ?? null, summary);
}

export async function executeSuites(suites, options = {}) {
  activeRun.cancelled = false;
  const context = {
    cwd: options.cwd ?? root,
    timeoutMs: options.timeoutMs ?? commandTimeoutMs,
    probes: options.probes ?? probes,
    observed: options.observed ?? {},
    cancelled: () => activeRun.cancelled,
  };
  const records = [];
  for (const suite of suites) {
    records.push(await executeSuite(suite, records, context));
  }
  return records;
}

export function cancelActiveCommands() {
  activeRun.cancelled = true;
  if (activeRun.stop) activeRun.stop('cancelled');
}

function unselectedRecord(id) {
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

function selectionDigest(records) {
  return digestText(canonicalJson(records.map(selectionFields).sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))));
}

export function sealQualityResult(body) {
  const sealed = { ...body };
  delete sealed.integrity;
  return { ...sealed, integrity: { algorithm: 'sha256', scope: integrityScope, result_sha256: digestText(canonicalJson(sealed)) } };
}

function comparablePath(value) {
  const normalized = path.resolve(value).replace(/\\/g, '/');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function sameLocation(left, right) {
  try {
    return comparablePath(realpathSync.native(left)) === comparablePath(realpathSync.native(right));
  } catch {
    return false;
  }
}

function registeredAtCommit(repository, commitSha) {
  return git(repository, ['worktree', 'list', '--porcelain']).split(/\r?\n\r?\n/).some(block => {
    const lines = block.split(/\r?\n/);
    const location = lines.find(line => line.startsWith('worktree '));
    return location !== undefined && lines.includes(`HEAD ${commitSha}`) && sameLocation(location.slice('worktree '.length), repository);
  });
}

export function environmentVerification(repository, provenance, identity) {
  const registered = registeredAtCommit(repository, provenance.commit_sha);
  let stack;
  if (!identity) stack = { state: 'NOT_VERIFIED', detail: 'no local stack identity was observed by a probe in this run' };
  else if (!sameLocation(repository, root)) stack = { state: 'NOT_VERIFIED', detail: 'the local stack probe checks the harness checkout, not the repository under test' };
  else if (!/^[a-f0-9]{64}$/.test(identity.id)) stack = { state: 'NOT_VERIFIED', detail: 'the reported local stack identity is malformed' };
  else if (typeof identity.branch !== 'string' || identity.branch.replace(/^refs\/heads\//, '') !== provenance.branch) stack = { state: 'NOT_VERIFIED', detail: 'the local stack reports a branch that differs from this checkout' };
  else stack = { state: 'VERIFIED', detail: 'the local stack owner reported an identity bound to this worktree root and the recorded branch' };
  return [
    { id: 'worktree-registration', state: registered ? 'VERIFIED' : 'NOT_VERIFIED', detail: registered ? 'git worktree list registers this checkout at the recorded commit' : 'git worktree list does not register this checkout at the recorded commit' },
    { id: 'local-stack-identity', ...stack },
    { id: 'hosted-backend', state: 'NOT_VERIFIED', detail: 'this run contacts no hosted backend; served-backend identity and Production rejection belong to the Canary smoke command' },
    { id: 'suite-isolation', state: 'DECLARED', detail: `${executionPolicy.scheduling} execution with parallelism ${executionPolicy.parallelism} and ${executionPolicy.retries} retries is declared; suites share this worktree and any local stack, so isolation between suites is not verified` },
  ];
}

function costSummary(records) {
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

function evidenceFileFor(id) {
  return `suites/${id}.json`;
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

const unstableReason = 'the working tree changed or could not be re-read while the suites ran; this run does not bind to one revision and cannot PASS';

function revisionSnapshot(repository, base) {
  return {
    commit_sha: git(repository, ['rev-parse', 'HEAD']).trim(),
    branch: git(repository, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(),
    worktree_clean: git(repository, ['status', '--porcelain']).trim() === '',
    changed_files: changedFiles(repository, base).length,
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

function resultVerdict(records, stable) {
  const verdict = aggregateVerdict(records);
  return verdict === 'PASS' && stable !== true ? 'FAIL' : verdict;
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
  const records = await executeSuites(plan.suites, { cwd: repository, timeoutMs: options.timeoutMs, probes: options.probes, observed });
  const completed = new Date().toISOString();
  const stable = revisionStable(repository, base, before);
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
    failures: all.filter(record => record.status !== 'PASS').map(record => ({ suite_id: record.id, status: record.status, reason: record.reason })),
    cost: costSummary(all),
    verdict,
    exit_code: verdictExitCodes[verdict],
  };
  const result = sealQualityResult(body);
  assertQualityResult(result);
  return result;
}

const resultKeys = ['schema_version', 'kind', 'execution_id', 'started_at', 'completed_at', 'mode', 'effective_mode', 'reasons', 'environment', 'provenance', 'registry', 'required_suites', 'excluded_suites', 'suites', 'failures', 'cost', 'verdict', 'exit_code', 'integrity'];
const suiteKeys = ['id', 'component', 'tier', 'environment', 'status', 'command', 'reasons', 'requires', 'depends_on', 'duration_ms', 'exit_status', 'counts', 'reason', 'diagnostics', 'evidence_refs'];
const requirementKeys = ['id', 'state', 'detail', 'remedy'];
const countKeys = ['total', 'passed', 'failed', 'skipped'];
const absentReason = 'required by the mode but absent from the selection';
const verificationStates = Object.freeze(['VERIFIED', 'DECLARED', 'NOT_VERIFIED']);
const verificationKeys = ['id', 'state', 'detail'];
const verificationIds = Object.freeze(['worktree-registration', 'local-stack-identity', 'hosted-backend', 'suite-isolation']);
const costKeys = ['selected_suites', 'executed_suites', 'blocked_suites', 'not_run_suites', 'absent_required_suites', 'suite_duration_ms', 'critical_suite_duration_ms', 'ai_tokens'];

function sameKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join() === [...keys].sort().join();
}

function collectStrings(value, location, out) {
  if (typeof value === 'string') out.push([location, value]);
  else if (Array.isArray(value)) value.forEach((item, index) => collectStrings(item, `${location}[${index}]`, out));
  else if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) collectStrings(value[key], `${location}.${key}`, out);
  }
  return out;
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
    } else if (definition && suite.requires.some(item => !definition.requires.includes(item.id))) {
      problems.push(`suite ${suite.id} lists a requirement it does not declare`);
    }
    if (Array.isArray(suite.reasons) && suite.reasons.includes(absentReason)) {
      if (!definition || canonicalJson({ ...suite, evidence_refs: [] }) !== canonicalJson(unselectedRecord(suite.id))) problems.push(`suite ${suite.id} is not the placeholder for an unselected required suite`);
      if (!Array.isArray(value.required_suites) || !value.required_suites.includes(suite.id)) problems.push(`suite ${suite.id} is an unselected placeholder outside the required suites`);
    } else if (definition) {
      if (suite.component !== definition.component || suite.tier !== definition.tier || suite.environment !== definition.environment) problems.push(`suite ${suite.id} does not match its registry definition`);
      if (Object.hasOwn(definition, 'command') && (suite.command === null) !== (definition.command === null)) problems.push(`suite ${suite.id} command does not match its registry definition`);
      if (canonicalJson(suite.depends_on) !== canonicalJson(definition.dependsOn ?? [])) problems.push(`suite ${suite.id} dependencies do not match its registry definition`);
      if (Array.isArray(suite.requires) && canonicalJson(suite.requires.map(item => item?.id)) !== canonicalJson(definition.requires)) problems.push(`suite ${suite.id} requirements do not match its registry definition`);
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
  return lines.join('\n');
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

function parseImpactArguments(args) {
  const options = { mode: 'targeted', plan: false, evidence: null, evidenceDir: null };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === '--plan') options.plan = true;
    else if (argument === '--mode' && impactModes.includes(args[index + 1])) options.mode = args[++index];
    else if (argument === '--evidence-dir' && args[index + 1] && !args[index + 1].startsWith('--')) options.evidenceDir = assertEvidenceOutsideRepository(args[++index]);
    else if (argument === '--evidence' && args[index + 1] && !args[index + 1].startsWith('--')) {
      options.evidence = assertEvidenceOutsideRepository(args[++index]);
      if (!existsSync(path.dirname(options.evidence))) throw new Error('Quality evidence directory does not exist; create it before running.');
    }
    else throw new Error('Use --impact [--mode targeted|extended|full] [--plan] [--evidence <file outside the repository>] [--evidence-dir <directory outside the repository>].');
  }
  return options;
}

export function persistQualityResult(result, { evidence = null, evidenceDir = null } = {}) {
  const sealed = `${JSON.stringify(result, null, 2)}\n`;
  try {
    if (evidence) writeFileSync(evidence, sealed);
    if (evidenceDir) writeFileSync(path.join(evidenceDir, result.execution_id, 'result.json'), sealed);
    return null;
  } catch (error) {
    return error.code ?? 'write error';
  }
}

async function runImpact(options) {
  const base = targetBase();
  if (base === null) throw new Error('No comparison base resolved; run the full check.');
  const files = changedFiles(root, base);
  const plan = impactedVerification(files, undefined, { mode: options.mode });
  console.log(`${plan.mode} verification for ${files.length} changed files${plan.reasons.length ? ` (${plan.reasons.join('; ')})` : ''}:`);
  if (options.plan) {
    for (const suite of plan.suites) console.log(`  ${suite.id} [${suite.tier}]${suite.command ? ` ${suite.command}` : ''} — ${suite.reasons.join('; ')}`);
    return 0;
  }
  const result = await runQuality(plan, { repository: root, base, evidenceDir: options.evidenceDir });
  const failure = persistQualityResult(result, options);
  if (failure) {
    console.error(`Evidence was not fully written (${failure}); this run's verdict is not recorded, and its files must not be relied on.`);
    return 1;
  }
  console.log(renderQualityView(result, 'founder'));
  return result.exit_code;
}

async function main(args) {
  const [flag, ...rest] = args;
  if (flag === undefined) {
    checkNewTestSuites();
    checkTestSelection();
    console.log('Persistent test selection and aggregate checks passed for index and working tree.');
    return 0;
  }
  if (flag === '--impact') {
    const options = parseImpactArguments(rest);
    process.once('SIGINT', () => cancelActiveCommands());
    return runImpact(options);
  }
  if (flag === '--validate') {
    if (rest.length === 1) {
      readQualityResult(rest[0]);
      console.log('Quality result valid.');
      return 0;
    }
    if (rest.length === 3 && rest[1] === '--evidence-dir') {
      const problems = verifySuiteEvidence(path.resolve(rest[2]), readQualityResult(rest[0]));
      if (problems.length) throw new Error(`Quality evidence does not verify: ${problems.join('; ')}`);
      console.log('Quality result and per-suite evidence valid.');
      return 0;
    }
    throw new Error('Use --validate <result file> [--evidence-dir <directory>].');
  }
  if (flag === '--view') {
    if (rest.length !== 2) throw new Error('Use --view <founder|engineering|evidence> <result file>.');
    console.log(renderQualityView(readQualityResult(rest[1]), rest[0]));
    return 0;
  }
  throw new Error('Use no arguments, --impact [--mode targeted|extended|full] [--plan] [--evidence <file>] [--evidence-dir <directory>], --validate <file> or --view <founder|engineering|evidence> <file>.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    code => { process.exitCode = code; },
    error => { console.error(error.message); process.exitCode = 1; },
  );
}
