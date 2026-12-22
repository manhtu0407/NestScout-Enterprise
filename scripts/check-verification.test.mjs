import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync, realpathSync, lstatSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { parseDocument } from 'yaml';
import { root, toolPath } from './tool-path.mjs';
import { gitEnvironment } from './git-environment.mjs';
import { verifySuiteGitIsolation } from './git-isolation-fixture.mjs';
import { git } from './repository-files.mjs';
import { checkHygiene } from './check-hygiene.mjs';
import { checkYaml } from './check-yaml.mjs';
import { checkWorkflows, checkWorkflowPolicy } from './check-tools.mjs';
import { aggregateVerdict, assertEvidenceOutsideRepository, cancelActiveCommands, checkNewTestSuites, checkTestSelection, containsSecret, environmentVerification, executeSuites, extractCounts, impactedVerification, interpretLocalStack, localStackProbe, persistQualityResult, redactText, registryDigest, renderQualityView, requiredSuiteIds, runQuality, sealQualityResult, tailDiagnostics, targetBase, validateQualityResult, verifySuiteEvidence, withDependencies, writeSuiteEvidence, createStreamRedactor, installInterruptHandlers, interruptState, verifyExternalEvidence, declaredFullCheckCovers, fullCheckInvocations, proveFullCheckCoverage, readFeatureMap, readPackageScripts, verifyEvidencePackage, runNativeAcceptance, liveAuthorization, approvalReuse } from './check-test-selection.mjs';
import { readStableFile } from './nqh-common.mjs';
import { changedFiles, diffDigest } from './nqh-planner.mjs';
import { checkMessage } from './check-metadata.mjs';
import { scanStaged, secretScanOptions, secretScanEnvironment } from './scan-staged.mjs';
import { canonical, digest, validateContract, loadContract, readVerificationRuntime, validateProductEvidence, registerCollection, aggregateVerification, checkFeatureMap, safeEvidencePath, inspectScreenshot, verificationNetwork } from './playwright-canary-smoke.mjs';
import { localStackNotStartedMessage } from './supabase-local.mjs';

for (const name of Object.keys(process.env)) {
  if (/^NESTSCOUT_(?:EVIDENCE_|TRUST_ANCHORS|PRODUCT_APPROVAL|APPROVAL_LEDGER|KAEL_LIVE)/.test(name)) delete process.env[name];
}
verifySuiteGitIsolation();

test('hosted repository checks fail fast on language ownership before the aggregate gates', () => {
  const workflow = parseDocument(readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8')).toJS();
  const job = workflow.jobs['repository-checks'];
  assert.equal(job.name, 'Repository checks');
  assert.equal(job.if, undefined);
  assert.equal(job['continue-on-error'], undefined);
  for (const command of ['npm run check:languages', 'npm run check', 'npm run verify:negative']) {
    const step = job.steps.find(step => step.run === command);
    assert.ok(step, `Required CI command missing or masked: ${command}`);
    assert.equal(step.if, undefined, `Required CI command is conditional: ${command}`);
    assert.equal(step['continue-on-error'], undefined, `Required CI command ignores failure: ${command}`);
  }
  const baseGate = job.steps.find(step => /check-hygiene\.mjs/.test(step.run ?? '') && /check-test-selection\.mjs/.test(step.run ?? ''));
  assert.ok(baseGate, 'The base-revision gate step is missing');
  assert.equal(baseGate.if, "github.event_name == 'pull_request'");
  assert.equal(baseGate['continue-on-error'], undefined);
  assert.deepEqual(baseGate.env, { BASE_SHA: '${{ github.event.pull_request.base.sha }}' });
  assert.match(baseGate.run, /git worktree add --detach "\$RUNNER_TEMP\/base" "\$BASE_SHA"/);
  assert.match(baseGate.run, /cd "\$RUNNER_TEMP\/base" && npm ci --ignore-scripts/);
  assert.doesNotMatch(baseGate.run, /ln -s/);
  const aggregate = job.steps.find(step => step.run === 'npm run check');
  assert.deepEqual(aggregate.env, { BASE_SHA: '${{ github.event.pull_request.base.sha || github.event.before }}' });
  assert.match(baseGate.run, /checkHygiene\(process\.cwd\(\)\);\s+selection\.checkTestSelection\(process\.cwd\(\)\)/);
  assert.match(baseGate.run, /typeof selection\.checkNewTestSuites === 'function'\) selection\.checkNewTestSuites\(process\.cwd\(\)\)/);
  assert.ok(job.steps.indexOf(baseGate) < job.steps.findIndex(step => step.run === 'npm run check:languages'), 'The base-revision gate must run before the candidate gates');
  const languageIndex = job.steps.findIndex(step => step.run === 'npm run check:languages');
  const toolingIndex = job.steps.findIndex(step => step.run === 'npm run tools:install');
  const aggregateIndex = job.steps.findIndex(step => step.run === 'npm run check');
  assert.ok(languageIndex < toolingIndex, 'Language ownership must fail before optional tool installation.');
  assert.ok(languageIndex < aggregateIndex, 'Language ownership must fail before the aggregate checks.');
  const scripts = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).scripts;
  assert.equal(scripts.check.split(' && ').filter(command => command === 'npm run check:languages').length, 1);
});

test('native Linux optional checks preserve CI identity, triggers, read-only permissions and offline scope', () => {
  const workflow = parseDocument(readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8')).toJS();
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(workflow.on).sort(), ['pull_request', 'push']);
  assert.deepEqual(workflow.on.push.branches, ['main']);
  assert.deepEqual(workflow.on.pull_request.types, ['opened', 'synchronize', 'reopened', 'edited', 'ready_for_review']);
  const job = workflow.jobs['repository-checks'];
  assert.equal(job.name, 'Repository checks');
  assert.equal(job['timeout-minutes'], 10);
  const smoke = job.steps.find(step => step.run === 'npm run tools:linux:smoke');
  assert.ok(smoke);
  assert.equal(smoke.if, undefined);
  assert.equal(smoke['continue-on-error'], undefined);
  for (const step of job.steps) {
    if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/);
    assert.doesNotMatch(step.run ?? '', /tools:trivy:db|tools:osv:source|pull_request_target/);
  }
});

function fixture(operation) {
  const repository = mkdtempSync(path.join(tmpdir(), 'nestscout-verification-'));
  const write = (file, text) => {
    const target = path.join(repository, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  const run = args => git(repository, args);
  try {
    run(['init', '--quiet']);
    write('package.json', '{}\n');
    write('.codex/config.toml', '[mcp_servers.fixture]\ncommand = "node"\n');
    write('.claude/settings.json', JSON.stringify({ ...JSON.parse(readFileSync(path.join(root, '.claude/settings.json'), 'utf8')), attribution: false }) + '\n');
    run(['add', '.']);
    operation({ repository, write, run });
  } finally {
    assert.equal(path.dirname(realpathSync(repository)), realpathSync(tmpdir()));
    assert.ok(!lstatSync(repository).isSymbolicLink());
    rmSync(repository, { recursive: true });
  }
}

test('YAML accepts valid index, working, untracked and special-character paths', () => fixture(({ repository, write, run }) => {
  write('settings.yml', 'name: index\n');
  run(['add', '.']);
  write('settings.yml', 'name: working\n');
  write('untracked #%.yaml', 'name: untracked\n');
  write('.github/ISSUE_TEMPLATE/config.yml', 'blank_issues_enabled: false\n');
  write('.github/ISSUE_TEMPLATE/feature.yml', 'name: Feature\ndescription: Propose work\nbody: []\n');
  assert.doesNotThrow(() => checkYaml(repository));
}));

test('YAML rejects invalid staged syntax even with a valid or missing working file', () => fixture(({ repository, write, run }) => {
  write('settings.yml', 'name: first\nname: duplicate\n');
  run(['add', '.']);
  write('settings.yml', 'name: clean\n');
  assert.throws(() => checkYaml(repository), /index settings.yml.*DUPLICATE_KEY/);
  rmSync(path.join(repository, 'settings.yml'));
  assert.throws(() => checkYaml(repository), /index settings.yml.*DUPLICATE_KEY/);
  run(['rm', '--cached', '--', 'settings.yml']);
  assert.doesNotThrow(() => checkYaml(repository));
}));

test('YAML rejects invalid working/untracked syntax and malformed Issue Forms', () => fixture(({ repository, write, run }) => {
  write('settings.yml', 'name: valid\n');
  run(['add', '.']);
  write('settings.yml', 'name: [\n');
  assert.throws(() => checkYaml(repository), /working settings.yml/);
  write('settings.yml', 'name: clean\n');
  write('untracked.yaml', 'name: first\nname: duplicate\n');
  assert.throws(() => checkYaml(repository), /working untracked.yaml.*DUPLICATE_KEY/);
  rmSync(path.join(repository, 'untracked.yaml'));
  for (const form of ['null\n', 'name: Feature\ndescription: Propose work\n', 'name: 1\ndescription: 2\nbody: []\n']) {
    write('.github/ISSUE_TEMPLATE/feature.yml', form);
    assert.throws(() => checkYaml(repository), /Issue Form/);
  }
  write('.github/ISSUE_TEMPLATE/feature.yml', 'name: Feature\n');
  run(['add', '.']);
  write('.github/ISSUE_TEMPLATE/feature.yml', 'name: Feature\ndescription: Propose work\nbody: []\n');
  assert.throws(() => checkYaml(repository), /index .*Issue Form/);
}));

test('JSON syntax is validated in both states while valid string fixtures remain accepted', () => fixture(({ repository, write, run }) => {
  write('scripts/fixture.json', '{"example":"Generated with Claude Code"}\n');
  run(['add', '.']);
  assert.doesNotThrow(() => checkHygiene(repository));
  write('scripts/fixture.json', '{"invalid":}\n');
  assert.throws(() => checkHygiene(repository), /Invalid configuration syntax.*working scripts\/fixture.json/);
  run(['add', '.']);
  write('scripts/fixture.json', '{}\n');
  assert.throws(() => checkHygiene(repository), /Invalid configuration syntax.*index scripts\/fixture.json/);
  rmSync(path.join(repository, 'scripts/fixture.json'));
  assert.throws(() => checkHygiene(repository), /Invalid configuration syntax.*index scripts\/fixture.json/);
  run(['rm', '--cached', '--', 'scripts/fixture.json']);
  assert.doesNotThrow(() => checkHygiene(repository));
}));

test('workflow semantics inspect index, working and untracked content independently', () => fixture(({ repository, write, run }) => {
  const file = '.github/workflows/ci.yml';
  const valid = 'name: Fixture\non:\n  push:\n    branches: [main]\npermissions:\n  contents: read\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n';
  const invalid = valid + '        unknown-property: invalid\n';
  assert.throws(() => checkWorkflows(repository, 'pipe'), /No repository workflows/);
  write(file, valid);
  run(['add', '.']);
  assert.doesNotThrow(() => checkWorkflows(repository, 'pipe'));
  write(file, invalid);
  assert.throws(() => checkWorkflows(repository, 'pipe'), /Invalid working workflow/);
  run(['add', '.']);
  write(file, valid);
  assert.throws(() => checkWorkflows(repository, 'pipe'), /Invalid index workflow/);
  rmSync(path.join(repository, file));
  assert.throws(() => checkWorkflows(repository, 'pipe'), /Invalid index workflow/);
  run(['rm', '--cached', '--', file]);
  write(file, valid);
  write('.github/workflows/other.yaml', invalid);
  assert.throws(() => checkWorkflows(repository, 'pipe'), /Invalid working workflow .*other.yaml/);
  rmSync(path.join(repository, '.github/workflows/other.yaml'));
  assert.doesNotThrow(() => checkWorkflows(repository, 'pipe'));
}));

test('Supabase hosted job keeps all security and local integration gates unmasked', () => {
  const workflow = parseDocument(readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8')).toJS();
  const job = workflow.jobs['supabase-local'];
  assert.equal(job.name, 'Supabase local verification');
  assert.equal(job.if, undefined);
  assert.equal(job['continue-on-error'], undefined);
  for (const command of ['npm run db:test', 'npm run db:mcp:test', 'npm run db:drift', 'npm run db:types:check']) {
    const step = job.steps.find(step => step.run === command);
    assert.ok(step, 'Required Supabase verification missing: ' + command);
    assert.equal(step.if, undefined);
    assert.equal(step['continue-on-error'], undefined);
  }
});

function selectionFixture(operation) {
  fixture(({ repository, write, run }) => {
    const scripts = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).scripts;
    const tests = readdirSync(path.join(root, 'scripts')).filter(file => file.endsWith('.test.mjs'));
    write('package.json', JSON.stringify({ scripts }) + '\n');
    write('apps/mobile/package.json', readFileSync(path.join(root, 'apps/mobile/package.json'), 'utf8'));
    write('apps/admin/package.json', readFileSync(path.join(root, 'apps/admin/package.json'), 'utf8'));
    for (const file of ['run-tests', 'test-integrity-reporter']) write(`scripts/${file}.mjs`, 'export default async function* () {}\n');
    for (const testFile of tests) write('scripts/' + testFile, 'import { test } from "node:test"; test("fixture", () => {});\n');
    run(['add', '.']);
    operation({ repository, write, run, scripts });
  });
}

test('a new test file that fragments an owning suite is rejected while an unrelated suite passes', () => selectionFixture(({ repository, write, run }) => {
  write('apps/mobile/src/features/horizon/booking.ts', 'export const booking = 1;\n');
  write('apps/mobile/src/features/horizon/booking.test.ts', 'test("x", () => {});\n');
  run(['add', '.']);
  run(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-q', '-m', 'chore: baseline']);
  assert.doesNotThrow(() => checkNewTestSuites(repository, 'HEAD'));
  write('apps/mobile/src/features/horizon/pricing.test.ts', 'test("y", () => {});\n');
  run(['add', '.']);
  assert.doesNotThrow(() => checkNewTestSuites(repository, 'HEAD'));
  write('apps/mobile/src/features/horizon/sidebar.tsx', 'export const sidebar = 1;\n');
  write('apps/mobile/src/features/horizon/sidebar-return.test.ts', 'test("first test of an untested module", () => {});\n');
  run(['add', '.']);
  assert.doesNotThrow(() => checkNewTestSuites(repository, 'HEAD'));
  for (const fragment of ['booking-extra.test.ts', 'booking-more-cases.test.ts']) {
    write(`apps/mobile/src/features/horizon/${fragment}`, 'test("z", () => {});\n');
    run(['add', '.']);
    assert.throws(() => checkNewTestSuites(repository, 'HEAD'), /fragments apps\/mobile\/src\/features\/horizon\/booking\.test\.ts/);
    run(['rm', '-q', '-f', '--', `apps/mobile/src/features/horizon/${fragment}`]);
  }
  write('apps/mobile/src/features/horizon/worker-jobs.test.ts', 'test("a", () => {});\n');
  write('apps/mobile/src/features/horizon/worker-jobs-screen.tsx', 'export const screen = 1;\n');
  write('apps/mobile/src/features/horizon/worker-jobs-screen.test.tsx', 'test("own source", () => {});\n');
  run(['add', '.']);
  assert.doesNotThrow(() => checkNewTestSuites(repository, 'HEAD'));
  write('apps/mobile/src/features/horizon/worker-jobs-board.test.tsx', 'test("no source", () => {});\n');
  run(['add', '.']);
  assert.throws(() => checkNewTestSuites(repository, 'HEAD'), /fragments apps.mobile.src.features.horizon.worker-jobs.test.ts/);
  run(['rm', '-q', '-f', '--', 'apps/mobile/src/features/horizon/worker-jobs-board.test.tsx']);
  run(['mv', 'apps/mobile/src/features/horizon/pricing.test.ts', 'apps/mobile/src/features/horizon/booking-renamed.test.ts']);
  assert.throws(() => checkNewTestSuites(repository, 'HEAD'), /fragments/);
}));

const presentFile = () => true;
const sourceFile = 'apps/mobile/src/features/horizon/pricing.ts';
const migrationFile = 'supabase/migrations/20260101000000_base.sql';
const availableProbes = {
  docker: () => ({ state: 'available', detail: 'Docker daemon available' }),
  'local-stack': () => ({ state: 'available', detail: 'local Supabase stack is running' }),
  cargo: () => ({ state: 'available', detail: 'cargo 1.90.0 toolchain available' }),
  linker: () => ({ state: 'available', detail: 'Microsoft linker (link.exe) available' }),
  'product-inputs': () => ({ state: 'available', detail: 'approved contract and approval supplied outside the checkout' }),
  'macos-xcode': () => ({ state: 'available', detail: 'Xcode available' }),
};

function writeScript(directory, name, log, code) {
  const file = path.join(directory, `${name}.mjs`);
  writeFileSync(file, `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(log)}, ${JSON.stringify(name)} + '\\n');\nprocess.exit(${code});\n`);
  return file;
}

function syntheticSuite(id, command, overrides = {}) {
  return { id, component: 'fixture', tier: 'critical', environment: 'local', command, requires: [], dependsOn: [], external: null, reasons: ['fixture'], ...overrides };
}

function withCommands(plan, script, overrides = {}) {
  return { ...plan, suites: plan.suites.map(suite => (suite.command === null || suite.lane ? suite : { ...suite, command: `node "${overrides[suite.id] ?? script}"` })) };
}

async function qualityFixture(operation) {
  const scratch = mkdtempSync(path.join(tmpdir(), 'nestscout-quality-scratch-'));
  const repository = mkdtempSync(path.join(tmpdir(), 'nestscout-quality-repo-'));
  try {
    git(repository, ['init', '--quiet']);
    writeFileSync(path.join(repository, 'README.md'), 'fixture\n');
    writeFileSync(path.join(repository, 'package.json'), JSON.stringify({ scripts: { 'verify:product': 'node -e "process.exit(0)"' } }));
    mkdirSync(path.join(repository, 'scripts'));
    writeFileSync(path.join(repository, 'scripts', 'check-test-selection.mjs'), 'console.log(JSON.stringify({ status: "SMOKE", reason: "fixture host has no device acceptance" }));\nprocess.exit(4);\n');
    git(repository, ['add', '.']);
    git(repository, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-q', '-m', 'chore: fixture']);
    const base = git(repository, ['rev-parse', 'HEAD']).trim();
    return await operation({ repository, base, scratch });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    rmSync(repository, { recursive: true, force: true });
  }
}

test('migrations and pgTAP changes select the database reset and pgTAP suites, and the finance invariants run on database changes and in full mode', () => {
  const migration = impactedVerification([migrationFile], presentFile);
  const ids = migration.suites.map(suite => suite.id);
  for (const id of ['database-reset', 'database-pgtap', 'database-types', 'supabase-verify']) assert.ok(ids.includes(id), id);
  assert.ok(ids.indexOf('database-reset') < ids.indexOf('database-pgtap'), 'the migrated schema is reset before pgTAP reads it');
  assert.ok(migration.commands.includes('npm run db:reset') && migration.commands.includes('npm run db:test'));
  assert.equal(migration.mode, 'extended');
  for (const mode of ['targeted', 'extended']) {
    const plan = impactedVerification([sourceFile], presentFile, { mode });
    assert.ok(!plan.required.includes('database-pgtap') && !plan.required.includes('finance-rust'), mode);
    assert.ok(!plan.suites.some(suite => suite.id === 'database-pgtap'), mode);
  }
  const full = impactedVerification([sourceFile], presentFile, { mode: 'full' });
  assert.ok(full.required.includes('database-pgtap') && full.required.includes('finance-rust'), 'full');
  assert.ok(full.suites.some(suite => suite.id === 'database-pgtap' && suite.reasons.some(reason => reason.includes('finance-checkout.test.sql'))), 'full');
});

test('an unusable finance registry is a fail-closed placeholder, and the product critical suites still run beside it', () => {
  const withoutWithdrawal = file => file !== 'supabase/tests/database/finance-withdrawal.test.sql';
  const plan = impactedVerification([sourceFile], withoutWithdrawal);
  assert.ok(plan.reasons.includes('finance-database registry unusable: finance invariant pgTAP files are missing: supabase/tests/database/finance-withdrawal.test.sql'));
  assert.ok(!plan.reasons.some(reason => reason.startsWith('product registry unusable')), 'a finance file must not make the product registry unusable');
  for (const id of ['database-pgtap', 'database-reset']) assert.ok(!plan.suites.some(suite => suite.id === id), id);
  for (const id of ['critical-mobile', 'critical-scripts', 'critical-admin']) assert.ok(plan.suites.some(suite => suite.id === id && suite.command !== null), id);
  assert.ok(plan.required.includes('database-pgtap'));
  assert.ok(!plan.required.includes('finance-rust'), 'a usable finance Rust registry keeps its suite out of a mobile run');
  const unrunnable = impactedVerification([sourceFile], presentFile, { featureMap: { schema_version: 1, features: [{ id: 'DOCS', tests: ['docs/unknown.test.ts'] }] } });
  assert.ok(unrunnable.reasons.some(reason => reason.includes('critical tests have no runner')));
});

test('an empty, deleted or unmapped selection widens to the complete requirement set and never narrows silently', () => {
  const cases = [
    impactedVerification([], presentFile),
    impactedVerification([sourceFile], file => file !== sourceFile),
    impactedVerification(['scripts/check-example.mjs'], presentFile),
    impactedVerification(['scripts/kael-edge.mjs'], presentFile),
    impactedVerification(['scripts/kael-edge-imports.json'], presentFile),
  ];
  for (const plan of cases) {
    assert.equal(plan.mode, 'full', plan.reasons.join('; '));
    assert.deepEqual(plan.required, requiredSuiteIds('full'));
    assert.ok(plan.commands.includes('npm run check'));
  }
  assert.throws(() => impactedVerification([sourceFile], presentFile, { mode: 'quick' }), /Use one test impact mode/);
});

test('shared foundations elevate targeted selection to extended, and extended adds the complete mobile and admin suites', () => {
  const targeted = impactedVerification([sourceFile], presentFile);
  const extended = impactedVerification([sourceFile], presentFile, { mode: 'extended' });
  const migration = impactedVerification([migrationFile], presentFile);
  assert.equal(targeted.mode, 'targeted');
  assert.ok(!targeted.commands.includes('npm run check:mobile'));
  assert.equal(extended.mode, 'extended');
  assert.ok(extended.commands.includes('npm run check:mobile') && extended.commands.includes('npm run check:admin'));
  assert.equal(migration.mode, 'extended');
  assert.ok(migration.reasons.some(reason => reason.includes('supabase/migrations/')));
  assert.ok(migration.commands.includes('npm run check:admin'));
  for (const plan of [targeted, extended, migration]) {
    assert.ok(plan.commands.includes('npm run check:test-selection') && plan.commands.includes('npm run check:languages'));
    assert.ok(plan.commands.some(command => command.includes('--findRelatedTests') && command.includes('src/features/horizon/horizon-sections.test.tsx')));
    assert.ok(plan.commands.includes('npm run test:admin'));
  }
});

test('gates run sequentially without retries, a dependent gate waits for its prerequisite, and independent gates still run', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-gates-'));
  try {
    const log = path.join(directory, 'log.txt');
    const suites = [
      syntheticSuite('reset', `node "${writeScript(directory, 'failing', log, 3)}"`),
      syntheticSuite('pgtap', `node "${writeScript(directory, 'dependent', log, 0)}"`, { dependsOn: ['reset'] }),
      syntheticSuite('independent', `node "${writeScript(directory, 'independent', log, 0)}"`),
    ];
    const records = await executeSuites(suites, { probes: {} });
    assert.deepEqual(records.map(record => [record.id, record.status]), [['reset', 'FAIL'], ['pgtap', 'NOT_RUN'], ['independent', 'PASS']]);
    assert.match(records[1].reason, /depends on reset \(FAIL\)/);
    assert.equal(aggregateVerdict(records), 'FAIL');
    assert.equal(readFileSync(log, 'utf8'), 'failing\nindependent\n');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('missing prerequisites are BLOCKED before any command runs, and an unexpected probe error or unknown probe is FAIL', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-preflight-'));
  try {
    const marker = path.join(directory, 'ran.txt');
    const suite = syntheticSuite('database-pgtap', `node "${writeScript(directory, 'database', marker, 0)}"`, { requires: ['docker', 'local-stack'] });
    const stopped = await executeSuites([suite], { probes: { ...availableProbes, 'local-stack': () => ({ state: 'unavailable', detail: 'local Supabase stack is not running', remedy: 'Start it.' }) } });
    assert.equal(stopped[0].status, 'BLOCKED');
    assert.match(stopped[0].reason, /local-stack: local Supabase stack is not running/);
    const noDocker = await executeSuites([suite], { probes: { ...availableProbes, docker: () => ({ state: 'unavailable', detail: 'Docker daemon reported status 1' }) } });
    assert.equal(noDocker[0].status, 'BLOCKED');
    const broken = await executeSuites([suite], { probes: { ...availableProbes, docker: () => ({ state: 'error', detail: 'docker probe failed: EPERM' }) } });
    assert.equal(broken[0].status, 'FAIL');
    const unknown = await executeSuites([suite], { probes: { ...availableProbes, docker: undefined } });
    assert.equal(unknown[0].status, 'FAIL');
    assert.equal(existsSync(marker), false);
    const linker = await executeSuites([syntheticSuite('finance-rust', `node "${writeScript(directory, 'rust', marker, 0)}"`, { requires: ['linker'] })], { probes: { linker: () => ({ state: 'unavailable', detail: 'link.exe on PATH is not the Microsoft linker' }) } });
    assert.equal(linker[0].status, 'BLOCKED');
    assert.equal(existsSync(marker), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the local stack probe reads the real status output: a running verified stack is available and a stack that is not running is BLOCKED', () => {
  const running = JSON.stringify({ id: 'a'.repeat(64), branch: 'main', endpoints: { 'database.sql': 'postgres://local' } });
  assert.equal(interpretLocalStack({ status: 0, stdout: running, stderr: '' }).state, 'available');
  assert.deepEqual(interpretLocalStack({ status: 0, stdout: running, stderr: '' }).identity, { id: 'a'.repeat(64), branch: 'main' });
  for (const stderr of ['Local stack owner is unavailable.\n', 'Start the local stack first.\n']) {
    const outcome = interpretLocalStack({ status: 1, stdout: '', stderr });
    assert.equal(outcome.state, 'unavailable', stderr);
    assert.match(outcome.remedy, /npm run db:start/);
  }
  assert.equal(interpretLocalStack({ status: 1, stdout: '', stderr: 'Unexpected database error.\n' }).state, 'error');
  assert.equal(interpretLocalStack({ status: 0, stdout: 'not json', stderr: '' }).state, 'error');
  assert.equal(interpretLocalStack({ status: 0, stdout: JSON.stringify({ lifecycle: 'running' }), stderr: '' }).state, 'error');
  assert.equal(interpretLocalStack({ status: null, stdout: '', stderr: '', error: { code: 'ENOENT' } }).state, 'error');
});

test('a stack that was never started, a held lock and an interrupted lock are BLOCKED; an unexpected stack failure stays FAIL', () => {
  const notStarted = interpretLocalStack({ status: 1, stdout: '', stderr: `${localStackNotStartedMessage}\n` });
  assert.equal(notStarted.state, 'unavailable');
  assert.match(notStarted.remedy, /npm run db:start/);
  assert.equal(interpretLocalStack({ status: 1, stdout: '', stderr: 'Local operation failed (EEXIST); credential-bearing subprocess/upstream detail withheld.\n' }).state, 'unavailable');
  assert.equal(interpretLocalStack({ status: 1, stdout: '', stderr: 'EEXIST: the local operation that held .cache/supabase-local.lock (process 1) was interrupted. Run npm run db:lock, confirm that no other local process uses this stack, then remove that file.\n' }).state, 'unavailable');
  assert.equal(interpretLocalStack({ status: 1, stdout: '', stderr: 'Local operation failed (UPSTREAM_ERROR; exit 1); credential-bearing subprocess/upstream detail withheld.\n' }).state, 'error');
});

test('a missing evidence directory is refused at argument parsing, before any suite runs', () => {
  const missing = path.join(mkdtempSync(path.join(tmpdir(), 'nestscout-evidence-')), 'absent', 'result.json');
  try {
    const run = spawnSync(process.execPath, [path.join(root, 'scripts/check-test-selection.mjs'), '--impact', '--plan', '--evidence', missing], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /evidence directory does not exist/);
  } finally {
    rmSync(path.dirname(path.dirname(missing)), { recursive: true, force: true });
  }
});

test('an unavailable provider or missing authorized input is BLOCKED, and an external suite without a runner is NOT_RUN', async () => {
  const provider = syntheticSuite('kael-live-provider', null, { requires: ['product-inputs'], external: 'live provider needs authorization' });
  const blocked = await executeSuites([provider], { probes: { 'product-inputs': () => ({ state: 'unavailable', detail: 'approved contract and approval were not supplied to this run' }) } });
  assert.equal(blocked[0].status, 'BLOCKED');
  const runnerless = await executeSuites([provider], { probes: { 'product-inputs': () => ({ state: 'available', detail: 'supplied' }) } });
  assert.equal(runnerless[0].status, 'NOT_RUN');
  assert.equal(runnerless[0].reason, 'live provider needs authorization');
});

test('an assertion failure, an unknown non-zero exit or a timeout is FAIL even when its output names a missing tool', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-failures-'));
  try {
    const noisy = path.join(directory, 'noisy.mjs');
    writeFileSync(noisy, "console.error('docker: not installed');\nprocess.exit(1);\n");
    const hanging = path.join(directory, 'hanging.mjs');
    const pidFile = path.join(directory, 'pid.txt');
    writeFileSync(hanging, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nsetInterval(() => {}, 1000);\n`);
    const records = await executeSuites([syntheticSuite('noisy', `node "${noisy}"`), syntheticSuite('hanging', `node "${hanging}"`)], { timeoutMs: 5000, probes: {} });
    assert.deepEqual(records.map(record => record.status), ['FAIL', 'FAIL']);
    assert.match(records[0].diagnostics, /docker: not installed/);
    assert.equal(records[0].counts, null);
    assert.match(records[1].reason, /timed out after 5000 ms; process tree terminated/);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    await assertProcessGone(pid);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

async function assertProcessGone(pid) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return; throw error; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
}

test('cancelling a run terminates the running suite as NOT_RUN and leaves later suites unrun', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-cancel-'));
  try {
    const pidFile = path.join(directory, 'pid.txt');
    const hanging = path.join(directory, 'hanging.mjs');
    const marker = path.join(directory, 'later.txt');
    writeFileSync(hanging, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nsetInterval(() => {}, 1000);\n`);
    const later = writeScript(directory, 'later', marker, 0);
    const running = executeSuites([syntheticSuite('hanging', `node "${hanging}"`), syntheticSuite('later', `node "${later}"`)], { timeoutMs: 60000, probes: {} });
    for (let attempt = 0; attempt < 200 && !existsSync(pidFile); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(existsSync(pidFile), 'the hanging suite must start before cancellation');
    cancelActiveCommands();
    const records = await running;
    assert.equal(records[0].status, 'NOT_RUN');
    assert.match(records[0].reason, /cancelled by operator; process tree terminated/);
    assert.equal(records[1].status, 'NOT_RUN');
    assert.equal(aggregateVerdict(records), 'NOT_RUN');
    assert.equal(existsSync(marker), false);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    await assertProcessGone(pid);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('verdict aggregation is order-independent: failure outranks blocked, blocked outranks not run, and only an all-pass run passes', () => {
  const verdict = values => aggregateVerdict(values.map(value => ({ status: value })));
  assert.equal(verdict(['PASS', 'PASS']), 'PASS');
  for (const order of [['PASS', 'BLOCKED', 'FAIL'], ['FAIL', 'PASS', 'BLOCKED'], ['BLOCKED', 'FAIL']]) {
    assert.equal(verdict(order), 'FAIL', order.join(' '));
  }
  assert.equal(verdict(['NOT_RUN', 'BLOCKED', 'PASS']), 'BLOCKED');
  assert.equal(verdict(['PASS', 'NOT_RUN']), 'NOT_RUN');
  assert.equal(verdict([]), 'NOT_RUN');
});

test('test counts come only from recognised summaries and stay null when none is printed', () => {
  assert.deepEqual(extractCounts('Tests:       1 failed, 3 passed, 4 total\n'), { total: 4, passed: 3, failed: 1, skipped: 0 });
  assert.deepEqual(extractCounts('test result: ok. 5 passed; 0 failed; 1 ignored; 0 measured\ntest result: FAILED. 2 passed; 1 failed; 0 ignored; 0 measured\n'), { total: 9, passed: 7, failed: 1, skipped: 1 });
  assert.deepEqual(extractCounts('Files=79, Tests=3595, 12 wallclock secs\n'), { total: 3595, passed: null, failed: null, skipped: null });
  assert.equal(extractCounts('all green\n'), null);
});

test('redaction removes keyed and token-shaped secrets from anything a result or diagnostic stores', () => {
  const synthetic = {
    jwt: ['eyJhbGciOi', 'abcdefgh', 'ijklmnop'].join('.'),
    bearer: ['abc', '123def456'].join(''),
    openai: ['sk', 'test', '1234567890abcdef'].join('-'),
    stripe: ['sk', 'live', 'abcdefghijklmnop'].join('_'),
  };
  const password = ['hunter', '2'].join('');
  const raw = [
    `service_role=${synthetic.jwt}`,
    `Authorization: Bearer ${synthetic.bearer}`,
    `token: ${synthetic.openai}`,
    `SUPABASE_SERVICE_ROLE_KEY=${synthetic.stripe}`,
    JSON.stringify({ [['pass', 'word'].join('')]: password }),
    'plain text stays',
  ].join('\n');
  const clean = redactText(raw);
  for (const value of [...Object.values(synthetic), password]) assert.ok(!clean.includes(value), 'a synthetic secret survived redaction');
  assert.match(clean, /plain text stays/);
  assert.equal(containsSecret(clean), false);
  assert.equal(containsSecret(raw), true);
});

test('redaction keeps a short bearer token out of diagnostics and keeps its header name', () => {
  assert.equal(redactText(`Authorization: Bearer ${['ab', 'c'].join('')}`), 'Authorization: [REDACTED]');
});

test('selection is deterministic for the same changes and registry, and the critical inputs digest changes with the feature map', () => {
  const files = [migrationFile, sourceFile];
  const first = impactedVerification(files, presentFile);
  assert.deepEqual(impactedVerification([...files].reverse(), presentFile), first);
  assert.equal(first.registry.digest, registryDigest());
  const changed = impactedVerification(files, presentFile, { featureMap: { schema_version: 1, features: [{ id: 'FIN', route: '/x', tests: ['scripts/kael-core.test.mjs'] }] } });
  assert.notEqual(changed.registry.critical_inputs_sha256, first.registry.critical_inputs_sha256);
  assert.equal(changed.registry.digest, first.registry.digest);
});

test('a canonical result covers every required suite, validates, and maps each verdict to its exit code', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const targeted = withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), pass);
    const passed = await runQuality(targeted, { repository, base, probes: availableProbes });
    assert.equal(passed.verdict, 'PASS');
    assert.deepEqual(passed.required_suites, requiredSuiteIds('targeted'));
    assert.deepEqual(validateQualityResult(passed), []);
    const blocked = await runQuality(withCommands(impactedVerification([migrationFile], presentFile), pass), { repository, base, probes: { ...availableProbes, docker: () => ({ state: 'unavailable', detail: 'Docker daemon reported status 1', remedy: 'Start Docker.' }) } });
    assert.equal(blocked.verdict, 'BLOCKED');
    assert.equal(blocked.suites.find(suite => suite.id === 'database-pgtap').status, 'NOT_RUN');
    const failed = await runQuality(withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), pass, { 'critical-admin': writeScript(scratch, 'failing', path.join(scratch, 'failing.log'), 1) }), { repository, base, probes: availableProbes });
    assert.equal(failed.verdict, 'FAIL');
    const unrunnableNative = plan => ({ ...plan, suites: plan.suites.map(suite => (suite.id === 'native-ios-acceptance' ? { ...suite, command: null } : suite)) });
    const notRun = await runQuality(unrunnableNative(withCommands(impactedVerification([], presentFile, { mode: 'full' }), pass)), { repository, base, probes: { ...availableProbes, 'product-inputs': () => ({ state: 'available', detail: 'supplied outside the checkout' }), 'macos-xcode': () => ({ state: 'available', detail: 'Xcode available' }) } });
    assert.equal(notRun.verdict, 'NOT_RUN');
    const codes = { PASS: [passed, 0], BLOCKED: [blocked, 2], FAIL: [failed, 1], NOT_RUN: [notRun, 3] };
    for (const [verdict, [result, code]] of Object.entries(codes)) {
      assert.equal(result.verdict, verdict);
      assert.equal(result.exit_code, code, verdict);
      assert.deepEqual(validateQualityResult(result), [], verdict);
    }
  });
});

test('the founder view names a FAIL as the next action ahead of a BLOCKED prerequisite, and failure diagnostics carry no escape codes', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const failing = writeScript(scratch, 'failing', path.join(scratch, 'failing.log'), 1);
    const mixed = await runQuality(withCommands(impactedVerification([migrationFile], presentFile), pass, { 'critical-admin': failing }), { repository, base, probes: { ...availableProbes, docker: () => ({ state: 'unavailable', detail: 'Docker daemon reported status 1', remedy: 'Start Docker.' }) } });
    assert.equal(mixed.verdict, 'FAIL');
    const founder = renderQualityView(mixed, 'founder');
    assert.match(founder, /Next action: critical-admin FAIL: exited with status 1/);
    assert.match(founder, /Blocked prerequisites: docker: Docker daemon reported status 1/);
    assert.match(founder, /Failing suites: critical-admin \(exited with status 1\)/);
    assert.equal(tailDiagnostics('\u001b[31mFAIL\u001b[39m expected 1\n\u001b[90mdetail\u001b[0m'), 'FAIL expected 1\ndetail');
  });
});

test('a required suite absent from the selection is reported as FAIL and cannot be skipped silently', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const plan = withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), pass);
    const result = await runQuality({ ...plan, suites: plan.suites.filter(suite => suite.id !== 'critical-admin') }, { repository, base, probes: availableProbes });
    assert.equal(result.verdict, 'FAIL');
    const record = result.suites.find(suite => suite.id === 'critical-admin');
    assert.equal(record.status, 'FAIL');
    assert.match(record.reason, /not selected/);
    assert.ok(result.failures.some(item => item.suite_id === 'critical-admin'));
  });
});

test('validation rejects tampered, inconsistent or unredacted results, and each rule fails for its own reason', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const result = await runQuality(withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), pass), { repository, base, probes: availableProbes });
    assert.deepEqual(validateQualityResult(result), []);
    const resealed = mutate => {
      const body = structuredClone(result);
      delete body.integrity;
      return sealQualityResult(mutate(body));
    };
    const rejects = (label, value, fragment) => {
      const problems = validateQualityResult(value);
      assert.ok(problems.some(problem => problem.includes(fragment)), `${label}: ${problems.join('; ')}`);
    };
    rejects('unsealed verdict change', { ...result, verdict: 'BLOCKED', exit_code: 2 }, 'integrity digest does not match');
    rejects('verdict not re-aggregated', resealed(value => ({ ...value, verdict: 'BLOCKED', exit_code: 2 })), 'deterministic aggregate');
    rejects('exit code changed', resealed(value => ({ ...value, exit_code: 3 })), 'exit code does not match');
    rejects('top-level key removed', resealed(value => {
      delete value.provenance;
      return value;
    }), 'result keys must be exactly');
    rejects('provenance key added', resealed(value => ({ ...value, provenance: { ...value.provenance, extra: true } })), 'provenance keys are invalid');
    rejects('short commit', resealed(value => ({ ...value, provenance: { ...value.provenance, commit_sha: 'abc123' } })), 'commit_sha must be a full SHA');
    rejects('foreign registry', resealed(value => ({ ...value, registry: { ...value.registry, digest: '0'.repeat(64) } })), 'registry digest differs');
    rejects('selection digest altered', resealed(value => ({ ...value, registry: { ...value.registry, selection_sha256: '0'.repeat(64) } })), 'selection digest does not match');
    rejects('selected suite dropped', resealed(value => ({ ...value, suites: value.suites.filter(suite => suite.id !== 'critical-admin') })), 'selection digest does not match');
    rejects('required suite absent', resealed(value => ({ ...value, suites: value.suites.filter(suite => suite.id !== 'critical-admin') })), 'is absent from the result');
    rejects('evidence outside the expected file', resealed(value => ({ ...value, suites: value.suites.map((suite, index) => (index === 0 ? { ...suite, evidence_refs: [{ file: 'C:/outside/evidence.json', sha256: '0'.repeat(64) }] } : suite)) })), 'must name suites/');
    rejects('evidence naming another suite', resealed(value => ({ ...value, suites: value.suites.map((suite, index) => (index === 0 ? { ...suite, evidence_refs: [{ file: `suites/${value.suites[1].id}.json`, sha256: '0'.repeat(64) }] } : suite)) })), 'must name suites/');
    rejects('evidence traversal', resealed(value => ({ ...value, suites: value.suites.map((suite, index) => (index === 0 ? { ...suite, evidence_refs: [{ file: `suites/../${suite.id}.json`, sha256: '0'.repeat(64) }] } : suite)) })), 'must name suites/');
    rejects('hosted backend claimed verified', resealed(value => ({ ...value, environment: { ...value.environment, verification: value.environment.verification.map(item => (item.id === 'hosted-backend' ? { ...item, state: 'VERIFIED' } : item)) } })), 'hosted backends must stay NOT_VERIFIED');
    rejects('verification fact dropped', resealed(value => ({ ...value, environment: { ...value.environment, verification: value.environment.verification.filter(item => item.id !== 'hosted-backend') } })), 'state each fact exactly once');
    rejects('local stack verified without its probe', resealed(value => ({ ...value, suites: value.suites.map(suite => ({ ...suite, requires: suite.requires.filter(item => item.id !== 'local-stack') })), environment: { ...value.environment, verification: value.environment.verification.map(item => (item.id === 'local-stack-identity' ? { ...item, state: 'VERIFIED' } : item)) } })), 'cannot be VERIFIED without an available local-stack probe');
    rejects('unredacted secret', resealed(value => ({ ...value, failures: [...value.failures, { suite_id: 'x', status: 'FAIL', reason: ['token', ['sk', 'live', 'abcdefghijklmnop'].join('_')].join(': ') }] })), 'unredacted secret');
    rejects('passing suite with a failed command', resealed(value => ({ ...value, suites: value.suites.map((suite, index) => (index === 0 ? { ...suite, exit_status: 1 } : suite)) })), 'passed without a successful command');
    rejects('unknown environment verification state', resealed(value => ({ ...value, environment: { ...value.environment, verification: value.environment.verification.map((item, index) => (index === 0 ? { ...item, state: 'PROBABLY' } : item)) } })), 'environment verification states are invalid');
    rejects('evidence digest malformed', resealed(value => ({ ...value, suites: value.suites.map((suite, index) => (index === 0 ? { ...suite, evidence_refs: [{ file: 'suites/fixture.json', sha256: 'abc' }] } : suite)) })), 'with a SHA-256 digest');
    rejects('cost counts altered', resealed(value => ({ ...value, cost: { ...value.cost, executed_suites: value.cost.executed_suites + 1 } })), 'cost does not match the suite records');
    rejects('suite isolation claimed verified', resealed(value => ({ ...value, environment: { ...value.environment, verification: value.environment.verification.map(item => (item.id === 'suite-isolation' ? { ...item, state: 'VERIFIED' } : item)) } })), 'suite isolation must stay DECLARED');
    rejects('worktree fact declared', resealed(value => ({ ...value, environment: { ...value.environment, verification: value.environment.verification.map(item => (item.id === 'worktree-registration' ? { ...item, state: 'DECLARED' } : item)) } })), 'worktree and local stack facts must be VERIFIED or NOT_VERIFIED');
    rejects('two evidence references for one suite', resealed(value => ({ ...value, suites: value.suites.map((suite, index) => (index === 0 ? { ...suite, evidence_refs: [{ file: `suites/${suite.id}.json`, sha256: '0'.repeat(64) }, { file: `suites/${suite.id}.json`, sha256: '0'.repeat(64) }] } : suite)) })), 'at most one reference');
    rejects('AI tokens reported as measured', resealed(value => ({ ...value, cost: { ...value.cost, ai_tokens: 0 } })), 'ai tokens must be reported as NOT_MEASURED');
  });
});

test('per-suite evidence is written outside the repository, each file is digest-linked from the sealed result, and a changed file no longer matches', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const evidence = path.join(scratch, 'evidence');
    const plan = withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), pass);
    const result = await runQuality(plan, { repository, base, probes: availableProbes, evidenceDir: evidence });
    assert.deepEqual(validateQualityResult(result), []);
    const directory = path.join(evidence, result.execution_id);
    for (const suite of result.suites) {
      assert.equal(suite.evidence_refs.length, 1, suite.id);
      const [{ file, sha256 }] = suite.evidence_refs;
      const text = readFileSync(path.join(directory, file), 'utf8');
      assert.equal(createHash('sha256').update(text).digest('hex'), sha256, suite.id);
      assert.equal(JSON.parse(text).id, suite.id);
      assert.equal(containsSecret(text), false, suite.id);
    }
    assert.deepEqual(verifySuiteEvidence(evidence, result), []);
    const first = result.suites[0];
    const [{ file }] = first.evidence_refs;
    const original = readFileSync(path.join(directory, file), 'utf8');
    writeFileSync(path.join(directory, file), '{"tampered":true}\n');
    assert.ok(verifySuiteEvidence(evidence, result).some(problem => problem.includes(first.id) && problem.includes('digest does not match')));
    const forged = `${JSON.stringify({ ...JSON.parse(original), status: 'FAIL' }, null, 2)}\n`;
    writeFileSync(path.join(directory, file), forged);
    const retargeted = structuredClone(result);
    retargeted.suites[0].evidence_refs[0].sha256 = createHash('sha256').update(forged).digest('hex');
    assert.ok(verifySuiteEvidence(evidence, retargeted).some(problem => problem.includes('does not match the sealed record')));
    writeFileSync(path.join(directory, file), original);
    const resultFile = path.join(scratch, 'result.json');
    writeFileSync(resultFile, `${JSON.stringify(result, null, 2)}\n`);
    const validate = args => spawnSync(process.execPath, [path.join(root, 'scripts/check-test-selection.mjs'), '--validate', ...args], { encoding: 'utf8' });
    assert.equal(validate([resultFile, '--evidence-dir', evidence]).status, 0);
    writeFileSync(path.join(directory, file), '{"tampered":true}\n');
    const tampered = validate([resultFile, '--evidence-dir', evidence]);
    assert.equal(tampered.status, 1);
    assert.match(tampered.stderr, /does not verify/);
    await assert.rejects(runQuality(plan, { repository, base, probes: availableProbes, evidenceDir: path.join(repository, 'evidence') }), /outside the repository/);
    const blocker = path.join(scratch, 'evidence-blocker');
    writeFileSync(blocker, 'not a directory\n');
    const blockedLog = path.join(scratch, 'blocked.log');
    const blocked = withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), writeScript(scratch, 'blocked', blockedLog, 0));
    await assert.rejects(runQuality(blocked, { repository, base, probes: availableProbes, evidenceDir: blocker }));
    assert.equal(existsSync(blockedLog), false);
  });
});

test('suite evidence keeps every sealed field exactly and refuses a record that still carries a secret', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-evidence-fields-'));
  try {
    const record = { id: 'fixture-suite', status: 'FAIL', evidence_refs: [], diagnostics: 'token: [REDACTED]\nnext line' };
    const target = writeSuiteEvidence(directory, 'execution-fields', [record]);
    assert.deepEqual(JSON.parse(readFileSync(path.join(target, 'suites/fixture-suite.json'), 'utf8')), { ...record, evidence_refs: [] });
    const leaked = { id: 'leaking-suite', status: 'FAIL', evidence_refs: [], diagnostics: ['token', ['abc', 'def', 'ghi'].join('')].join(': ') };
    assert.throws(() => writeSuiteEvidence(directory, 'execution-leak', [leaked]), /still contains secret-like text/);
    assert.equal(existsSync(path.join(directory, 'execution-leak')), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a suite id that cannot name a file is refused before any evidence directory is created', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-evidence-id-'));
  try {
    assert.throws(() => writeSuiteEvidence(directory, 'execution-id', [{ id: '../escape', evidence_refs: [] }]), /cannot name an evidence file/);
    assert.deepEqual(readdirSync(directory), []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a secret a suite prints never reaches its evidence file, and the sealed evidence still verifies', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const secret = ['sk', 'live', 'abcdefghijklmnop'].join('_');
    const leaker = path.join(scratch, 'leak.mjs');
    writeFileSync(leaker, `console.log('token: ${secret}');\nprocess.exit(1);\n`);
    const evidence = path.join(scratch, 'evidence');
    const plan = withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), leaker);
    const result = await runQuality(plan, { repository, base, probes: availableProbes, evidenceDir: evidence });
    assert.equal(result.verdict, 'FAIL');
    const directory = path.join(evidence, result.execution_id);
    for (const suite of result.suites) {
      const text = readFileSync(path.join(directory, suite.evidence_refs[0].file), 'utf8');
      assert.equal(text.includes(secret), false, suite.id);
    }
    assert.deepEqual(verifySuiteEvidence(evidence, result), []);
  });
});

test('a suite stopped by timeout records no exit status on any platform, so it is not counted as executed', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const sleeper = path.join(scratch, 'sleep.mjs');
    writeFileSync(sleeper, 'setTimeout(() => {}, 60000);\n');
    const plan = withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), sleeper);
    const result = await runQuality(plan, { repository, base, probes: availableProbes, timeoutMs: 1000 });
    const timed = result.suites.filter(suite => /timed out/.test(suite.reason ?? ''));
    assert.ok(timed.length > 0, 'at least one suite must time out');
    for (const suite of timed) {
      assert.equal(suite.status, 'FAIL', suite.id);
      assert.equal(suite.exit_status, null, suite.id);
    }
  });
});

test('a live local stack status reaches the sealed verification only when it binds this checkout and branch', async () => {
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  const scratch = mkdtempSync(path.join(tmpdir(), 'nestscout-identity-'));
  try {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const plan = withCommands(impactedVerification(['supabase/migrations/20260101000000_base.sql'], presentFile, { mode: 'targeted' }), pass);
    const probesFor = reportedBranch => ({
      ...availableProbes,
      'local-stack': observed => localStackProbe(observed, {
        docker: () => ({ state: 'available', detail: 'docker is available to this fixture' }),
        status: () => ({ status: 0, stdout: JSON.stringify({ id: 'c'.repeat(64), branch: reportedBranch, endpoints: { api: 'http://127.0.0.1:54321' } }), stderr: '', error: undefined }),
      }),
    });
    const stateOf = result => result.environment.verification.find(item => item.id === 'local-stack-identity').state;
    const bound = await runQuality(plan, { repository: root, base: head, probes: probesFor(`refs/heads/${branch}`) });
    assert.equal(stateOf(bound), 'VERIFIED');
    assert.deepEqual(validateQualityResult(bound), []);
    const foreign = await runQuality(plan, { repository: root, base: head, probes: probesFor('refs/heads/another-branch') });
    assert.equal(stateOf(foreign), 'NOT_VERIFIED');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('environment verification labels each fact VERIFIED, DECLARED or NOT_VERIFIED, and accepts a stack identity only when it binds this branch', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const result = await runQuality(withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), pass), { repository, base, probes: availableProbes });
    const states = Object.fromEntries(result.environment.verification.map(item => [item.id, item.state]));
    assert.deepEqual(states, { 'worktree-registration': 'VERIFIED', 'local-stack-identity': 'NOT_VERIFIED', 'hosted-backend': 'NOT_VERIFIED', 'suite-isolation': 'DECLARED' });
    const view = renderQualityView(result, 'evidence');
    assert.match(view, /local-stack-identity NOT_VERIFIED/);
    assert.match(view, /AI tokens NOT_MEASURED/);
    const branch = git(repository, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
    const stateOf = (identity, checkout = root) => environmentVerification(checkout, { commit_sha: base, branch: 'stack-branch' }, identity).find(item => item.id === 'local-stack-identity').state;
    assert.equal(stateOf({ id: 'b'.repeat(64), branch: 'stack-branch' }), 'VERIFIED');
    assert.equal(stateOf({ id: 'b'.repeat(64), branch: 'refs/heads/stack-branch' }), 'VERIFIED');
    assert.equal(stateOf({ id: 'b'.repeat(64), branch: null }), 'NOT_VERIFIED');
    assert.equal(stateOf({ id: 'b'.repeat(64), branch: 'another-branch' }), 'NOT_VERIFIED');
    assert.equal(stateOf({ id: 'short', branch: 'stack-branch' }), 'NOT_VERIFIED');
    assert.equal(stateOf(null), 'NOT_VERIFIED');
    assert.equal(stateOf({ id: 'b'.repeat(64), branch: 'stack-branch' }, repository), 'NOT_VERIFIED');
    const unregistered = environmentVerification(repository, { commit_sha: '0'.repeat(40), branch }, null).find(item => item.id === 'worktree-registration');
    assert.equal(unregistered.state, 'NOT_VERIFIED');
  });
});

test('an evidence directory inside the checkout is refused at argument parsing before any suite runs', () => {
  const run = spawnSync(process.execPath, [path.join(root, 'scripts/check-test-selection.mjs'), '--impact', '--plan', '--evidence-dir', path.join(root, '.cache', 'nqh-never-created')], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /outside the repository/);
});

test('the provenance digest changes when an untracked file changes content', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const plan = withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), pass);
    const first = await runQuality(plan, { repository, base, probes: availableProbes });
    writeFileSync(path.join(repository, 'notes.txt'), 'first\n');
    const withFirst = await runQuality(plan, { repository, base, probes: availableProbes });
    writeFileSync(path.join(repository, 'notes.txt'), 'second\n');
    const withSecond = await runQuality(plan, { repository, base, probes: availableProbes });
    assert.notEqual(withFirst.provenance.diff_sha256, first.provenance.diff_sha256);
    assert.notEqual(withSecond.provenance.diff_sha256, withFirst.provenance.diff_sha256);
  });
});

test('a probe that returns an invalid result is recorded as FAIL and never crashes the run', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-probe-'));
  try {
    const marker = path.join(directory, 'ran.txt');
    const suite = syntheticSuite('database-pgtap', `node "${writeScript(directory, 'database', marker, 0)}"`, { requires: ['docker'] });
    const [record] = await executeSuites([suite], { probes: { docker: () => 'unavailable' } });
    assert.equal(record.status, 'FAIL');
    assert.match(record.reason, /docker: probe docker returned an invalid result/);
    assert.equal(existsSync(marker), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('quality evidence cannot reach the repository through a junction, a dangling link or a two-dot directory', () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), 'nestscout-junction-'));
  try {
    const repositoryFixture = path.join(sandbox, 'repository');
    mkdirSync(repositoryFixture);
    const link = path.join(sandbox, 'outside-link');
    symlinkSync(repositoryFixture, link, 'junction');
    assert.throws(() => assertEvidenceOutsideRepository(path.join(link, 'result.json'), repositoryFixture), /outside the repository/);
    const dangling = path.join(sandbox, 'dangling-link');
    symlinkSync(path.join(sandbox, 'missing-target'), dangling, 'junction');
    assert.throws(() => assertEvidenceOutsideRepository(path.join(dangling, 'result.json'), repositoryFixture), /cannot be resolved safely/);
    assert.throws(() => assertEvidenceOutsideRepository(path.join(repositoryFixture, '..cache', 'result.json'), repositoryFixture), /outside the repository/);
    assert.equal(assertEvidenceOutsideRepository(path.join(sandbox, 'result.json'), repositoryFixture), path.join(sandbox, 'result.json'));
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('an untracked nested repository is recorded by name and does not stop provenance', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const nested = path.join(repository, 'vendor-tool');
    mkdirSync(nested);
    git(nested, ['init', '--quiet']);
    writeFileSync(path.join(nested, 'README.md'), 'nested\n');
    const result = await runQuality(withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), pass), { repository, base, probes: availableProbes });
    assert.equal(result.verdict, 'PASS');
    assert.match(result.provenance.diff_sha256, /^[0-9a-f]{64}$/);
  });
});

test('validation reports malformed suites and requirements as problems instead of throwing', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const result = await runQuality(withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), pass), { repository, base, probes: availableProbes });
    const resealed = mutate => {
      const body = structuredClone(result);
      delete body.integrity;
      return sealQualityResult(mutate(body));
    };
    const nullSuite = resealed(value => ({ ...value, suites: [null, ...value.suites.slice(1)] }));
    assert.doesNotThrow(() => validateQualityResult(nullSuite));
    assert.ok(validateQualityResult(nullSuite).some(problem => problem.includes('suite keys are invalid')));
    const blockedWithoutList = resealed(value => ({ ...value, suites: value.suites.map((suite, index) => (index === 0 ? { ...suite, status: 'BLOCKED', reason: 'prerequisite unavailable', requires: 'docker' } : suite)) }));
    assert.doesNotThrow(() => validateQualityResult(blockedWithoutList));
    assert.ok(validateQualityResult(blockedWithoutList).some(problem => problem.includes('requirements are invalid')));
    const scalarEnvironments = resealed(value => ({ ...value, environment: { ...value.environment, environments_used: 5 } }));
    assert.doesNotThrow(() => validateQualityResult(scalarEnvironments));
    assert.ok(validateQualityResult(scalarEnvironments).some(problem => problem.includes('environment values are invalid')));
  });
});

test('the three views render from one validated result without executing its commands', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const marker = path.join(scratch, 'executed.log');
    const writer = writeScript(scratch, 'writer', marker, 0);
    const plan = withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), writer);
    const result = await runQuality(plan, { repository, base, probes: availableProbes });
    const executions = readFileSync(marker, 'utf8');
    const founder = renderQualityView(result, 'founder');
    const engineering = renderQualityView(result, 'engineering');
    const evidence = renderQualityView(result, 'evidence');
    assert.equal(readFileSync(marker, 'utf8'), executions, 'rendering must not run any command');
    assert.match(founder, /Verdict: PASS \(exit 0\)/);
    assert.match(engineering, /Failed suites: none/);
    assert.match(evidence, new RegExp(result.integrity.result_sha256));
    assert.equal(renderQualityView(result, 'founder'), founder);
    assert.throws(() => renderQualityView(result, 'quick'), /Use one view/);
  });
});

test('the command line validates and renders a stored result, and rejects a tampered one', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const blockedProbes = { ...availableProbes, docker: () => ({ state: 'unavailable', detail: 'Docker daemon reported status 1', remedy: 'Start Docker.' }) };
    const result = await runQuality(withCommands(impactedVerification([migrationFile], presentFile), pass), { repository, base, probes: blockedProbes });
    const stored = path.join(scratch, 'result.json');
    writeFileSync(stored, `${JSON.stringify(result, null, 2)}\n`);
    const cli = args => spawnSync(process.execPath, [path.join(root, 'scripts/check-test-selection.mjs'), ...args], { encoding: 'utf8' });
    const valid = cli(['--validate', stored]);
    assert.equal(valid.status, 0, valid.stderr);
    const view = cli(['--view', 'founder', stored]);
    assert.equal(view.status, 0, view.stderr);
    assert.match(view.stdout, /Verdict: BLOCKED \(exit 2\)/);
    writeFileSync(stored, readFileSync(stored, 'utf8').replace('"verdict": "BLOCKED"', '"verdict": "PASS"'));
    const tampered = cli(['--validate', stored]);
    assert.equal(tampered.status, 1);
    assert.match(tampered.stderr, /Invalid quality result/);
  });
});

test('quality evidence is written only outside the repository', () => {
  assert.throws(() => assertEvidenceOutsideRepository(path.join(root, '.cache', 'quality.json')), /outside the repository/);
  const outside = path.join(tmpdir(), 'nestscout-evidence.json');
  assert.equal(assertEvidenceOutsideRepository(outside), path.resolve(outside));
});

test('a mobile-only change runs the mandatory invariants and its mobile gates, never the database reset or the Rust suites', () => {
  const present = () => true;
  const plan = impactedVerification(['apps/mobile/src/features/horizon/kael-tab-bar.tsx'], present);
  assert.equal(plan.mode, 'targeted');
  assert.deepEqual([...plan.required].sort(), ['check-languages', 'check-test-selection', 'critical-admin', 'critical-mobile', 'critical-scripts']);
  const ids = plan.suites.map(suite => suite.id);
  for (const id of ['database-reset', 'database-pgtap', 'finance-rust', 'kael-durable-rust']) assert.ok(!ids.includes(id), id);
  assert.ok(ids.includes('mobile-related') && ids.includes('mobile-testing'));
  assert.ok(!plan.commands.some(command => command === 'npm run db:reset' || command === 'npm run db:test' || command.startsWith('cargo ')));
});

test('stateful suites run only for their own paths, when a dependency selects them, or in full mode', () => {
  const present = () => true;
  const stateful = ['database-reset', 'database-pgtap', 'finance-rust', 'kael-durable-rust'];
  for (const mode of ['targeted', 'extended']) {
    for (const id of stateful) assert.ok(!requiredSuiteIds(mode).includes(id), `${mode} ${id}`);
  }
  for (const id of stateful) assert.ok(requiredSuiteIds('full').includes(id), `full ${id}`);
  const migrated = impactedVerification([migrationFile], present).suites.map(suite => suite.id);
  assert.ok(migrated.includes('database-reset') && migrated.includes('database-pgtap'));
  assert.ok(!migrated.includes('finance-rust') && !migrated.includes('kael-durable-rust'), 'a migration runs no Rust suite');
  const adminLibrary = impactedVerification(['apps/admin/src/lib/ledger.ts'], present).suites.map(suite => suite.id);
  for (const id of stateful) assert.ok(!adminLibrary.includes(id), `admin library ${id}`);
  const finance = impactedVerification(['services/finance/src/lib.rs'], present);
  assert.equal(finance.mode, 'full');
  assert.ok(finance.suites.some(suite => suite.id === 'finance-rust'));
});

test('a suite pulls in the suites it depends on, and a suite without dependencies pulls in nothing', () => {
  assert.deepEqual(withDependencies(['database-pgtap']).sort(), ['database-pgtap', 'database-reset']);
  assert.deepEqual(withDependencies(['database-reset']), ['database-reset']);
  assert.deepEqual(withDependencies(['check-languages', 'critical-mobile']).sort(), ['check-languages', 'critical-mobile']);
});

test('an unusable finance registry keeps its placeholder required, records it as a FAIL, and the result still validates', async () => {
  const withoutWithdrawal = file => file !== 'supabase/tests/database/finance-withdrawal.test.sql';
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const result = await runQuality(withCommands(impactedVerification([migrationFile], withoutWithdrawal), pass), { repository, base, probes: availableProbes });
    assert.equal(result.verdict, 'FAIL');
    const placeholder = result.suites.find(suite => suite.id === 'database-pgtap');
    assert.equal(placeholder.status, 'FAIL');
    assert.match(placeholder.reason, /not selected/);
    for (const id of ['critical-mobile', 'critical-admin', 'critical-scripts', 'database-reset']) assert.equal(result.suites.find(suite => suite.id === id).status, 'PASS', id);
    assert.deepEqual(validateQualityResult(result), []);
  });
});

test('a product test missing from the feature map leaves the finance registries usable and still runs the database suites', () => {
  const productTest = readFeatureMap().features[0].tests[0];
  const plan = impactedVerification([migrationFile], file => file !== productTest);
  assert.ok(plan.reasons.some(reason => reason.startsWith('product registry unusable: critical tests are missing:') && reason.includes(productTest)));
  assert.ok(!plan.reasons.some(reason => reason.startsWith('finance-')));
  assert.ok(plan.suites.some(suite => suite.id === 'database-reset' && suite.command === 'npm run db:reset'));
  assert.ok(plan.suites.some(suite => suite.id === 'database-pgtap' && suite.command === 'npm run db:test'));
  assert.ok(!plan.suites.some(suite => suite.id === 'critical-mobile'));
  assert.ok(plan.required.includes('critical-mobile') && plan.required.includes('critical-scripts'));
});

test('a missing finance Rust manifest blocks only finance-rust in a full run, and pgTAP and the product suites still run', () => {
  const plan = impactedVerification(['services/finance/src/lib.rs'], file => file !== 'services/finance/Cargo.toml');
  assert.equal(plan.mode, 'full');
  assert.ok(plan.reasons.includes('finance-rust registry unusable: finance invariant Rust manifest is missing: services/finance/Cargo.toml'));
  assert.ok(plan.required.includes('finance-rust'));
  assert.ok(!plan.suites.some(suite => suite.id === 'finance-rust'));
  assert.ok(plan.suites.some(suite => suite.id === 'database-pgtap' && suite.command === 'npm run db:test'));
  assert.ok(plan.suites.some(suite => suite.id === 'critical-mobile' && suite.command !== null));
});

test('a result that omits a placeholder its unusable registry requires, or adds a suite nothing requires, is refused', async () => {
  const withoutWithdrawal = file => file !== 'supabase/tests/database/finance-withdrawal.test.sql';
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const result = await runQuality(withCommands(impactedVerification([migrationFile], withoutWithdrawal), pass), { repository, base, probes: availableProbes });
    const resealed = mutate => {
      const body = structuredClone(result);
      delete body.integrity;
      return sealQualityResult(mutate(body));
    };
    assert.deepEqual(validateQualityResult(resealed(value => value)), []);
    const omitted = resealed(value => ({ ...value, suites: value.suites.filter(suite => suite.id !== 'database-pgtap'), required_suites: value.required_suites.filter(id => id !== 'database-pgtap') }));
    assert.match(validateQualityResult(omitted).join('; '), /required suites do not match the effective mode/);
    const added = resealed(value => ({ ...value, required_suites: [...value.required_suites, 'verify-negative'] }));
    assert.match(validateQualityResult(added).join('; '), /required suites do not match the effective mode/);
  });
});

test('every full-check.covers declaration is proven against the real package scripts, and the expansion reaches the mobile Jest run through check:mobile', () => {
  const proof = proveFullCheckCoverage();
  assert.deepEqual(proof.unproven, []);
  assert.deepEqual(proof.proven, declaredFullCheckCovers);
  const invoked = fullCheckInvocations(readPackageScripts());
  assert.ok(invoked.some(entry => entry.scope === null && entry.text === 'npm run check:mobile'));
  assert.ok(invoked.some(entry => entry.scope === 'apps/mobile' && entry.text === 'jest --ci'));
});

test('the coverage proof refuses a declaration the scripts do not invoke, a scoped Jest run standing in for the full run, and an unexpandable full-check', () => {
  const reasonsOf = proof => Object.fromEntries(proof.unproven.map(item => [item.id, item.reason]));
  const notInvoked = reasonsOf(proveFullCheckCoverage({ covers: [...declaredFullCheckCovers, 'verify-negative'] }));
  assert.match(notInvoked['verify-negative'], /npm run verify:negative is not invoked by npm run check/);
  const scoped = readPackageScripts();
  scoped.workspaces['apps/mobile'] = { ...scoped.workspaces['apps/mobile'], test: 'jest --ci --findRelatedTests src/features/horizon/pricing.test.ts' };
  const scopedProof = proveFullCheckCoverage({ packages: scoped });
  assert.deepEqual(scopedProof.unproven.map(item => item.id).sort(), ['mobile-related', 'mobile-testing']);
  assert.match(reasonsOf(scopedProof)['mobile-testing'], /needs an unscoped jest run in apps\/mobile/);
  for (const scopedTest of ['jest --ci --testPathPattern=pricing', 'jest --ci --changedSince=main', 'jest --ci --shard=1/2', 'jest --ci --testNamePattern=pricing', 'jest --ci --onlyChanged']) {
    const flagged = readPackageScripts();
    flagged.workspaces['apps/mobile'] = { ...flagged.workspaces['apps/mobile'], test: scopedTest };
    assert.ok(proveFullCheckCoverage({ packages: flagged }).unproven.some(item => item.id === 'mobile-testing'), scopedTest);
  }
  const broken = readPackageScripts();
  broken.root = { ...broken.root, check: 'npm run check:absent && npm run check:languages' };
  const brokenProof = proveFullCheckCoverage({ packages: broken });
  assert.deepEqual(brokenProof.proven, []);
  assert.equal(brokenProof.unproven.length, declaredFullCheckCovers.length);
  assert.match(brokenProof.unproven[0].reason, /npm script check:absent is not defined/);
  for (const check of ['exit 0 && npm run check:languages', 'npm run check:languages || npm run check:absent', 'npm run check:languages # npm run check:absent', 'npm run check:languages ; npm run check:absent', 'npm run check:languages\nexit 0 && npm run check:absent', '! exit 0 && npm run check:languages', 'builtin exit 0 && npm run check:languages', "npm run 'check:languages' && npm run check:absent", 'npm run check:languages %COMSPEC% && npm run check:absent']) {
    const shell = readPackageScripts();
    shell.root = { ...shell.root, check };
    const shellProof = proveFullCheckCoverage({ packages: shell });
    assert.deepEqual(shellProof.proven, [], check);
    assert.match(shellProof.unproven[0].reason, /uses shell syntax the coverage proof does not read/, check);
  }
  assert.match(proveFullCheckCoverage({ covers: ['no-such-suite'] }).unproven[0].reason, /no suite definition/);
  const absent = proveFullCheckCoverage({ exists: () => false });
  assert.deepEqual(absent.unproven.map(item => item.id), ['mobile-testing']);
  assert.match(absent.unproven[0].reason, /scoped paths do not exist: src\/testing/);
});

test('the coverage proof accepts an unscoped Jest run with ordinary flags, and still proves mobile-testing', () => {
  const ordinary = readPackageScripts();
  ordinary.workspaces['apps/mobile'] = { ...ordinary.workspaces['apps/mobile'], test: 'jest --ci --runInBand --coverage' };
  assert.ok(proveFullCheckCoverage({ packages: ordinary }).proven.includes('mobile-testing'));
});

test('the unscoped mobile Jest run lists every src/testing test file, so the mobile-testing declaration holds at the Jest level', () => {
  const mobile = path.join(root, 'apps/mobile');
  const listed = spawnSync('npm', ['exec', '--workspace', 'apps/mobile', '--', 'jest', '--ci', '--listTests'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(listed.status, 0, listed.stderr);
  const files = new Set(listed.stdout.split(/\r?\n/).filter(Boolean).map(line => path.relative(mobile, line.trim()).split(path.sep).join('/')));
  const testing = readdirSync(path.join(mobile, 'src/testing')).filter(name => /\.test\.tsx?$/.test(name));
  assert.ok(testing.length > 0);
  for (const name of testing) assert.ok(files.has(`src/testing/${name}`), name);
});

test('test impact selects related tests with paths that resolve from the mobile workspace and widens for everything else', () => {
  const present = () => true;
  const source = 'apps/mobile/src/features/horizon/pricing.ts';
  const test = 'apps/mobile/src/features/horizon/pricing.test.ts';
  const related = impactedVerification([source, test], present);
  assert.equal(related.full, false);
  assert.deepEqual(related.commands, [
    'npm run check:test-selection',
    'npm run check:languages',
    'npm exec --workspace apps/mobile -- jest --ci --findRelatedTests src/features/horizon/customer-sections.test.tsx src/features/horizon/horizon-sections.test.tsx src/features/horizon/worker-sections.test.tsx',
    'npm run test:admin',
    'node scripts/run-tests.mjs scripts/kael-core.test.mjs scripts/playwright-guard.test.mjs',
    'npm exec --workspace apps/mobile -- jest --ci --findRelatedTests src/features/horizon/pricing.test.ts src/features/horizon/pricing.ts',
    'npm exec --workspace apps/mobile -- jest --ci src/testing',
  ]);
  const real = 'apps/mobile/src/features/horizon/kael-phase.ts';
  const selection = impactedVerification([real]).commands.find(command => command.includes('--findRelatedTests') && command.includes('kael-phase.ts'));
  assert.ok(selection, 'a changed mobile file must select its related Jest command');
  const relative = selection.slice(selection.indexOf('--findRelatedTests ') + '--findRelatedTests '.length);
  const listed = spawnSync('npx', ['jest', '--listTests', '--findRelatedTests', relative], { cwd: path.join(root, 'apps/mobile'), encoding: 'utf8', shell: process.platform === 'win32' });
  assert.ok(listed.stdout.split(/\r?\n/).some(line => /kael-phase\.test\.ts$/.test(line)), 'Jest must resolve the emitted path to the owning test');
  assert.deepEqual(impactedVerification(['supabase/migrations/20260101000000_base.sql'], present).commands, [
    'npm run check:test-selection',
    'npm run check:languages',
    'npm exec --workspace apps/mobile -- jest --ci --findRelatedTests src/features/horizon/customer-sections.test.tsx src/features/horizon/horizon-sections.test.tsx src/features/horizon/worker-sections.test.tsx',
    'npm run test:admin',
    'node scripts/run-tests.mjs scripts/kael-core.test.mjs scripts/playwright-guard.test.mjs',
    'npm run db:reset',
    'npm run db:test',
    'npm run verify:supabase',
    'npm run typecheck:db',
    'npm run typecheck:kael',
    'node scripts/run-tests.mjs scripts/kael-core.test.mjs scripts/kael-evaluation.test.mjs scripts/kael-knowledge.test.mjs scripts/kael-live-evaluation.test.mjs scripts/kael-security-evaluation.test.mjs && npm run kael:knowledge:validate',
    'npm run check:mobile',
    'npm run check:admin',
  ]);
  assert.deepEqual(impactedVerification(['apps/admin/src/lib/ledger.ts'], present).commands, [
    'npm run check:test-selection',
    'npm run check:languages',
    'npm exec --workspace apps/mobile -- jest --ci --findRelatedTests src/features/horizon/customer-sections.test.tsx src/features/horizon/horizon-sections.test.tsx src/features/horizon/worker-sections.test.tsx',
    'npm run test:admin',
    'node scripts/run-tests.mjs scripts/kael-core.test.mjs scripts/playwright-guard.test.mjs',
    'npm run typecheck:kael',
    'node scripts/run-tests.mjs scripts/kael-core.test.mjs scripts/kael-evaluation.test.mjs scripts/kael-knowledge.test.mjs scripts/kael-live-evaluation.test.mjs scripts/kael-security-evaluation.test.mjs && npm run kael:knowledge:validate',
    'npm run check:mobile',
    'npm run check:admin',
  ]);
  const fullSet = impactedVerification([], present).commands;
  for (const shared of ['scripts/check-example.mjs', '.githooks/pre-commit', '.github/workflows/ci.yml', '.claude/settings.json', 'package.json', 'AGENTS.md', 'docs/operations.md', 'apps/mobile/package.json', 'apps/mobile/src/testing/design-governance.test.ts', 'services/kael-core/src/lib.rs', 'apps/mobile/src/features/horizon/with space.ts']) {
    const widened = impactedVerification([source, shared], present);
    assert.equal(widened.full, true, shared);
    assert.deepEqual(widened.commands, fullSet, shared);
  }
  const deleted = impactedVerification([source], file => file !== source);
  assert.equal(deleted.full, true, 'a deleted file widens to the full check');
  assert.deepEqual(deleted.commands, impactedVerification([], present).commands, 'a deleted file widens to exactly the full set');
  assert.equal(impactedVerification([], present).mode, 'full', 'an empty selection widens; the unmapped-selection test checks the rest');
});

test('a resealed result cannot pass a suite the registry leaves without a runner, or move a suite off its registry definition', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const plan = withCommands(impactedVerification([sourceFile], presentFile, { mode: 'full' }), pass);
    const result = await runQuality(plan, { repository, base, probes: availableProbes });
    assert.deepEqual(validateQualityResult(result), []);
    const withoutMobile = await runQuality({ ...plan, suites: plan.suites.filter(suite => suite.id !== 'critical-mobile') }, { repository, base, probes: availableProbes });
    assert.equal(withoutMobile.suites.find(suite => suite.id === 'critical-mobile').reason, 'required suite was not selected for this run');
    assert.deepEqual(validateQualityResult(withoutMobile), [], 'an honest placeholder for a required suite validates');
    assert.match(renderQualityView(withoutMobile, 'founder'), /Failing suites: critical-mobile \(required suite was not selected for this run\)/);
    assert.match(renderQualityView(withoutMobile, 'founder'), /Release risk: not releasable from this run; \d+ suites? did not pass/);
    const resealed = mutate => {
      const body = structuredClone(result);
      delete body.integrity;
      return sealQualityResult(mutate(body));
    };
    const changeSuite = (id, change) => value => ({ ...value, suites: value.suites.map(suite => (suite.id === id ? { ...suite, ...change } : suite)) });
    const problemsOf = value => validateQualityResult(value).join('; ');
    assert.match(problemsOf(resealed(changeSuite('native-ios-acceptance', { status: 'PASS', command: 'node forged.mjs', exit_status: 0, reason: null }))), /native-ios-acceptance passed without signed external evidence provenance/);
    assert.match(problemsOf(resealed(changeSuite('native-ios-acceptance', { status: 'PASS', command: 'node forged.mjs', exit_status: 0, reason: null, reasons: ['required by the mode but absent from the selection'] }))), /native-ios-acceptance is not the placeholder for an unselected required suite/);
    assert.match(problemsOf(resealed(changeSuite('critical-mobile', { reasons: ['required by the mode but absent from the selection'] }))), /critical-mobile is not the placeholder/);
    assert.match(problemsOf(resealed(changeSuite('critical-mobile', { component: 'apps/admin' }))), /critical-mobile does not match its registry definition/);
    assert.match(problemsOf(resealed(changeSuite('critical-mobile', { requires: [{ id: 'docker', state: 'available', detail: 'forged', remedy: null }] }))), /critical-mobile requirements do not match its registry definition/);
    assert.match(problemsOf(resealed(changeSuite('database-pgtap', { depends_on: [] }))), /database-pgtap dependencies do not match its registry definition/);
    assert.match(problemsOf(resealed(changeSuite('database-reset', { status: 'FAIL', reason: 'forged', exit_status: 1 }))), /database-pgtap passed before a dependency passed/);
    assert.match(problemsOf(resealed(value => ({ ...value, provenance: { ...value.provenance, stable_during_run: 'yes' } }))), /stable_during_run must be boolean/);
    assert.match(problemsOf(resealed(value => ({ ...value, required_suites: [...value.required_suites, 'check-mobile'] }))), /required suites do not match the effective mode/);
    assert.match(problemsOf(resealed(value => ({ ...value, required_suites: [...value.required_suites, value.required_suites[0]] }))), /required suites do not match the effective mode/);
  });
});

test('a working tree that changes while the suites run never reports PASS, and the result says why', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const mutate = path.join(scratch, 'mutate.mjs');
    writeFileSync(mutate, "import { writeFileSync } from 'node:fs';\nwriteFileSync('written-during-run.txt', 'changed');\n");
    const result = await runQuality(withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), mutate), { repository, base, probes: availableProbes });
    assert.equal(result.provenance.stable_during_run, false);
    assert.equal(result.verdict, 'FAIL');
    assert.equal(result.exit_code, 1);
    assert.deepEqual(result.failures, []);
    assert.ok(result.reasons.some(reason => reason.includes('changed or could not be re-read')));
    assert.deepEqual(validateQualityResult(result), []);
    assert.match(renderQualityView(result, 'founder'), /Run stability: not stable: the working tree changed/);
    assert.match(renderQualityView(result, 'founder'), /Release risk: not releasable from this run; no selected suite failed/);
    const forgedPass = sealQualityResult({ ...structuredClone(result), verdict: 'PASS', exit_code: 0, integrity: undefined });
    assert.ok(validateQualityResult(forgedPass).some(problem => problem.includes('never PASS for a tree that changed')));
  });
});

test('a plan made from a different file list than the run snapshot is not stable, and an untracked nested repository changes the diff digest', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const quiet = path.join(scratch, 'quiet.mjs');
    writeFileSync(quiet, 'process.exit(0);\n');
    writeFileSync(path.join(repository, 'late.txt'), 'added after planning');
    const plan = withCommands(impactedVerification([sourceFile], presentFile, { mode: 'targeted' }), quiet);
    const matching = await runQuality(plan, { repository, base, probes: availableProbes, plannedFiles: changedFiles(repository, base) });
    assert.equal(matching.provenance.stable_during_run, true);
    const stale = await runQuality(plan, { repository, base, probes: availableProbes, plannedFiles: [sourceFile] });
    assert.equal(stale.provenance.stable_during_run, false);
    assert.notEqual(stale.verdict, 'PASS');
    const nested = path.join(repository, 'vendor');
    mkdirSync(nested);
    git(nested, ['init', '--quiet']);
    writeFileSync(path.join(nested, 'inner.txt'), 'one');
    const before = diffDigest(repository, base);
    writeFileSync(path.join(nested, 'inner.txt'), 'two');
    assert.notEqual(diffDigest(repository, base), before);
  });
});

test('a result is persisted exactly, and a write that fails reports only its code, never success', () => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'nestscout-persist-'));
  try {
    const result = { execution_id: 'fixture-execution', verdict: 'PASS', exit_code: 0 };
    const target = path.join(scratch, 'result.json');
    assert.equal(persistQualityResult(result, { evidence: target }), null);
    assert.equal(readFileSync(target, 'utf8'), `${JSON.stringify(result, null, 2)}\n`);
    const blocker = path.join(scratch, 'blocker');
    writeFileSync(blocker, 'not a directory');
    const failedFile = persistQualityResult(result, { evidence: path.join(blocker, 'result.json') });
    assert.match(failedFile, /^[A-Za-z][A-Za-z ]*$/, 'a failure reports an error code, not a path');
    assert.ok(!String(failedFile).includes(scratch));
    mkdirSync(path.join(scratch, 'fixture-execution'));
    assert.equal(persistQualityResult(result, { evidenceDir: scratch }), null);
    assert.equal(readFileSync(path.join(scratch, 'fixture-execution', 'result.json'), 'utf8'), `${JSON.stringify(result, null, 2)}\n`);
    assert.match(persistQualityResult(result, { evidenceDir: blocker }), /^[A-Za-z][A-Za-z ]*$/, 'a second file that cannot be written is reported');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('a local stack that stops between probes stops verifying its identity', () => {
  const observed = {};
  const running = { docker: () => ({ state: 'available', detail: 'docker is available to this fixture' }), status: () => ({ status: 0, stdout: JSON.stringify({ id: 'c'.repeat(64), branch: 'refs/heads/main', endpoints: { api: 'http://127.0.0.1:54321' } }), stderr: '', error: undefined }) };
  assert.equal(localStackProbe(observed, running).state, 'available');
  assert.ok(observed.localStackIdentity);
  localStackProbe(observed, { docker: running.docker, status: () => ({ status: 1, stdout: '', stderr: 'stopped', error: undefined }) });
  assert.equal(observed.localStackIdentity, null);
});

test('the comparison base comes from the event, then the merge base, and an unresolved base checks nothing explicitly', () => selectionFixture(({ repository, run }) => {
  run(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-q', '-m', 'chore: baseline']);
  const head = run(['rev-parse', 'HEAD']).trim();
  const previous = process.env.BASE_SHA;
  try {
    process.env.BASE_SHA = head;
    assert.equal(targetBase(repository), head);
    for (const unresolved of ['', '0000000000000000000000000000000000000000']) {
      process.env.BASE_SHA = unresolved;
      assert.equal(targetBase(repository), null);
    }
    delete process.env.BASE_SHA;
    assert.equal(targetBase(repository), null);
    const actions = process.env.GITHUB_ACTIONS;
    try {
      process.env.GITHUB_ACTIONS = 'true';
      assert.throws(() => checkNewTestSuites(repository, null), /No comparison base/);
      delete process.env.GITHUB_ACTIONS;
      assert.doesNotThrow(() => checkNewTestSuites(repository, null));
    } finally {
      if (actions === undefined) delete process.env.GITHUB_ACTIONS;
      else process.env.GITHUB_ACTIONS = actions;
    }
  } finally {
    if (previous === undefined) delete process.env.BASE_SHA;
    else process.env.BASE_SHA = previous;
  }
}));

test('persistent test selection covers every test exactly once in both Git states', () => selectionFixture(({ repository, write, run }) => {
  assert.doesNotThrow(() => checkTestSelection(repository));
  write('scripts/unselected.test.mjs', 'test fixture\n');
  assert.throws(() => checkTestSelection(repository), /unselected persistent test/);
  run(['add', '--', 'scripts/unselected.test.mjs']);
  assert.throws(() => checkTestSelection(repository), /unselected persistent test/);
  write('package.json', readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.throws(() => checkTestSelection(repository), /unselected persistent test/);
}));

test('mutated aggregate and weakened test commands are rejected', () => selectionFixture(({ repository, write, run, scripts }) => {
  const mutate = (change, expected) => {
    const candidate = { ...scripts };
    change(candidate);
    write('package.json', JSON.stringify({ scripts: candidate }) + '\n');
    assert.throws(() => checkTestSelection(repository), expected);
    run(['add', '--', 'package.json']);
    assert.throws(() => checkTestSelection(repository), expected);
    write('package.json', JSON.stringify({ scripts }) + '\n');
    run(['add', '--', 'package.json']);
    assert.doesNotThrow(() => checkTestSelection(repository));
  };
  mutate(value => { value.check = value.check.replace('npm run check:test-selection', 'echo optional'); }, /aggregate check/);
  for (const omitted of ['check:mobile', 'check:admin', 'check:lessons', 'check:skills', 'typecheck:kael']) {
    mutate(value => { value.check = value.check.split(' && ').filter(command => command !== `npm run ${omitted}`).join(' && '); }, new RegExp(`mandatory check omitted: ${omitted}`));
  }
  mutate(value => { value['verify:negative'] = 'node scripts/verify-negative.mjs && node scripts/run-tests.mjs scripts/check-hygiene.test.mjs'; }, /unselected persistent test/);
  mutate(value => { value['verify:negative'] += ' || true'; }, /invalid or unsafe test target/);
  mutate(value => { value['db:mcp:test'] = 'echo pass'; }, /test runner must execute/);
}));

test('mutation examples reject unapproved delivery metadata while accepting legitimate changes', () => {
  assert.doesNotThrow(() => checkMessage('test: preserve honest test evidence'));
  const mutations = [
    'test: preserve honest test evidence\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
    'test: preserve honest test evidence\n\nAuthor: Codex',
    'test: preserve honest test evidence [skip ci]',
    'test: preserve honest test evidence\n\nCodex - Co-Founder',
  ];
  for (const candidate of mutations) assert.throws(() => checkMessage(candidate));
});

test('staged secret mutations are detected with clean or absent working copies', () => fixture(({ repository, write, run }) => {
  const file = 'scripts/secret-fixture.json';
  const token = ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
  assert.match(token, /^ghp_[A-Za-z0-9]{36}$/);
  const detection = spawnSync(toolPath('gitleaks'), ['stdin', '--no-banner', '--redact', '--report-format', 'json', '--report-path', '-'], {
    cwd: repository, env: gitEnvironment(), input: JSON.stringify({ token }) + '\n', encoding: 'utf8',
  });
  assert.ifError(detection.error);
  assert.equal(detection.status, 1);
  assert.ok(!(detection.stdout + detection.stderr).includes(token), 'Native fixture detection must remain redacted.');
  assert.ok(JSON.parse(detection.stdout).some(finding => finding.RuleID === 'github-pat' && finding.Entropy > 3),
    'The synthetic fixture must exercise the pinned GitHub PAT rule, not a generic-rule fallback.');
  write(file, JSON.stringify({ token }) + '\n');
  run(['add', '--', file]);
  write(file, '{}\n');
  assert.throws(() => scanStaged(repository, 'pipe'), error =>
    error.status === 1 && !(String(error.stdout) + String(error.stderr)).includes(token));
  rmSync(path.join(repository, file));
  assert.throws(() => scanStaged(repository, 'pipe'), error =>
    error.status === 1 && !(String(error.stdout) + String(error.stderr)).includes(token));
  run(['rm', '--cached', '--', file]);
  assert.doesNotThrow(() => scanStaged(repository, 'pipe'));
}));

const syntheticToken = () => ['gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
const suppression = ['gitleaks', ':', 'allow'].join('');
const suppressed = (token, style) => ({
  hash: `token=${token} # ${suppression}\n`,
  html: `Example: token=${token} <!-- ${suppression} -->\n`,
  slash: `export const token = '${token}'; // ${suppression}\n`,
  spaced: `token=${token} #   ${suppression.toUpperCase()}\n`,
}[style]);
const scanHistory = repository => execFileSync(toolPath('gitleaks'), ['git', ...secretScanOptions, '--log-opts=--all', repository], { cwd: repository, env: secretScanEnvironment(), stdio: 'pipe' });
const scanFiles = directory => execFileSync(toolPath('gitleaks'), ['dir', ...secretScanOptions, directory], { cwd: directory, env: secretScanEnvironment(), stdio: 'pipe' });
const detected = scan => { try { scan(); return false; } catch (error) { return error.status === 1 && /leaks found/.test(String(error.stderr) + String(error.stdout)); } };
const commit = (repository, message) => git(repository, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', message]);

test('inline Gitleaks suppression cannot hide a staged secret whose working file is clean', () => fixture(({ repository, write, run }) => {
  for (const [file, style] of [['docs/example.md', 'html'], ['scripts/example.mjs', 'slash'], ['scripts/example.json', 'hash'], ['docs/spaced.md', 'spaced']]) {
    write(file, suppressed(syntheticToken(), style));
    run(['add', '--', file]);
    write(file, 'clean\n');
    assert.ok(detected(() => scanStaged(repository, 'pipe')), `${style} suppression hid a staged secret`);
    run(['rm', '--cached', '--force', '--quiet', '--', file]);
  }
  write('docs/example.md', 'Gitleaks reports are redacted; no credential is present.\n');
  run(['add', '--', 'docs/example.md']);
  assert.doesNotThrow(() => scanStaged(repository, 'pipe'));
}));

test('inline Gitleaks suppression cannot hide secrets in history or the working copy', () => fixture(({ repository, write, run }) => {
  write('docs/note.md', suppressed(syntheticToken(), 'html'));
  assert.ok(detected(() => scanFiles(repository)), 'working-copy scan honored a suppression');
  run(['add', '.']);
  commit(repository, 'docs: add note');
  run(['rm', '--quiet', '--force', '--', 'docs/note.md']);
  commit(repository, 'docs: remove note');
  assert.ok(detected(() => scanHistory(repository)), 'history scan honored a suppression');
}));

test('ambient Gitleaks configuration cannot allowlist a staged secret', () => fixture(({ repository, write, run }) => {
  write('docs/example.md', `token=${syntheticToken()}\n`);
  run(['add', '--', 'docs/example.md']);
  const allowlist = "[extend]\nuseDefault = true\n[[allowlists]]\nregexes = ['''ghp_[A-Za-z0-9]{36}''']\n";
  const saved = process.env.GITLEAKS_CONFIG_TOML;
  process.env.GITLEAKS_CONFIG_TOML = allowlist;
  try {
    assert.ok(detected(() => scanStaged(repository, 'pipe')), 'ambient configuration hid a staged secret');
  } finally {
    if (saved === undefined) delete process.env.GITLEAKS_CONFIG_TOML; else process.env.GITLEAKS_CONFIG_TOML = saved;
  }
}));

test('Gitleaks ignore and configuration files remain unapproved repository paths', () => fixture(({ repository, write }) => {
  for (const file of ['.gitleaksignore', '.gitleaks.toml', 'docs/.gitleaksignore']) {
    write(file, 'example\n');
    assert.throws(() => checkHygiene(repository), /No approved naming convention/, file);
    rmSync(path.join(repository, file));
  }
}));

const workflowSource = readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
const unsafeWorkflowMutations = {
  'pull_request_target trigger': text => text.replace('  pull_request:', '  pull_request_target:'),
  'workflow_run trigger': text => text.replace('  pull_request:', '  workflow_run:\n    workflows: [Other]\n  pull_request:'),
  'issue_comment trigger': text => text.replace('  pull_request:', '  issue_comment:\n    types: [created]\n  pull_request:'),
  'push to every branch': text => text.replace('branches: [main]', "branches: ['**']"),
  'push without branch filter': text => text.replace('  push:\n    branches: [main]', '  push:'),
  'push of tags': text => text.replace('branches: [main]', 'branches: [main]\n    tags: [v*]'),
  'write-all token': text => text.replace('permissions:\n  contents: read', 'permissions: write-all'),
  'top-level write permission': text => text.replace('contents: read', 'contents: write'),
  'missing top-level permissions': text => text.replace('permissions:\n  contents: read\n\n', ''),
  'job-level write permission': text => text.replace('    timeout-minutes: 10\n', '    timeout-minutes: 10\n    permissions:\n      pull-requests: write\n'),
  'mutable action tag': text => text.replaceAll('actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803 # v6', 'actions/checkout@v6'),
  'mutable action branch': text => text.replace('actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38 # v6', 'actions/setup-node@main'),
  'abbreviated action SHA': text => text.replace('actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803', 'actions/checkout@d23441a'),
  'unpinned Docker action': text => text.replace('actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38 # v6', 'docker://alpine:3'),
  'unpinned reusable workflow': text => text.replace('    runs-on: ubuntu-24.04\n', '    uses: owner/repo/.github/workflows/x.yml@v1\n'),
};

test('current hosted workflows satisfy the trust policy in index and working tree', () => {
  assert.doesNotThrow(() => checkWorkflowPolicy(root));
  for (const mutation of Object.values(unsafeWorkflowMutations)) assert.notEqual(mutation(workflowSource), workflowSource);
});

test('unsafe workflow changes fail in each Git state and for additional workflow files', () => fixture(({ repository, write, run }) => {
  for (const [label, mutate] of Object.entries(unsafeWorkflowMutations)) {
    for (const file of ['.github/workflows/ci.yml', '.github/workflows/extra.yml']) {
      write('.github/workflows/ci.yml', workflowSource);
      run(['add', '.']);
      assert.doesNotThrow(() => checkWorkflowPolicy(repository));
      write(file, mutate(workflowSource));
      assert.throws(() => checkWorkflowPolicy(repository), /Unsafe working workflow/, `${label} (working ${file})`);
      run(['add', '.']);
      write(file, workflowSource);
      assert.throws(() => checkWorkflowPolicy(repository), /Unsafe index workflow/, `${label} (index ${file})`);
      run(['rm', '--cached', '--force', '--quiet', '--', file]);
      run(['add', '.']);
      if (file.endsWith('extra.yml')) rmSync(path.join(repository, file));
    }
  }
}));

const releaseFile = '.github/workflows/release-version.yml';
const releaseSource = readFileSync(path.join(root, releaseFile), 'utf8');
const unsafeReleaseMutations = {
  'top-level write permission': text => text.replace('permissions:\n  contents: read', 'permissions:\n  contents: write'),
  'extra job permission': text => text.replace('      contents: write\n', '      contents: write\n      pull-requests: write\n'),
  'write-all job permission': text => text.replace('    permissions:\n      contents: write\n', '    permissions: write-all\n'),
  'extra trigger': text => text.replace('on:\n  push:', 'on:\n  workflow_dispatch:\n  push:'),
  'pull request trigger': text => text.replace('on:\n  push:\n    branches: [main]', 'on:\n  pull_request:'),
  'renamed job': text => text.replace('jobs:\n  release:', 'jobs:\n  publish:'),
  'extra job': text => `${text}  other:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo other\n`,
  'mutable action tag': text => text.replace('actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803', 'actions/checkout@v6'),
};

test('only the release workflow may write contents, and only from its release job on push to main', () => fixture(({ repository, write }) => {
  write(releaseFile, releaseSource);
  assert.doesNotThrow(() => checkWorkflowPolicy(repository));
  for (const [label, mutate] of Object.entries(unsafeReleaseMutations)) {
    const mutated = mutate(releaseSource);
    assert.notEqual(mutated, releaseSource, label);
    write(releaseFile, mutated);
    assert.throws(() => checkWorkflowPolicy(repository), /Unsafe working workflow/, label);
  }
  write(releaseFile, releaseSource);
  write('.github/workflows/extra.yml', releaseSource);
  assert.throws(() => checkWorkflowPolicy(repository), /Unsafe working workflow .*extra\.yml.*read-only/);
}));

const reviewFile = '.github/workflows/claude-review.yml';
const reviewSource = readFileSync(path.join(root, reviewFile), 'utf8');
const unsafeReviewMutations = {
  'extra job permission': text => text.replace('      id-token: write\n', '      id-token: write\n      actions: write\n'),
  'contents write': text => text.replace('      contents: read\n      pull-requests: write', '      contents: write\n      pull-requests: write'),
  'write-all job permission': text => text.replace('    permissions:\n      contents: read\n      pull-requests: write\n      id-token: write\n', '    permissions: write-all\n'),
  'pull_request_target trigger': text => text.replace('  pull_request:\n', '  pull_request_target:\n'),
  'extra trigger': text => text.replace('on:\n', 'on:\n  workflow_dispatch:\n'),
  'edited comment trigger': text => text.replace('types: [created]', 'types: [created, edited]'),
  'renamed job': text => text.replace('jobs:\n  review:', 'jobs:\n  other:'),
  'extra job': text => `${text}  other:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo other\n`,
  'any commenter': text => text.replace('"COLLABORATOR"', '"COLLABORATOR","NONE"'),
  'broadened condition': text => text.replace('github.event.comment.author_association)))', 'github.event.comment.author_association))) || true'),
  'review on every push': text => text.replace('types: [opened, ready_for_review]', 'types: [opened, ready_for_review, synchronize]'),
  'default pull request activity': text => text.replace('    types: [opened, ready_for_review]\n', ''),
  'mutable action tag': text => text.replace(/claude-code-action@[a-f0-9]{40}/, 'claude-code-action@v1'),
};

test('only the review workflow may comment on pull requests, and only for trusted commenters', () => fixture(({ repository, write }) => {
  write(reviewFile, reviewSource);
  assert.doesNotThrow(() => checkWorkflowPolicy(repository));
  for (const [label, mutate] of Object.entries(unsafeReviewMutations)) {
    const mutated = mutate(reviewSource);
    assert.notEqual(mutated, reviewSource, label);
    write(reviewFile, mutated);
    assert.throws(() => checkWorkflowPolicy(repository), /Unsafe working workflow/, label);
  }
  write(reviewFile, reviewSource);
  write('.github/workflows/extra.yml', reviewSource);
  assert.throws(() => checkWorkflowPolicy(repository), /Unsafe working workflow .*extra\.yml.*untrusted trigger: issue_comment/);
}));

test('workflow lint rejects policy violations that actionlint accepts', () => fixture(({ repository, write }) => {
  write('.github/workflows/ci.yml', workflowSource.replace('contents: read', 'contents: write'));
  assert.throws(() => checkWorkflows(repository, 'pipe'), /Unsafe working workflow .*read-only/);
}));

test('safe workflow variants remain accepted', () => fixture(({ repository, write }) => {
  const variants = [
    workflowSource.replace('permissions:\n  contents: read', 'permissions: read-all'),
    workflowSource.replace('permissions:\n  contents: read', 'permissions: {}'),
    workflowSource.replace('  pull_request:', '  workflow_dispatch:\n  pull_request:'),
    workflowSource.replace('      - name: Set up Node.js', '      - uses: ./.github/actions/local\n      - name: Set up Node.js'),
    workflowSource.replace('    steps:\n      - name: Check out full history', `    permissions:\n      contents: read\n    steps:\n      - name: Check out full history`),
  ];
  for (const variant of variants) {
    write('.github/workflows/ci.yml', variant);
    assert.doesNotThrow(() => checkWorkflowPolicy(repository));
  }
}));

test('mobile Jest must discover tests independently of the checkout path and fail on an empty selection', () => selectionFixture(({ repository, write, run }) => {
  const original = readFileSync(path.join(root, 'apps/mobile/package.json'), 'utf8');
  const mutate = (change, expected) => {
    const candidate = JSON.parse(original);
    change(candidate);
    write('apps/mobile/package.json', JSON.stringify(candidate) + '\n');
    assert.throws(() => checkTestSelection(repository), expected);
    run(['add', '--', 'apps/mobile/package.json']);
    assert.throws(() => checkTestSelection(repository), expected);
    write('apps/mobile/package.json', original);
    run(['add', '--', 'apps/mobile/package.json']);
    assert.doesNotThrow(() => checkTestSelection(repository));
  };
  assert.doesNotThrow(() => checkTestSelection(repository));
  mutate(value => { delete value.jest.passWithNoTests; }, /fail when it finds no tests/);
  mutate(value => { value.jest.passWithNoTests = true; }, /fail when it finds no tests/);
  mutate(value => { value.scripts.test = 'jest --ci --passWithNoTests'; }, /exactly jest --ci/);
  mutate(value => { value.jest.testMatch = ['<rootDir>/src/**/*.test.ts']; }, /rootDir-independent/);
  mutate(value => { value.jest.testMatch = []; }, /rootDir-independent/);
  mutate(value => { value.jest.testMatch = ['**/*.spec.ts']; }, /rootDir-independent/);
  mutate(value => { value.jest.testRegex = '.*'; }, /rootDir-independent/);
  mutate(value => { value.jest.testMatch = ['**/*.test.ts']; }, /rootDir-independent/);
  mutate(value => { value.jest.roots = ['<rootDir>/src']; }, /roots must stay unset/);
  for (const [key, setting] of [['testPathIgnorePatterns', ['/features/']], ['modulePathIgnorePatterns', ['/x/']], ['projects', ['<rootDir>']], ['retryTimes', 2], ['bail', 1],
    ['testNamePattern', 'a'], ['onlyChanged', true], ['findRelatedTests', true], ['testFailureExitCode', 0], ['testRunner', 'x'], ['globalSetup', 'x.js'], ['globalTeardown', 'x.js'],
    ['rootDir', 'src/lib'], ['testSequencer', 'x'], ['reporters', []]]) {
    mutate(value => { value.jest[key] = setting; }, /must not filter, retry or stop early/);
  }
  mutate(value => { value.jest.preset = 'react-native'; }, /jest-expo preset/);
  const adminOriginal = readFileSync(path.join(root, 'apps/admin/package.json'), 'utf8');
  for (const command of ['node --test --test-skip-pattern=x src/lib/*.test.ts', 'node --test --test-only src/lib/*.test.ts', 'node --test src/lib/a.test.ts']) {
    const candidate = JSON.parse(adminOriginal);
    candidate.scripts.test = command;
    write('apps/admin/package.json', JSON.stringify(candidate) + '\n');
    assert.throws(() => checkTestSelection(repository), /admin test command must be exactly/);
  }
  write('apps/admin/package.json', adminOriginal);
  assert.doesNotThrow(() => checkTestSelection(repository));
  const disable = (file, content, expected) => {
    write(file, content);
    assert.throws(() => checkTestSelection(repository), expected);
    run(['add', '--', file]);
    assert.throws(() => checkTestSelection(repository), expected);
    run(['rm', '-q', '-f', '--', file]);
    assert.doesNotThrow(() => checkTestSelection(repository));
  };
  for (const body of ["it.skip('a', () => {});", "describe.only('a', () => {});", "test.todo('a');", "xit('a', () => {});", "xtest.each([1])('a', () => {});", "fdescribe('a', () => {});", "fit.each([1])('a', () => {});",
    "test.concurrent.skip('a', async () => {});", "it.skip.each([1])('a', () => {});", "(ok ? test : xtest)('a', () => {});", "it['skip']('a', () => {});", "const { skip } = test;",
    "test\n  .skip('a', () => {});", "test .only('a', () => {});", "test('a', { skip: true }, () => {});", "test('a', { todo: true }, () => {});", "test('a', { skip: 'flaky' }, () => {});", "test('a', { todo: 'later' }, () => {});", "test('a', { skip: process.env.CI }, () => {});", "test('a', t => { t.skip(); });", "jest.retryTimes(3);"]) {
    disable('apps/mobile/src/lib/probe.test.ts', body + '\n', /skipped, focused, todo or retried application test/);
  }
  disable('apps/admin/src/lib/probe.test.ts', "test.skip('a', () => {});\n", /skipped, focused, todo or retried application test/);
  disable('apps/mobile/src/testing/retry-setup.ts', 'export const setup = () => jest.retryTimes(2);\n', /retried application test setup/);
  disable('apps/admin/src/components/panel.test.tsx', "import { test } from 'node:test';\n", /admin test outside the executed src\/lib glob/);
  disable('apps/admin/src/lib/nested/probe.test.ts', "import { test } from 'node:test';\n", /admin test outside the executed src\/lib glob/);
  write('apps/mobile/src/lib/http.ts', 'export const retryTimes = 3;\n');
  assert.doesNotThrow(() => checkTestSelection(repository));
  write('apps/mobile/src/lib/probe.test.ts', "it('keeps a skipped label in a string', () => {});\n");
  assert.doesNotThrow(() => checkTestSelection(repository));
}));

test('every persistent test runner uses the integrity runner script in each Git state', () => selectionFixture(({ repository, write, run, scripts }) => {
  assert.doesNotThrow(() => checkTestSelection(repository));
  const runner = 'node scripts/run-tests.mjs ';
  for (const name of ['verify:foundation', 'verify:supabase', 'verify:negative', 'db:mcp:test']) {
    assert.ok(scripts[name].includes(runner), `${name} lacks the integrity runner`);
    for (const weaker of ['node --test ', 'node --test --test-reporter=./scripts/test-integrity-reporter.mjs ']) {
      const candidate = { ...scripts, [name]: scripts[name].replace(runner, weaker) };
      write('package.json', JSON.stringify({ scripts: candidate }) + '\n');
      assert.throws(() => checkTestSelection(repository), new RegExp(`working: test runner must execute node scripts/run-tests.mjs: ${name}`));
      run(['add', '--', 'package.json']);
      assert.throws(() => checkTestSelection(repository), new RegExp(`index: test runner must execute node scripts/run-tests.mjs: ${name}`));
      write('package.json', JSON.stringify({ scripts }) + '\n');
      run(['add', '--', 'package.json']);
      assert.doesNotThrow(() => checkTestSelection(repository));
    }
  }
  for (const [file, message] of [['run-tests', 'test runner script'], ['test-integrity-reporter', 'test integrity reporter']]) {
    const target = `scripts/${file}.mjs`;
    rmSync(path.join(repository, target));
    assert.throws(() => checkTestSelection(repository), new RegExp(`working: missing ${message}`));
    run(['rm', '--cached', '--quiet', '--', target]);
    assert.throws(() => checkTestSelection(repository), new RegExp(`(index|working): missing ${message}`));
    write(target, 'export default async function* () {}\n');
    run(['add', '--', target]);
    assert.doesNotThrow(() => checkTestSelection(repository));
  }
}));

test('the runner script used by every runner still fails a skipped test and passes an executed one', () => fixture(({ repository, write }) => {
  const runner = path.join(root, 'scripts/run-tests.mjs');
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:NODE_TEST_CONTEXT|NODE_OPTIONS|npm_config_node_options)$/i.test(name)));
  const execute = source => {
    write('probe.test.mjs', `import { test } from 'node:test';\n${source}`);
    return spawnSync(process.execPath, [runner, 'probe.test.mjs'], { cwd: repository, encoding: 'utf8', env }).status;
  };
  assert.equal(execute("test('runs', () => {});\n"), 0);
  assert.equal(execute("test('runs', () => {});\ntest.skip('disabled', () => {});\n"), 1);
  assert.equal(execute("import { describe, it } from 'node:test';\ntest('runs', () => {});\ndescribe.skip('disabled suite', () => { it('inner', () => {}); });\n"), 1);
}));

function productFixture(operation) {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-product-'));
  const output = path.join(directory, 'artifacts');
  mkdirSync(output);
  const scenario = { id: 'UI', required: true, actor: 'guest', surface: 'actual-web-preview-ui', environment: 'hosted-canary', prerequisites: ['doctor'], actions: ['open-app'], assertions: [{ id: 'visible', expected: true }], evidence: ['runner-action-trace', 'actual-assertions', 'screenshot', 'origin-observation'], forbidden_substitutions: ['api-only'] };
  const contract = { schema_version: 1, mission_id: 'fixture-product', scope: 'product-acceptance', required_environment: 'hosted-canary', independent_verification: 'required', cleanup_required: true, release_authorization: 'NOT_GRANTED', requirements: [{ id: 'fixture' }], scenarios: [scenario] };
  const approval = { schema_version: 1, mission_id: contract.mission_id, contract_sha256: digest(canonical(contract)), package_sha256: 'f'.repeat(64), source: 'Explicit isolated test authority' };
  const identity = { repository: 'manhtu0407/NestScout-Enterprise', repositoryId: 1432052547, head: 'a'.repeat(40), tree: 'b'.repeat(40), base: 'c'.repeat(40), dirty: false, diffDigest: digest('') };
  const runtime = { project: 'enrnsldktcgccgsqewqv', migrationsDigest: 'd'.repeat(64) };
  const manifest = { schema_version: 1, mission: contract.mission_id, contractDigest: digest(canonical(contract)), approvalSource: approval.source, run: '11111111-1111-4111-8111-111111111111', nonce: '22222222-2222-4222-8222-222222222222', attempt: 1, parent: null, mode: 'self', runner: { digest: digest(readFileSync(path.join(root, 'scripts/playwright-canary-smoke.mjs'))), reference: identity.head, session: 'fixture', context: 'fixture', sourceTrust: 'local-collector-shared-privileges' }, identity, runtime, doctor: { identity, runtime, origin: 'http://localhost:8097', backend: { revision: identity.head, target: 'hosted-canary', supabaseUrl: 'https://enrnsldktcgccgsqewqv.supabase.co' } }, started: new Date(Date.now() - 1000).toISOString(), ended: new Date().toISOString(), scenarios: [{ id: 'UI', state: 'OBSERVED', actor: 'guest', surface: scenario.surface, environment: scenario.environment, source: 'real-canary-browser', artifacts: [], reason: null }], artifacts: [], cleanup: { browser: 'CLOSED', preview: 'STOPPED_AND_PORT_RELEASED', syntheticAccounts: 'NONE_CREATED' } };
  const add = (file, type, bytes) => {
    writeFileSync(path.join(output, file), bytes);
    manifest.artifacts.push({ path: file, type, sha256: digest(bytes), size: bytes.length, redaction: 'allowlisted-no-credentials' });
    manifest.scenarios[0].artifacts.push(file);
  };
  manifest.cleanup.ownedRuns = [];
  manifest.cleanup.absenceProofs = [];
  manifest.cleanup.browserLifecycles = [{ id: manifest.nonce, scenario: 'UI', state: 'CLOSED' }];
  manifest.runner.node = process.version;
  manifest.runner.browsers = ['159.0.0.0'];
  add('screen.png', 'screenshot', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64'));
  for (const [type, data] of [['runner-action-trace', { events: [{ sequence: 0, action: 'open-app', at: manifest.started }] }], ['actual-assertions', { assertions: [{ id: 'visible', expected: true, actual: true }] }], ['origin-observation', { origins: ['http://localhost:8097'] }]]) {
    add(`${type}.json`, type, Buffer.from(JSON.stringify({ run: manifest.run, nonce: manifest.nonce, head: identity.head, scenario: 'UI', ...(type === 'actual-assertions' ? { actorProof: { role: 'guest', browserContext: manifest.nonce, subjectDigest: null, ownedRun: null } } : {}), ...data })));
  }
  let attempt = 0;
  const validate = (candidate = manifest, { resign = true } = {}) => {
    const registry = path.join(directory, `registry-${attempt++}`);
    mkdirSync(registry);
    registerCollection(registry, resign ? candidate : manifest);
    return validateProductEvidence({ contract, approval, manifest: candidate, directory: output, registry, identity, runtime, mode: 'self' });
  };
  try { operation({ directory, output, contract, approval, identity, runtime, manifest, validate, add }); }
  finally {
    assert.equal(path.dirname(realpathSync(directory)), realpathSync(tmpdir()));
    assert.ok(!lstatSync(directory).isSymbolicLink());
    rmSync(directory, { recursive: true });
  }
}

test('approved product contract rejects altered assertions, empty, duplicate and optional-only scenarios', () => productFixture(({ contract, approval, directory }) => {
  assert.doesNotThrow(() => validateContract(contract, approval));
  writeFileSync(path.join(directory, 'contract.json'), JSON.stringify(contract));
  writeFileSync(path.join(directory, 'approval.json'), JSON.stringify(approval));
  assert.throws(() => loadContract(path.join(directory, 'contract.json'), path.join(directory, 'approval.json')), /Unapproved contract authority/);
  const runtime = { project: 'enrnsldktcgccgsqewqv', origin: 'https://enrnsldktcgccgsqewqv.supabase.co', migrationsDigest: 'd'.repeat(64), migrations: 1, latest: '20261214090000', source: 'canary-read-only-migration-catalog', scope: 'Auth and existing account/role UI; no Kael or finance deployment parity claim' };
  const runtimeFile = path.join(directory, 'runtime.json');
  writeFileSync(runtimeFile, JSON.stringify(runtime));
  assert.deepEqual(readVerificationRuntime(runtimeFile), runtime);
  writeFileSync(runtimeFile, JSON.stringify({ ...runtime, unexpected: 'must-not-be-ingested' }));
  assert.throws(() => readVerificationRuntime(runtimeFile), /Invalid runtime fields/);
  writeFileSync(runtimeFile, JSON.stringify({ ...runtime, project: 'wrong-project' }));
  assert.throws(() => readVerificationRuntime(runtimeFile), /Invalid Canary runtime/);
  const mutation = change => {
    const altered = structuredClone(contract);
    change(altered);
    assert.throws(() => validateContract(altered, approval), /approval digest|authority/);
    const newApproval = { ...approval, contract_sha256: digest(canonical(altered)) };
    assert.throws(() => validateContract(altered, newApproval));
  };
  mutation(value => { value.scenarios = []; });
  mutation(value => { value.scenarios.push(value.scenarios[0]); });
  mutation(value => { value.scenarios[0].required = false; });
  mutation(value => { value.scenarios[0].assertions[0].expected = false; });
  mutation(value => { value.scenarios[0].state = 'NOT_APPLICABLE'; });
}));

test('actual validator accepts complete collector evidence but never a self-authored PASS', () => productFixture(({ manifest, output, validate }) => {
  assert.equal(validate().status, 'PASS');
  const authored = structuredClone(manifest);
  authored.scenarios[0].state = 'PASS';
  assert.throws(() => validate(authored), /Self-authored PASS/);
  const tampered = structuredClone(manifest);
  tampered.cleanup.browser = 'FAILED';
  assert.throws(() => validate(tampered, { resign: false }), /provenance|replay/);
  assert.equal(validate(tampered).status, 'FAIL');
  const originArtifact = manifest.artifacts.find(item => item.type === 'origin-observation');
  const originFile = path.join(output, originArtifact.path);
  const payload = JSON.parse(readFileSync(originFile));
  payload.origins.push('ws://localhost:8097');
  const saveOrigins = () => {
    const bytes = Buffer.from(JSON.stringify(payload));
    writeFileSync(originFile, bytes);
    originArtifact.sha256 = digest(bytes);
    originArtifact.size = bytes.length;
  };
  saveOrigins();
  assert.equal(validate().status, 'PASS');
  payload.origins.push('wss://unapproved.example.invalid');
  saveOrigins();
  assert.throws(() => validate(), /Wrong observed browser origins/);
}));

test('validator refuses missing UI, API substitution, mock sources and wrong actors at semantic boundary', () => productFixture(({ contract, approval, manifest, output, validate }) => {
  for (const patch of [{ actor: 'operator' }, { source: 'mock' }, { surface: 'api-only' }, { environment: 'local' }, { artifacts: ['screen.png'] }]) {
    const candidate = structuredClone(manifest);
    Object.assign(candidate.scenarios[0], patch);
    assert.throws(() => validate(candidate), /Wrong actor|mandatory UI/);
  }
  const missing = structuredClone(manifest);
  missing.scenarios = [];
  assert.equal(validate(missing).status, 'NOT_RUN');
  contract.scenarios[0].actor = 'customer';
  approval.contract_sha256 = digest(canonical(contract));
  manifest.contractDigest = approval.contract_sha256;
  manifest.scenarios[0].actor = 'customer';
  const ownedRun = '33333333-3333-4333-8333-333333333333';
  const subjectDigest = 'a'.repeat(64);
  manifest.cleanup.syntheticAccounts = 'REMOVED_AND_VERIFIED';
  manifest.cleanup.ownedRuns = [ownedRun];
  manifest.cleanup.absenceProofs = [{ run: ownedRun, alreadyAbsent: true, source: 'lifecycle-cleanup-readback', accounts: [{ role: 'customer', subjectDigest, present: false }] }];
  const artifact = manifest.artifacts.find(item => item.type === 'actual-assertions');
  const file = path.join(output, artifact.path);
  const payload = JSON.parse(readFileSync(file));
  payload.actorProof = { role: 'customer', browserContext: manifest.nonce, subjectDigest, ownedRun };
  const save = () => {
    const bytes = Buffer.from(JSON.stringify(payload));
    writeFileSync(file, bytes);
    artifact.sha256 = digest(bytes);
    artifact.size = bytes.length;
  };
  save();
  assert.equal(validate().status, 'PASS');
  payload.actorProof.subjectDigest = 'b'.repeat(64);
  save();
  assert.throws(() => validate(), /matching cleanup readback/);
  delete payload.actorProof;
  save();
  assert.throws(() => validate(), /actual actor proof/);
}));

test('validator rejects stale candidate, runtime, contract and replayed run nonce', () => productFixture(({ manifest, validate }) => {
  for (const mutate of [value => { value.identity.head = '0'.repeat(40); }, value => { value.runtime.migrationsDigest = '0'.repeat(64); }, value => { value.contractDigest = '0'.repeat(64); }]) {
    const stale = structuredClone(manifest);
    mutate(stale);
    assert.throws(() => validate(stale), /STALE/);
  }
  const replay = structuredClone(manifest);
  replay.run = '33333333-3333-4333-8333-333333333333';
  replay.nonce = '44444444-4444-4444-8444-444444444444';
  assert.throws(() => validate(replay), /Replayed artifact/);
}));

test('artifact gate rejects corruption, path escape, empty bytes and wrong file type', () => productFixture(({ manifest, output, validate }) => {
  assert.equal(inspectScreenshot(readFileSync(path.join(output, 'screen.png'))).width, 1);
  const forged = Buffer.alloc(80);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(forged);
  forged.write('IHDR', 12);
  forged.write('IEND', 72);
  assert.throws(() => inspectScreenshot(forged), /PNG/);
  const mutate = patch => {
    const candidate = structuredClone(manifest);
    Object.assign(candidate.artifacts[0], patch);
    assert.throws(() => validate(candidate));
  };
  mutate({ sha256: '0'.repeat(64) });
  mutate({ path: '../screen.png' });
  mutate({ size: 0 });
  mutate({ type: 'api-response' });
  assert.throws(() => safeEvidencePath(output, 'C:/outside.json'), /Unsafe/);
  assert.throws(() => safeEvidencePath(output, '/absolute.json'), /Unsafe/);
}));

test('all required non-PASS states and cleanup failures stay non-PASS with release permission separate', () => productFixture(({ manifest, validate }) => {
  assert.equal(aggregateVerification(['PASS', 'NOT_RUN', 'STALE', 'BLOCKED', 'FAIL']), 'FAIL');
  assert.throws(() => aggregateVerification([]), /empty/);
  for (const state of ['FAIL', 'BLOCKED', 'NOT_RUN', 'STALE']) {
    const candidate = structuredClone(manifest);
    candidate.scenarios[0].state = state;
    const result = validate(candidate);
    assert.equal(result.status, state);
    assert.equal(result.releaseAuthorization, 'NOT_GRANTED');
    const ownerException = { candidate: candidate.identity.head, permission: 'simulated-owner-exception', reason: 'fixture only' };
    assert.equal(ownerException.candidate, candidate.identity.head);
    assert.equal(validate(candidate).status, state);
  }
  const cleanup = structuredClone(manifest);
  cleanup.cleanup.syntheticAccounts = 'FAILED';
  assert.equal(validate(cleanup).status, 'FAIL');
}));

test('feature map resolves each domain and catches stale route references', () => {
  assert.equal(checkFeatureMap().domains.length, 8);
  const stale = JSON.parse(readFileSync(path.join(root, 'scripts/product-feature-map.json'), 'utf8'));
  const original = structuredClone(stale.features[0]);
  for (const route of ['/missing-governance-route', '/section?id=missing-governance-section', '/section?id=quotes', '/section', 'https://example.invalid/section?id=profile', '/section?id=profile&extra=1', '']) {
    stale.features[0].route = route;
    assert.throws(() => checkFeatureMap(stale), /Stale route/);
  }
  stale.features[0] = structuredClone(original);
  stale.features[0].route_token = 'nonexistent-route-marker';
  assert.throws(() => checkFeatureMap(stale), /Stale route/);
  stale.features[0] = original;
  stale.features[0].scenario_ids = ['M99'];
  assert.throws(() => checkFeatureMap(stale), /Unknown feature scenario/);
});

test('mission UI plans use unchanged local expectations and require collected operations and inspection', () => productFixture(({ directory, output, contract, approval, manifest, validate, add }) => {
  contract.schema_version = 2;
  contract.independent_verification = 'optional';
  const scenario = contract.scenarios[0];
  scenario.steps = [{ id: 'open-app', op: 'goto', path: '/' }, { id: 'click-account', op: 'click', target: { role: 'button', name: 'Account' } }, { id: 'visible', op: 'visible', target: { text: 'Guest' } }, { id: 'checkpoint', op: 'checkpoint' }];
  scenario.actions = ['open-app', 'click-account', 'checkpoint'];
  scenario.evidence.push('ui-inspection');
  Object.assign(approval, { schema_version: 2, required_scenario_ids: ['UI'], contract_sha256: digest(canonical(contract)) });
  manifest.schema_version = 2;
  manifest.contractDigest = approval.contract_sha256;
  const save = (type, data) => {
    const artifact = manifest.artifacts.find(item => item.type === type);
    const file = path.join(output, artifact.path);
    const payload = JSON.parse(readFileSync(file));
    Object.assign(payload, data);
    const bytes = Buffer.from(JSON.stringify(payload));
    writeFileSync(file, bytes); artifact.sha256 = digest(bytes); artifact.size = bytes.length;
  };
  const events = scenario.steps.filter(step => scenario.actions.includes(step.id)).map((step, sequence) => ({ sequence, action: step.id, step, at: manifest.started }));
  save('runner-action-trace', { events });
  add('inspection.json', 'ui-inspection', Buffer.from(JSON.stringify({ run: manifest.run, nonce: manifest.nonce, scenario: 'UI', head: manifest.identity.head, checkpoints: [{ id: 'checkpoint', viewport: { width: 1280, height: 720 }, accessibility: '- button Account', layout: { width: 1280, scrollWidth: 1280 }, screenshot: 'screen.png', source: 'actual-guarded-browser-dom' }] })));
  assert.equal(validate().status, 'PASS');
  writeFileSync(path.join(directory, 'contract.json'), JSON.stringify(contract));
  writeFileSync(path.join(directory, 'approval.json'), JSON.stringify(approval));
  assert.equal(loadContract(path.join(directory, 'contract.json'), path.join(directory, 'approval.json')).contractDigest, approval.contract_sha256);
  const altered = structuredClone(contract);
  altered.scenarios[0].assertions[0].expected = false;
  assert.throws(() => validateContract(altered, approval), /approval digest/);
  altered.scenarios[0].assertions[0].expected = true;
  altered.scenarios[0].steps[1].op = 'evaluate';
  assert.throws(() => validateContract(altered, { ...approval, contract_sha256: digest(canonical(altered)) }), /Unsupported UI operation/);
  assert.throws(() => validateContract(contract, { ...approval, required_scenario_ids: [] }), /Missing approved required/);
  const missing = events.map(event => ({ ...event })); delete missing[1].step;
  save('runner-action-trace', { events: missing });
  assert.throws(() => validate(), /Collected operations differ/);
  save('runner-action-trace', { events });
  save('ui-inspection', { checkpoints: [] });
  assert.throws(() => validate(), /Missing collected DOM/);
  save('ui-inspection', { checkpoints: [{ id: 'checkpoint', viewport: { width: 1280, height: 720 }, accessibility: '- button Account', layout: { width: 1280, scrollWidth: 1280 }, screenshot: 'screen.png', source: 'actual-guarded-browser-dom' }] });
  const untracked = structuredClone(manifest);
  delete untracked.cleanup.browserLifecycles;
  assert.throws(() => validate(untracked), /confirmed scenario browser lifecycle/);
  untracked.cleanup.browser = 'NONE_STARTED';
  untracked.cleanup.browserLifecycles = [];
  assert.throws(() => validate(untracked), /confirmed scenario browser lifecycle/);
  untracked.cleanup.browserLifecycles = [{ id: '77777777-7777-4777-8777-777777777777', scenario: 'UNRELATED', state: 'CLOSED' }];
  assert.throws(() => validate(untracked), /confirmed scenario browser lifecycle/);
  untracked.cleanup.browser = 'CLOSED';
  untracked.cleanup.browserLifecycles = [{ id: manifest.nonce, scenario: 'UI', state: 'FAILED' }];
  assert.throws(() => validate(untracked), /confirmed scenario browser lifecycle/);
  assert.equal(validate().status, 'PASS');
  const ownedRun = '33333333-3333-4333-8333-333333333333';
  const actorProof = { role: 'customer', browserContext: manifest.nonce, subjectDigest: 'a'.repeat(64), ownedRun };
  scenario.actor = 'customer';
  scenario.steps[2] = { id: 'visible', op: 'owned-session' };
  manifest.scenarios[0].actor = 'customer';
  manifest.cleanup.syntheticAccounts = 'REMOVED_AND_VERIFIED';
  manifest.cleanup.ownedRuns = [ownedRun];
  manifest.cleanup.absenceProofs = [{ run: ownedRun, alreadyAbsent: true, source: 'lifecycle-cleanup-readback', accounts: [{ role: 'customer', subjectDigest: actorProof.subjectDigest, present: false }] }];
  approval.contract_sha256 = digest(canonical(contract));
  manifest.contractDigest = approval.contract_sha256;
  save('actual-assertions', { actorProof });
  assert.throws(() => validate(), /Missing current owned-session/);
  const current = { assertion: 'visible', source: 'current-browser-storage-canary-user-and-session', startedAt: manifest.started, verifiedAt: manifest.ended, sessionDigest: 'b'.repeat(64), actorProof };
  save('actual-assertions', { sessionChecks: [current] });
  assert.equal(validate().status, 'PASS');
  save('actual-assertions', { sessionChecks: [{ ...current, source: 'initial-password-response' }] });
  assert.throws(() => validate(), /Missing current owned-session/);
  save('actual-assertions', { sessionChecks: [{ ...current, startedAt: new Date(Date.parse(manifest.started) - 1).toISOString() }] });
  assert.throws(() => validate(), /Missing current owned-session/);
  save('actual-assertions', { sessionChecks: [current, current] });
  assert.throws(() => validate(), /Missing current owned-session/);
}));

test('bounded network exports retain authentication and protected request counts after metadata saturation', () => {
  const traffic = verificationNetwork();
  const record = path => traffic.record({ url: () => `https://enrnsldktcgccgsqewqv.supabase.co${path}`, method: () => 'POST' });
  for (let index = 0; index < 301; index += 1) record('/rest/v1/profiles');
  assert.equal(traffic.metadata.length, 300);
  assert.equal(traffic.auth(), 0);
  assert.equal(traffic.protectedRpc(), 0);
  record('/auth/v1/token?grant_type=password');
  record('/rest/v1/rpc/operator_escalation_queue');
  assert.equal(traffic.metadata.length, 300);
  assert.equal(traffic.auth(), 1);
  assert.equal(traffic.protectedRpc(), 1);
});

test('a secret split across output chunks is redacted before it reaches any sink, including on a long line without a newline', () => {
  const key = ['sb', 'secret', 'abcdefghijklmnopqrstuvwx'].join('_');
  let seen = '';
  const redactor = createStreamRedactor(text => { seen += text; });
  const text = `start\ntoken=${key} tail\n${'y'.repeat(1500)} ${key}`;
  for (let index = 0; index < text.length; index += 3) redactor.push(text.slice(index, index + 3));
  redactor.end();
  assert.ok(!seen.includes('abcdefgh'));
  assert.ok(seen.includes('[REDACTED]') && seen.startsWith('start\n'));
});

test('a suite whose dependency did not pass is never probed, and its record says so', async () => {
  const probed = [];
  const failing = { id: 'first', command: 'node -e "process.exit(1)"', requires: [], tier: 'critical' };
  const dependent = { id: 'second', command: 'node -e "0"', requires: ['spy'], dependsOn: ['first'], tier: 'critical' };
  const records = await executeSuites([failing, dependent], { probes: { spy: () => { probed.push('spy'); return { state: 'available', detail: 'ok' }; } } });
  assert.deepEqual(probed, []);
  const second = records.find(record => record.id === 'second');
  assert.equal(second.status, 'NOT_RUN');
  assert.match(second.requires[0].detail, /not probed/);
});

test('every interrupt signal cancels the active commands and a second interrupt ends the parent', () => {
  const handlers = new Map();
  const exits = [];
  let cancelled = 0;
  const state = { requested: false };
  installInterruptHandlers({ on: (signal, handler) => handlers.set(signal, handler), exit: code => exits.push(code) }, () => { cancelled += 1; }, state);
  assert.equal(state.requested, false);
  assert.deepEqual([...handlers.keys()].sort(), ['SIGHUP', 'SIGINT', 'SIGTERM']);
  handlers.get('SIGTERM')();
  assert.equal(cancelled, 1);
  assert.equal(state.requested, true);
  assert.deepEqual(exits, []);
  handlers.get('SIGINT')();
  assert.equal(cancelled, 2);
  assert.deepEqual(exits, [130]);
});

test('cancelling a running suite terminates its whole process tree and records NOT_RUN', async () => {
  const marker = path.join(mkdtempSync(path.join(tmpdir(), 'nestscout-tree-')), 'alive.txt');
  const grandchild = `setInterval(() => require('node:fs').writeFileSync(${JSON.stringify(marker)}, String(Date.now())), 50)`;
  const parent = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'ignore' }); setInterval(() => {}, 1000)`;
  const script = path.join(path.dirname(marker), 'tree.cjs');
  writeFileSync(script, parent);
  const running = executeSuites([syntheticSuite('tree', `node "${script}"`)], { probes: {}, timeoutMs: 60000 });
  for (let attempt = 0; attempt < 100 && !existsSync(marker); attempt++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(existsSync(marker), 'the grandchild was running');
  cancelActiveCommands();
  const [record] = await running;
  assert.equal(record.status, 'NOT_RUN');
  const stamp = readFileSync(marker, 'utf8');
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(readFileSync(marker, 'utf8'), stamp, 'the grandchild stopped writing after cancellation');
  rmSync(path.dirname(marker), { recursive: true, force: true });
});

test('a secret split anywhere across chunks never reaches a sink, even on a long line without a newline or a multibyte split', () => {
  const key = ['sb', 'secret', 'abcdefghijklmnopqrstuvwx'].join('_');
  for (const filler of [0, 1, 900, 1030, 1500, 4000, 16000, 16384, 17000, 40000]) {
    for (const size of [1, 7, 50, 700, 5000]) {
      let seen = '';
      const redactor = createStreamRedactor(text => { seen += text; });
      const text = `${'x'.repeat(filler)} ${key}`;
      for (let index = 0; index < text.length; index += size) redactor.push(text.slice(index, index + size));
      redactor.end();
      assert.ok(!seen.includes('abcdefgh'), `filler ${filler} chunk ${size}`);
    }
  }
  let multibyte = '';
  const decoded = createStreamRedactor(text => { multibyte += text; });
  const bytes = Buffer.from('chữ Việt ✓\n', 'utf8');
  for (const byte of bytes) decoded.push(Buffer.from([byte]));
  decoded.end();
  assert.equal(multibyte, 'chữ Việt ✓\n');
  let keyed = '';
  const split = createStreamRedactor(text => { keyed += text; });
  split.push('password=\n');
  split.push('hunter2hunter2\n');
  split.end();
  assert.ok(!keyed.includes('hunter2'));
});

test('an interrupt received before the suites start still cancels them without probing', async () => {
  const probed = [];
  interruptState.requested = true;
  try {
    const records = await executeSuites([syntheticSuite('late', 'node -e "0"', { requires: ['spy'] })], { probes: { spy: () => { probed.push('spy'); return { state: 'available', detail: 'ok' }; } } });
    assert.equal(records[0].status, 'NOT_RUN');
    assert.deepEqual(probed, []);
  } finally { interruptState.requested = false; }
});

const sortedForTest = value => (Array.isArray(value) ? value.map(sortedForTest) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sortedForTest(value[key])])) : value);
const canonicalForTest = value => JSON.stringify(sortedForTest(value));
const signForTest = (body, key) => ({ algorithm: 'ed25519', value: sign(null, Buffer.from(canonicalForTest(body)), key).toString('base64') });
const defaultCandidate = { commit_sha: 'a'.repeat(40), diff_sha256: 'b'.repeat(64) };
const candidateForTest = defaultCandidate;
const sha256Of = buffer => createHash('sha256').update(buffer).digest('hex');
const laneArtifacts = {
  'native-ios-acceptance': ['build.log', 'test-results.json', 'runtime.json'],
  'product-acceptance': ['journeys.json', 'assertions.json', 'screenshot-home.png'],
  'kael-live-provider': ['evaluation-result.json', 'corpus.json', 'outputs.json'],
};
const laneEnvironment = { 'native-ios-acceptance': 'native-ios', 'product-acceptance': 'hosted-canary', 'kael-live-provider': 'live-provider' };
const laneCommand = { 'native-ios-acceptance': 'node scripts/check-test-selection.mjs --native-acceptance', 'product-acceptance': 'npm run verify:product', 'kael-live-provider': 'node scripts/kael-live-evaluation.mjs --execute' };

function evidenceWorld(suiteId = 'native-ios-acceptance', change = {}) {
  const candidateForTest = change.candidate ?? defaultCandidate;
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-external-'));
  const evidenceKey = generateKeyPairSync('ed25519');
  const approvalKey = generateKeyPairSync('ed25519');
  const now = Date.now();
  const window = { not_before: new Date(now - 86_400_000).toISOString(), not_after: new Date(now + 86_400_000).toISOString(), revoked_at: null };
  const pem = key => key.publicKey.export({ type: 'spki', format: 'pem' });
  const issuers = [
    { id: 'qa-runner', key_id: 'runner-1', public_key_pem: pem(evidenceKey), suites: [suiteId], environments: [laneEnvironment[suiteId]], roles: ['evidence'], approvers: [], ...window, ...(change.runner ?? {}) },
    { id: 'founder-issuer', key_id: 'approver-1', public_key_pem: pem(approvalKey), suites: [suiteId], environments: [laneEnvironment[suiteId]], roles: ['approval'], approvers: ['founder'], ...window, ...(change.approver ?? {}) },
  ];
  const anchorsFile = path.join(directory, 'anchors.json');
  writeFileSync(anchorsFile, JSON.stringify({ schema_version: 2, issuers }));
  const packageDirectory = path.join(directory, 'package');
  mkdirSync(packageDirectory);
  const artifacts = (change.artifacts ?? laneArtifacts[suiteId]).map(name => {
    const buffer = Buffer.from(`artifact ${name}\n`);
    writeFileSync(path.join(packageDirectory, name), buffer);
    return { name, sha256: sha256Of(buffer), bytes: buffer.length };
  });
  const product = suiteId === 'product-acceptance';
  const contractSha = 'c'.repeat(64);
  let approvalFile;
  let approval = null;
  if (product) {
    const body = { schema_version: 2, kind: 'nqh-approval', approval_id: randomUUID(), issuer: { id: 'founder-issuer', key_id: 'approver-1' }, approver: 'founder', status: 'APPROVED', contract: { sha256: contractSha, version: '1' }, journeys: ['sign-in', 'booking'], subject: { suite_id: suiteId, environment: 'hosted-canary', ...candidateForTest }, scope: 'canary-acceptance', issued_at: new Date(now - 3_600_000).toISOString(), expires_at: new Date(now + 3_600_000).toISOString(), ...(change.approval ?? {}) };
    const document = { ...body, signature: signForTest(body, change.approvalKey ?? approvalKey.privateKey) };
    approvalFile = path.join(directory, 'approval.json');
    const text = JSON.stringify(document);
    writeFileSync(approvalFile, text);
    approval = { approval_id: body.approval_id, approval_sha256: sha256Of(Buffer.from(text)) };
  }
  const started = new Date(now - 120_000).toISOString();
  const body = {
    schema_version: 2, kind: 'nqh-external-evidence', evidence_id: randomUUID(), issuer: { id: 'qa-runner', key_id: 'runner-1' },
    subject: { suite_id: suiteId, environment: laneEnvironment[suiteId], ...candidateForTest },
    execution: { started_at: started, completed_at: new Date(now - 60_000).toISOString(), command: laneCommand[suiteId], exit_status: 0, runtime: { tool: 'fixture', version: '1' } },
    result: 'PASS', approval,
    details: suiteId === 'kael-live-provider' ? { corpus_sha256: 'd'.repeat(64), scenarios_total: 10, scenarios_passed: 10, spend_usd_cents: 40 } : product ? { contract_sha256: contractSha, contract_version: '1', journeys: [{ id: 'sign-in', result: 'PASS' }, { id: 'booking', result: 'PASS' }] } : { device: { kind: 'simulator', name: 'iPhone 16', os: 'iOS 18.2' } },
    artifacts, ...(change.body ?? {}),
  };
  const evidenceFile = path.join(packageDirectory, 'evidence.json');
  writeFileSync(evidenceFile, JSON.stringify({ ...body, signature: signForTest(body, change.evidenceKey ?? evidenceKey.privateKey) }));
  const options = { suiteId, environment: laneEnvironment[suiteId], candidate: candidateForTest, anchorsFile, lane: { 'native-ios-acceptance': { approval: false, details: 'native', artifacts: laneArtifacts['native-ios-acceptance'], screenshots: false }, 'product-acceptance': { approval: true, approvalScope: 'canary-acceptance', details: 'product', artifacts: ['journeys.json', 'assertions.json'], screenshots: true }, 'kael-live-provider': { approval: false, details: 'kael', acceptedCommands: ['node scripts/kael-live-evaluation.mjs --execute'], artifacts: laneArtifacts['kael-live-provider'], screenshots: false, spend: true } }[suiteId], approvalFile, registryCommand: suiteId === 'kael-live-provider' || suiteId === 'native-ios-acceptance' ? null : laneCommand[suiteId], spendLimitCents: 100 };
  return { directory, evidenceFile, anchorsFile, approvalFile, options, packageDirectory, issuers, evidenceKey, approvalKey, clean: () => rmSync(directory, { recursive: true, force: true }) };
}

function rewriteJson(file, change) {
  const value = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify(change(value) ?? value));
}

test('signed native and product evidence verifies only against an explicit trust anchor and binds every claim it makes', () => {
  for (const suiteId of ['native-ios-acceptance', 'product-acceptance']) {
    const world = evidenceWorld(suiteId);
    try {
      const verified = verifyExternalEvidence(world.evidenceFile, world.options);
      assert.deepEqual(verified.problems, [], suiteId);
      assert.equal(verified.ok, true);
      assert.equal(verified.package.issuer.id, 'qa-runner');
      assert.match(verified.fingerprint, /^[0-9a-f]{64}$/);
      assert.equal(verified.files.length, laneArtifacts[suiteId].length);
    } finally { world.clean(); }
  }
});

test('external evidence is rejected for every tamper, trust, binding, freshness and artifact defect', () => {
  const run = (suiteId, change, edit, expected) => {
    const world = evidenceWorld(suiteId, change);
    try {
      if (edit) edit(world);
      const result = verifyExternalEvidence(world.evidenceFile, { ...world.options, ...(change?.options ?? {}) });
      assert.equal(result.ok, false, expected);
      assert.match(result.problems.join('; '), expected);
    } finally { world.clean(); }
  };
  const native = 'native-ios-acceptance';
  const product = 'product-acceptance';
  run(native, {}, world => rewriteJson(world.evidenceFile, value => ({ ...value, result: 'FAIL', execution: { ...value.execution, exit_status: 1 } })), /signature does not verify/);
  run(native, {}, world => rewriteJson(world.evidenceFile, value => ({ ...value, signature: { ...value.signature, value: Buffer.alloc(64, 1).toString('base64') } })), /signature does not verify/);
  run(native, { evidenceKey: generateKeyPairSync('ed25519').privateKey }, null, /signature does not verify/);
  run(native, {}, world => writeFileSync(path.join(world.packageDirectory, 'build.log'), 'modified'), /build.log does not match its recorded hash/);
  run(native, {}, world => rmSync(path.join(world.packageDirectory, 'runtime.json')), /artifact runtime.json is missing/);
  run(native, { artifacts: ['build.log'] }, null, /required artifact test-results.json is missing/);
  run(native, { artifacts: [] }, null, /required artifact build.log is missing/);
  run(native, { runner: { not_after: new Date(Date.now() - 600_000).toISOString() } }, null, /outside its validity window/);
  run(native, { runner: { revoked_at: new Date(Date.now() - 1000).toISOString() } }, null, /revoked/);
  run(native, { runner: { suites: ['product-acceptance'] } }, null, /not authorized for this suite and environment/);
  run(native, { runner: { environments: ['hosted-canary'] } }, null, /not authorized for this suite and environment/);
  run(native, { runner: { roles: ['approval'] } }, null, /not authorized for the evidence role/);
  run(native, { runner: { id: 'someone-else' } }, null, /not a trust anchor/);
  run(native, { options: { candidate: { ...candidateForTest, commit_sha: 'd'.repeat(40) } } }, null, /different candidate commit or diff/);
  run(native, { options: { candidate: { ...candidateForTest, diff_sha256: 'e'.repeat(64) } } }, null, /different candidate commit or diff/);
  run(native, { options: { environment: 'hosted-canary' } }, null, /different environment/);
  run(native, { options: { suiteId: 'product-acceptance' } }, null, /different suite/);
  const wide = { not_before: new Date(Date.now() - 30 * 86_400_000).toISOString(), not_after: new Date(Date.now() + 30 * 86_400_000).toISOString() };
  run(native, { runner: wide, options: { now: Date.now() + 8 * 86_400_000 } }, null, /evidence is stale/);
  run(native, { runner: wide, options: { now: Date.now() - 2 * 86_400_000 } }, null, /evidence completes in the future/);
  run(product, { options: { registryCommand: 'npm run other' } }, null, /not the registry command/);
  run(native, { options: { anchorsFile: path.join(tmpdir(), 'nestscout-missing-anchors.json') } }, null, /trust anchor file does not exist/);
  run(native, {}, world => writeFileSync(world.anchorsFile, JSON.stringify({ schema_version: 2, issuers: [] })), /not a trust anchor/);
  run(native, {}, world => rewriteJson(world.evidenceFile, value => ({ ...value, extra: 1 })), /exactly the required fields/);
  run(native, { body: { artifacts: [{ name: '..', sha256: 'a'.repeat(64), bytes: 1 }] } }, null, /artifact list is invalid/);
  run(native, { body: { details: { device: { kind: 'simulator', name: '', os: 'iOS' } } } }, null, /device or simulator|identify the simulator/);
  run(product, {}, world => rmSync(path.join(world.packageDirectory, 'screenshot-home.png')), /artifact screenshot-home.png is missing/);
  run(product, { artifacts: ['journeys.json', 'assertions.json'] }, null, /screenshot/);
  run(product, { approval: { status: 'REVOKED' } }, null, /approval status is not APPROVED/);
  run(product, { approvalKey: generateKeyPairSync('ed25519').privateKey }, null, /approval signature does not verify/);
  run(product, { approver: { approvers: ['someone'] } }, null, /approver is not authorized/);
  run(product, { approval: { expires_at: new Date(Date.now() - 300_000).toISOString() } }, null, /approval is outside its validity window/);
  run(product, { approval: { subject: { suite_id: 'product-acceptance', environment: 'hosted-canary', commit_sha: 'f'.repeat(40), diff_sha256: 'b'.repeat(64) } } }, null, /approval is bound to a different candidate/);
  run(product, { approval: { journeys: ['sign-in', 'booking', 'refund'] } }, null, /required journeys are missing or not passing: refund/);
  run(product, { approval: { contract: { sha256: 'd'.repeat(64), version: '1' } } }, null, /different contract than the approval names/);
  run(product, {}, world => writeFileSync(world.approvalFile, readFileSync(world.approvalFile, 'utf8').replace('canary-acceptance', 'canary-acceptancx')), /approval signature does not verify/);
  run(product, {}, world => { world.options.approvalFile = undefined; }, /approval file must be an absolute path/);
});

test('an own embedded key or a symlinked or in-checkout file never becomes trust', () => {
  const world = evidenceWorld();
  try {
    const inside = path.join(root, '.cache', `nestscout-evidence-${randomUUID()}.json`);
    mkdirSync(path.dirname(inside), { recursive: true });
    writeFileSync(inside, readFileSync(world.evidenceFile));
    try {
      assert.match(verifyExternalEvidence(inside, world.options).problems.join(';'), /inside the checkout/);
    } finally { rmSync(inside, { force: true }); }
    const link = path.join(world.directory, 'linked.json');
    try { symlinkSync(world.evidenceFile, link); } catch { return; }
    assert.match(verifyExternalEvidence(link, world.options).problems.join(';'), /symbolic links are refused/);
    assert.match(verifyExternalEvidence('relative.json', world.options).problems.join(';'), /absolute path/);
  } finally { world.clean(); }
});

test('the single safe read path returns the exact bytes of a regular file and refuses directories, oversized files and links', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-stable-read-'));
  try {
    const file = path.join(directory, 'evidence.json');
    writeFileSync(file, '{"exact":"bytes"}');
    assert.equal(readStableFile(file, 100).buffer.toString('utf8'), '{"exact":"bytes"}');
    assert.match(readStableFile(file, 5).defect, /larger than 5 bytes/);
    assert.match(readStableFile(directory, 100).defect, /not a regular file/);
    assert.match(readStableFile(path.join(directory, 'missing.json'), 100).defect, /could not be read/);
    const link = path.join(directory, 'linked.json');
    try { symlinkSync(file, link); } catch { return; }
    assert.match(readStableFile(link, 100).defect, /symbolic links are refused/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

const macosUnavailable = { ...availableProbes, 'macos-xcode': () => ({ state: 'unavailable', detail: 'no macOS host', remedy: 'use a macOS host' }) };

async function ingestionScenario(operation) {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const plan = withCommands(impactedVerification([], presentFile, { mode: 'full' }), pass);
    const first = await runQuality(plan, { repository, base, probes: macosUnavailable, env: {} });
    const candidate = { commit_sha: first.provenance.commit_sha, diff_sha256: first.provenance.diff_sha256 };
    const kept = mkdtempSync(path.join(tmpdir(), 'nestscout-kept-'));
    const world = evidenceWorld('native-ios-acceptance', { candidate });
    try {
      const env = { NESTSCOUT_EVIDENCE_NATIVE: world.evidenceFile, NESTSCOUT_TRUST_ANCHORS: world.anchorsFile };
      const run = async (extraEnv = {}, evidenceDir = kept) => await runQuality(plan, { repository, base, probes: macosUnavailable, env: { ...env, ...extraEnv }, evidenceDir });
      await operation({ world, run, kept, repository, plan, candidate });
    } finally { world.clean(); rmSync(kept, { recursive: true, force: true }); }
  });
}

test('an ingested native package is preserved, reported identically by all views, and verifies offline after the original directory is deleted', async () => {
  await ingestionScenario(async ({ world, run, kept, repository }) => {
    const result = await run();
    const record = result.suites.find(suite => suite.id === 'native-ios-acceptance');
    assert.equal(record.status, 'PASS');
    assert.equal(result.verdict, 'PASS');
    assert.deepEqual(validateQualityResult(result), []);
    assert.equal(result.external_evidence.length, 1);
    const entry = result.external_evidence[0];
    assert.equal(entry.package_file, 'external/native-ios-acceptance/evidence.json');
    assert.deepEqual(entry.artifacts.map(item => item.name).sort(), ['build.log', 'runtime.json', 'test-results.json']);
    const resultFile = path.join(kept, 'result.json');
    writeFileSync(resultFile, JSON.stringify(result));
    assert.deepEqual(verifyEvidencePackage(resultFile, kept, world.anchorsFile, repository), []);
    rmSync(world.packageDirectory, { recursive: true, force: true });
    assert.deepEqual(verifyEvidencePackage(resultFile, kept, world.anchorsFile, repository), [], 'the original execution directory is no longer needed');
    const founder = renderQualityView(result, 'founder');
    const evidence = renderQualityView(result, 'evidence');
    assert.match(founder, /Verdict: PASS/);
    assert.match(founder, /Evidence authenticity: 1 external package\(s\) recorded for native-ios-acceptance; 1 preserved; recorded, not authenticated by this view/);
    assert.ok(evidence.includes(entry.anchor_fingerprint) && evidence.includes(entry.package_sha256));
    assert.match(renderQualityView(result, 'engineering'), /External evidence: 1 external package/);
    assert.ok(!JSON.stringify(result).includes(path.basename(world.directory)), 'no original directory path is recorded');
  });
});

test('offline verification rejects every modification of the preserved evidence, result, anchor and trust configuration', async () => {
  await ingestionScenario(async ({ world, run, kept, repository }) => {
    const result = await run();
    const resultFile = path.join(kept, 'result.json');
    writeFileSync(resultFile, JSON.stringify(result));
    const externalDirectory = path.join(kept, result.execution_id, 'external', 'native-ios-acceptance');
    const check = (expected, anchors = world.anchorsFile, file = resultFile) => assert.match(verifyEvidencePackage(file, kept, anchors, repository).join('; '), expected);
    const guarded = (file, change, expected, anchors) => {
      const original = readFileSync(file);
      try { change(file); check(expected, anchors); } finally { writeFileSync(file, original); }
    };
    assert.deepEqual(verifyEvidencePackage(resultFile, kept, world.anchorsFile, repository), []);
    guarded(path.join(externalDirectory, 'evidence.json'), file => rewriteJson(file, value => ({ ...value, execution: { ...value.execution, runtime: { tool: 'fixture', version: '2' } } })), /signature does not verify/);
    guarded(path.join(externalDirectory, 'evidence.json'), file => rewriteJson(file, value => ({ ...value, signature: { ...value.signature, value: Buffer.alloc(64, 7).toString('base64') } })), /signature does not verify/);
    guarded(path.join(externalDirectory, 'build.log'), file => writeFileSync(file, 'modified'), /does not match its recorded hash/);
    const missing = readFileSync(path.join(externalDirectory, 'runtime.json'));
    rmSync(path.join(externalDirectory, 'runtime.json'));
    check(/artifact runtime.json is missing/);
    writeFileSync(path.join(externalDirectory, 'runtime.json'), missing);
    guarded(resultFile, file => rewriteJson(file, value => ({ ...value, verdict: 'FAIL' })), /result integrity digest does not match the content/);
    guarded(path.join(kept, result.execution_id, 'suites', 'native-ios-acceptance.json'), file => rewriteJson(file, value => ({ ...value, reason: 'edited' })), /native-ios-acceptance evidence digest does not match its file/);
    const anchors = JSON.parse(readFileSync(world.anchorsFile, 'utf8'));
    const withRunner = change => path => writeFileSync(path, JSON.stringify({ ...anchors, issuers: anchors.issuers.map(item => (item.id === 'qa-runner' ? { ...item, ...change } : item)) }));
    const variants = [
      [{ revoked_at: new Date(Date.now() - 3_600_000).toISOString() }, /revoked/],
      [{ not_after: new Date(Date.now() - 3_600_000).toISOString() }, /outside its validity window/],
      [{ suites: ['product-acceptance'] }, /not authorized for this suite and environment/],
      [{ environments: ['hosted-canary'] }, /not authorized for this suite and environment/],
      [{ public_key_pem: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }) }, /signature does not verify/],
    ];
    for (const [change, expected] of variants) {
      const alternate = path.join(world.directory, `anchors-${randomUUID()}.json`);
      withRunner(change)(alternate);
      check(expected, alternate);
    }
    check(/trust anchor file does not exist/, path.join(world.directory, 'absent.json'));
    const emptyAnchors = path.join(world.directory, 'empty-anchors.json');
    writeFileSync(emptyAnchors, JSON.stringify({ schema_version: 2, issuers: [] }));
    check(/not a trust anchor/, emptyAnchors);
    const wrongFingerprint = path.join(world.directory, 'rotated.json');
    const rotated = generateKeyPairSync('ed25519');
    writeFileSync(wrongFingerprint, JSON.stringify({ ...anchors, issuers: anchors.issuers.map(item => (item.id === 'qa-runner' ? { ...item, key_id: 'runner-2', public_key_pem: rotated.publicKey.export({ type: 'spki', format: 'pem' }) } : item)) }));
    check(/not a trust anchor/, wrongFingerprint);
    rmSync(path.join(externalDirectory, 'evidence.json'));
    check(/evidence package does not exist/);
  });
});

test('a stale approval ledger entry refuses a second evidence package that reuses the same approval', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const plan = withCommands(impactedVerification([], presentFile, { mode: 'full' }), pass);
    const first = await runQuality(plan, { repository, base, probes: macosUnavailable, env: {} });
    const candidate = { commit_sha: first.provenance.commit_sha, diff_sha256: first.provenance.diff_sha256 };
    const world = evidenceWorld('product-acceptance', { candidate });
    const ledger = path.join(world.directory, 'ledger');
    try {
      const env = { NESTSCOUT_EVIDENCE_PRODUCT: world.evidenceFile, NESTSCOUT_TRUST_ANCHORS: world.anchorsFile, NESTSCOUT_PRODUCT_APPROVAL: world.approvalFile, NESTSCOUT_APPROVAL_LEDGER: ledger };
      const accepted = await runQuality(plan, { repository, base, probes: macosUnavailable, env });
      const product = accepted.suites.find(suite => suite.id === 'product-acceptance');
      assert.equal(product.status, 'PASS');
      assert.equal(accepted.external_evidence[0].approval.approval_id.length, 36);
      const again = await runQuality(plan, { repository, base, probes: macosUnavailable, env });
      assert.equal(again.suites.find(suite => suite.id === 'product-acceptance').status, 'PASS', 'the same evidence is idempotent');
      const body = JSON.parse(readFileSync(world.evidenceFile, 'utf8'));
      delete body.signature;
      body.evidence_id = randomUUID();
      const second = path.join(world.packageDirectory, 'evidence-second.json');
      const withSignature = { ...body, signature: signForTest(body, world.evidenceKey.privateKey) };
      writeFileSync(second, JSON.stringify(withSignature));
      const reused = await runQuality(plan, { repository, base, probes: macosUnavailable, env: { ...env, NESTSCOUT_EVIDENCE_PRODUCT: second } });
      const record = reused.suites.find(suite => suite.id === 'product-acceptance');
      assert.equal(record.status, 'FAIL');
      assert.match(record.reason, /approval was already used by evidence/);
      assert.equal(reused.verdict, 'FAIL');
      const missingApproval = await runQuality(plan, { repository, base, probes: macosUnavailable, env: { ...env, NESTSCOUT_PRODUCT_APPROVAL: undefined } });
      assert.match(missingApproval.suites.find(suite => suite.id === 'product-acceptance').reason, /approval file must be an absolute path/);
    } finally { world.clean(); }
  });
});

test('the native acceptance adapter blocks on an unsupported host, fails on a failing step, and passes only after every supported step ran', () => {
  const calls = [];
  const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
  const devices = JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-18-2': [{ name: 'iPhone 16' }] } });
  const fake = overrides => (command, args) => {
    calls.push(`${command} ${args.join(' ')}`);
    const key = `${command} ${args[0]}`;
    if (overrides[key]) return overrides[key];
    if (command === 'xcodebuild') return ok('Xcode 16.2\nBuild version 16C5032a');
    if (command === 'xcrun') return ok(devices);
    return ok();
  };
  const withOutput = { makeOutput: () => 'unused', hasOutput: () => true };
  const windows = runNativeAcceptance({ platform: 'win32', run: fake({}) });
  assert.deepEqual([windows.status, windows.exit, calls.length], ['BLOCKED', 3, 0], 'no command may run on an unsupported host');
  assert.match(windows.reason, /requires a macOS host/);
  assert.equal(runNativeAcceptance({ platform: 'darwin', run: fake({ 'xcodebuild -version': { status: 1, stdout: '', stderr: '' } }), ...withOutput }).status, 'BLOCKED');
  assert.equal(runNativeAcceptance({ platform: 'darwin', run: fake({ 'xcrun simctl': ok(JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-18-2': [] } })) }), ...withOutput }).status, 'BLOCKED');
  assert.equal(runNativeAcceptance({ platform: 'darwin', run: fake({ 'xcrun simctl': ok('not json') }), ...withOutput }).status, 'BLOCKED');
  const preflight = runNativeAcceptance({ platform: 'darwin', run: fake({ 'npm run': { status: 1, stdout: '', stderr: 'FAIL: profile' } }), ...withOutput });
  assert.deepEqual([preflight.status, preflight.exit], ['FAIL', 1]);
  const bundle = runNativeAcceptance({ platform: 'darwin', run: fake({ 'npm exec': { status: 2, stdout: '', stderr: 'bundle error' } }), ...withOutput });
  assert.deepEqual([bundle.status, bundle.exit], ['FAIL', 1]);
  const threeFromStep = runNativeAcceptance({ platform: 'darwin', run: fake({ 'npm run': { status: 3, stdout: '', stderr: 'step exited with 3' } }), ...withOutput });
  assert.deepEqual([threeFromStep.status, threeFromStep.exit], ['FAIL', 1], 'a failing step that happens to exit 3 stays a failure, never a block');
  assert.equal(runNativeAcceptance({ platform: 'darwin', run: fake({}), makeOutput: () => 'unused', hasOutput: () => false }).status, 'FAIL', 'an export that produced nothing is not a pass');
  const passed = runNativeAcceptance({ platform: 'darwin', run: fake({}), ...withOutput });
  assert.equal(passed.status, 'SMOKE', 'a local run proves build prerequisites only and is never acceptance');
  assert.equal(passed.exit, 4);
  assert.equal(passed.device.kind, 'simulator');
  assert.deepEqual(passed.steps.map(step => step.name), ['xcodebuild -version', 'simulator discovery', 'native:preflight', 'expo export ios']);
});

test('live-provider evidence needs an authorized spend limit, and the paid lane is never selected without the explicit option', () => {
  const world = evidenceWorld('kael-live-provider');
  try {
    assert.deepEqual(verifyExternalEvidence(world.evidenceFile, world.options).problems, []);
    assert.match(verifyExternalEvidence(world.evidenceFile, { ...world.options, spendLimitCents: 39 }).problems.join(';'), /recorded spend exceeds the authorized limit/);
    assert.match(verifyExternalEvidence(world.evidenceFile, { ...world.options, spendLimitCents: undefined }).problems.join(';'), /no authorization was supplied/);
    rewriteJson(world.evidenceFile, value => ({ ...value, details: { ...value.details, scenarios_passed: 11 } }));
    assert.match(verifyExternalEvidence(world.evidenceFile, world.options).problems.join(';'), /signature does not verify/);
  } finally { world.clean(); }
  for (const mode of ['targeted', 'extended', 'full']) {
    const plan = impactedVerification([sourceFile], presentFile, { mode });
    assert.ok(!plan.suites.some(suite => suite.id === 'kael-live-provider') && !plan.required.includes('kael-live-provider'), mode);
    assert.ok(plan.excluded.some(item => item.id === 'kael-live-provider'), mode);
  }
  const live = impactedVerification([sourceFile], presentFile, { kaelLive: true });
  assert.ok(live.suites.some(suite => suite.id === 'kael-live-provider' && suite.lane.spend === true));
  assert.ok(!live.excluded.some(item => item.id === 'kael-live-provider'));
  assert.ok(!live.required.includes('kael-live-provider'), 'opting in selects the suite without making it a mode requirement');
});

test('the paid live lane is BLOCKED without an authorization file and with an expired or unbounded one', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-live-'));
  try {
    const write = (name, value) => { const file = path.join(directory, name); writeFileSync(file, JSON.stringify(value)); return file; };
    const future = new Date(Date.now() + 3_600_000).toISOString();
    assert.match(liveAuthorization({}).problem, /was not supplied/);
    assert.match(liveAuthorization({ NESTSCOUT_KAEL_LIVE_AUTHORIZATION: write('expired.json', { max_spend_usd_cents: 100, issued_at: new Date(Date.now() - 3_600_000).toISOString(), expires_at: new Date(Date.now() - 1000).toISOString() }) }).problem, /no positive spend limit or is expired/);
    assert.match(liveAuthorization({ NESTSCOUT_KAEL_LIVE_AUTHORIZATION: write('zero.json', { max_spend_usd_cents: 0, issued_at: new Date(Date.now() - 3_600_000).toISOString(), expires_at: future }) }).problem, /no positive spend limit/);
    assert.match(liveAuthorization({ NESTSCOUT_KAEL_LIVE_AUTHORIZATION: write('extra.json', { max_spend_usd_cents: 5, issued_at: new Date(Date.now() - 3_600_000).toISOString(), expires_at: future, note: 'x' }) }).problem, /no positive spend limit/);
    const issued = Date.now() - 3_600_000;
    assert.deepEqual(liveAuthorization({ NESTSCOUT_KAEL_LIVE_AUTHORIZATION: write('ok.json', { max_spend_usd_cents: 250, issued_at: new Date(issued).toISOString(), expires_at: future }) }), { limit: 250, issuedAt: issued });
    assert.match(liveAuthorization({ NESTSCOUT_KAEL_LIVE_AUTHORIZATION: write('unissued.json', { max_spend_usd_cents: 250, expires_at: future }) }).problem, /no positive spend limit/);
    assert.match(liveAuthorization({ NESTSCOUT_KAEL_LIVE_AUTHORIZATION: write('future.json', { max_spend_usd_cents: 250, issued_at: new Date(Date.now() + 600_000).toISOString(), expires_at: future }) }).problem, /no positive spend limit/);
    await qualityFixture(async ({ repository, base, scratch }) => {
      const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
      const plan = withCommands(impactedVerification([sourceFile], presentFile, { kaelLive: true }), pass);
      const blocked = await runQuality(plan, { repository, base, probes: { ...availableProbes, 'live-spend-limit': () => ({ state: 'unavailable', detail: 'live-provider authorization was not supplied to this run', remedy: 'supply it' }) }, env: {} });
      const record = blocked.suites.find(suite => suite.id === 'kael-live-provider');
      assert.equal(record.status, 'BLOCKED');
      assert.match(record.reason, /live-provider authorization was not supplied/);
    });
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('a native adapter that reports a missing prerequisite is a recorded BLOCKED, and a blocking exit without a structured outcome is a FAIL', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const adapter = (name, body) => { const file = path.join(scratch, name); writeFileSync(file, body); return `node "${file}"`; };
    const plan = (command) => {
      const selected = withCommands(impactedVerification([], presentFile, { mode: 'full' }), pass);
      return { ...selected, suites: selected.suites.map(suite => (suite.id === 'native-ios-acceptance' ? { ...suite, command } : suite)) };
    };
    const blocked = await runQuality(plan(adapter('blocked.mjs', 'console.log(JSON.stringify({ status: "BLOCKED", reason: "no available iOS simulator is installed" }));\nprocess.exit(3);\n')), { repository, base, probes: availableProbes, env: {} });
    const record = blocked.suites.find(suite => suite.id === 'native-ios-acceptance');
    assert.equal(record.status, 'BLOCKED');
    assert.match(record.reason, /no available iOS simulator is installed/);
    assert.equal(record.requires[0].state, 'unavailable');
    assert.deepEqual(validateQualityResult(blocked), []);
    const smoke = await runQuality(plan(adapter('smoke.mjs', 'console.log(JSON.stringify({ status: "SMOKE", reason: "no native test target" }));\nprocess.exit(4);\n')), { repository, base, probes: availableProbes, env: {} });
    const smoked = smoke.suites.find(suite => suite.id === 'native-ios-acceptance');
    assert.equal(smoked.status, 'BLOCKED');
    assert.ok(smoked.requires.every(item => item.id === 'native-device-acceptance' ? item.state === 'unavailable' : item.state === 'available'), 'a passing Xcode probe stays available; only the missing device acceptance is unavailable');
    assert.deepEqual(validateQualityResult(smoke), []);
    const unstructured = await runQuality(plan(adapter('bare.mjs', 'process.exit(3);\n')), { repository, base, probes: availableProbes, env: {} });
    const bare = unstructured.suites.find(suite => suite.id === 'native-ios-acceptance');
    assert.equal(bare.status, 'FAIL');
    assert.match(bare.reason, /did not report a structured outcome/);
    assert.equal(unstructured.verdict, 'FAIL');
  });
});

test('a locally passing native command is never acceptance: a resealed PASS without a signed package is rejected', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const result = await runQuality(withCommands(impactedVerification([], presentFile, { mode: 'full' }), pass), { repository, base, probes: availableProbes, env: {} });
    const forged = structuredClone(result);
    delete forged.integrity;
    const native = forged.suites.find(suite => suite.id === 'native-ios-acceptance');
    Object.assign(native, { status: 'PASS', exit_status: 0, reason: null, requires: native.requires.map(item => ({ ...item, state: 'available' })) });
    assert.match(validateQualityResult(sealQualityResult(forged)).join('; '), /native-ios-acceptance passed without signed external evidence provenance/);
  });
});

test('a long line with a secret at every offset around the flush cut never reaches the terminal unredacted', () => {
  const secret = 'sb_secret_abcdefghijklmnopqrstuvwxyz0123456789ABCD';
  for (const separator of [' ', '=', ': ']) {
    for (let shift = 0; shift < 60; shift++) {
      const filler = 'word '.repeat(Math.ceil((16384 - 4096) / 5) - 8) + 'x'.repeat(shift);
      const text = `${filler}${separator === ' ' ? ' ' : ` key${separator}`}${secret} tail ${'y '.repeat(5000)}`;
      const out = [];
      const redactor = createStreamRedactor(chunk => out.push(chunk));
      for (let index = 0; index < text.length; index += 7919) redactor.push(text.slice(index, index + 7919));
      redactor.end();
      assert.ok(!out.join('').includes('abcdefghijklmnop'), `leak at shift ${shift} with separator "${separator}"`);
    }
  }
});

test('an approval signed by the evidence issuer, a dry-run Kael command, or a corrupt ledger can never become acceptance', () => {
  const same = evidenceWorld('product-acceptance');
  try {
    const anchors = JSON.parse(readFileSync(same.anchorsFile, 'utf8'));
    writeFileSync(same.anchorsFile, JSON.stringify({ ...anchors, issuers: anchors.issuers.map(item => (item.id === 'qa-runner' ? { ...item, roles: ['evidence', 'approval'], approvers: ['founder'] } : item)) }));
    const approval = JSON.parse(readFileSync(same.approvalFile, 'utf8'));
    const { signature, ...approvalBody } = approval;
    const selfApproved = { ...approvalBody, issuer: { id: 'qa-runner', key_id: 'runner-1' } };
    const approvalText = JSON.stringify({ ...selfApproved, signature: signForTest(selfApproved, same.evidenceKey.privateKey) });
    writeFileSync(same.approvalFile, approvalText);
    rewriteJson(same.evidenceFile, value => {
      const { signature: oldSignature, ...body } = value;
      const next = { ...body, approval: { approval_id: body.approval.approval_id, approval_sha256: sha256Of(Buffer.from(approvalText)) } };
      return { ...next, signature: signForTest(next, same.evidenceKey.privateKey) };
    });
    const result = verifyExternalEvidence(same.evidenceFile, same.options);
    assert.equal(result.ok, false);
    assert.match(result.problems.join('; '), /approval was signed by the evidence issuer/);
  } finally { same.clean(); }
  const kael = evidenceWorld('kael-live-provider', { body: { execution: { started_at: new Date(Date.now() - 120_000).toISOString(), completed_at: new Date(Date.now() - 60_000).toISOString(), command: 'node scripts/kael-live-evaluation.mjs --dry-run', exit_status: 0, runtime: { tool: 'fixture', version: '1' } } } });
  try {
    assert.match(verifyExternalEvidence(kael.evidenceFile, kael.options).problems.join('; '), /not an accepted command for this lane/);
  } finally { kael.clean(); }
  const partial = evidenceWorld('kael-live-provider', { body: { details: { corpus_sha256: 'd'.repeat(64), scenarios_total: 10, scenarios_passed: 0, spend_usd_cents: 1 } } });
  try {
    assert.match(verifyExternalEvidence(partial.evidenceFile, partial.options).problems.join('; '), /must pass every scenario/);
  } finally { partial.clean(); }
});

test('offline verification checks the recorded signer, approval and limit field by field, and authenticates product and Kael packages', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const plan = withCommands(impactedVerification([], presentFile, { mode: 'full', kaelLive: true }), pass);
    const first = await runQuality(plan, { repository, base, probes: macosUnavailable, env: {} });
    const candidate = { commit_sha: first.provenance.commit_sha, diff_sha256: first.provenance.diff_sha256 };
    const product = evidenceWorld('product-acceptance', { candidate });
    const kael = evidenceWorld('kael-live-provider', { candidate });
    const kept = mkdtempSync(path.join(tmpdir(), 'nestscout-kept-'));
    try {
      const merged = path.join(product.directory, 'merged-anchors.json');
      const productAnchors = JSON.parse(readFileSync(product.anchorsFile, 'utf8'));
      const kaelAnchors = JSON.parse(readFileSync(kael.anchorsFile, 'utf8'));
      writeFileSync(merged, JSON.stringify({ schema_version: 2, issuers: [...productAnchors.issuers, ...kaelAnchors.issuers.filter(item => item.roles.includes('evidence')).map(item => ({ ...item, id: 'kael-runner', key_id: 'kael-1' }))] }));
      rewriteJson(kael.evidenceFile, value => { const { signature, ...body } = value; const next = { ...body, issuer: { id: 'kael-runner', key_id: 'kael-1' } }; return { ...next, signature: signForTest(next, kael.evidenceKey.privateKey) }; });
      const authorization = path.join(product.directory, 'live-authorization.json');
      writeFileSync(authorization, JSON.stringify({ max_spend_usd_cents: 100, issued_at: new Date(Date.now() - 3_600_000).toISOString(), expires_at: new Date(Date.now() + 3_600_000).toISOString() }));
      const env = { NESTSCOUT_EVIDENCE_PRODUCT: product.evidenceFile, NESTSCOUT_PRODUCT_APPROVAL: product.approvalFile, NESTSCOUT_EVIDENCE_KAEL: kael.evidenceFile, NESTSCOUT_KAEL_LIVE_AUTHORIZATION: authorization, NESTSCOUT_TRUST_ANCHORS: merged };
      const result = await runQuality(plan, { repository, base, probes: macosUnavailable, env, evidenceDir: kept });
      assert.deepEqual(result.external_evidence.map(entry => entry.suite_id).sort(), ['kael-live-provider', 'product-acceptance']);
      assert.equal(result.external_evidence.find(entry => entry.suite_id === 'kael-live-provider').authorization_limit_cents, 100);
      assert.equal(result.suites.find(suite => suite.id === 'kael-live-provider').status, 'PASS');
      const resultFile = path.join(kept, 'result.json');
      writeFileSync(resultFile, JSON.stringify(result));
      assert.deepEqual(verifyEvidencePackage(resultFile, kept, merged, repository), []);
      const resealed = change => {
        const body = structuredClone(result);
        delete body.integrity;
        change(body);
        writeFileSync(resultFile, JSON.stringify(sealQualityResult(body)));
        return verifyEvidencePackage(resultFile, kept, merged, repository).join('; ');
      };
      assert.match(resealed(body => { body.external_evidence[0].issuer_id = 'someone'; }), /does not match the verified package/);
      assert.match(resealed(body => { body.external_evidence.find(entry => entry.suite_id === 'product-acceptance').approval.approval_id = randomUUID(); }), /does not match the verified package/);
      assert.match(resealed(body => { body.external_evidence.find(entry => entry.suite_id === 'kael-live-provider').authorization_limit_cents = 1; }), /recorded spend exceeds the authorized limit/);
      assert.match(resealed(body => { body.external_evidence = body.external_evidence.filter(entry => entry.suite_id !== 'kael-live-provider'); }), /kael-live-provider.*(?:passed without signed external evidence provenance|PASS without external evidence)/);
    } finally { product.clean(); kael.clean(); rmSync(kept, { recursive: true, force: true }); }
  });
});

test('an approval ledger is atomic per approval, refuses a different holder, tolerates a repeat and does not crash on an occupied entry', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-ledger-'));
  try {
    const ledger = path.join(directory, 'ledger');
    const approvalId = randomUUID();
    const first = randomUUID();
    assert.equal(approvalReuse(ledger, approvalId, first, root), null);
    assert.equal(approvalReuse(ledger, approvalId, first, root), null, 'the same evidence may be ingested again');
    assert.match(approvalReuse(ledger, approvalId, randomUUID(), root), /approval was already used by evidence/);
    const occupied = randomUUID();
    mkdirSync(path.join(ledger, occupied));
    assert.match(approvalReuse(ledger, occupied, first, root), /ledger entry is unreadable/);
    assert.match(approvalReuse(path.join(root, '.cache', 'ledger'), approvalId, first, root), /outside the checkout/);
    assert.match(approvalReuse('relative-ledger', approvalId, first, root), /absolute directory outside the checkout/);
    assert.equal(approvalReuse(undefined, approvalId, first, root), null);
    const link = path.join(directory, 'into-checkout');
    symlinkSync(root, link, 'junction');
    assert.match(approvalReuse(path.join(link, `ledger-${approvalId}`), approvalId, first, root), /outside the checkout/);
    assert.equal(existsSync(path.join(root, `ledger-${approvalId}`)), false);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('a keyed secret in one very long line is never split from its key at the flush cut', () => {
  const forms = [
    value => `"password": "${value}"`,
    value => `Authorization: Bearer ${value}`,
    value => `"apiKey":"${value}"`,
    value => `secret = ${value}`,
  ];
  for (const form of forms) {
    for (let tail = 4040; tail <= 4120; tail += 1) {
      const text = `${'x '.repeat(9000)}${form('hunter2secretvalue')} ${'q'.repeat(tail)}`;
      const out = [];
      const redactor = createStreamRedactor(chunk => out.push(chunk));
      redactor.push(Buffer.from(text));
      redactor.end();
      assert.ok(!out.join('').includes('hunter2secretvalue'), `leak with tail ${tail} for ${form('v')}`);
    }
  }
});

test('a trust-anchor file that lists a key twice cannot hide a revocation, and an approval issued after the run started is refused', () => {
  const world = evidenceWorld();
  try {
    const anchors = JSON.parse(readFileSync(world.anchorsFile, 'utf8'));
    const [runner] = anchors.issuers;
    writeFileSync(world.anchorsFile, JSON.stringify({ ...anchors, issuers: [...anchors.issuers, { ...runner, revoked_at: new Date(Date.now() - 1000).toISOString() }] }));
    assert.match(verifyExternalEvidence(world.evidenceFile, world.options).problems.join('; '), /lists an issuer, key or fingerprint twice/);
    writeFileSync(world.anchorsFile, JSON.stringify({ ...anchors, issuers: [...anchors.issuers, { ...runner, id: 'qa-runner-copy', key_id: 'copy', revoked_at: new Date(Date.now() - 1000).toISOString() }] }));
    assert.match(verifyExternalEvidence(world.evidenceFile, world.options).problems.join('; '), /lists an issuer, key or fingerprint twice/);
  } finally { world.clean(); }
  const late = evidenceWorld('product-acceptance', { approval: { issued_at: new Date(Date.now() - 90_000).toISOString() } });
  try {
    assert.match(verifyExternalEvidence(late.evidenceFile, late.options).problems.join('; '), /approval was issued after the execution started/);
  } finally { late.clean(); }
});

test('Kael evidence needs an authorization that predates the paid run, and is BLOCKED when none was supplied', async () => {
  await qualityFixture(async ({ repository, base, scratch }) => {
    const pass = writeScript(scratch, 'pass', path.join(scratch, 'pass.log'), 0);
    const plan = withCommands(impactedVerification([], presentFile, { mode: 'full', kaelLive: true }), pass);
    const first = await runQuality(plan, { repository, base, probes: macosUnavailable, env: {} });
    const candidate = { commit_sha: first.provenance.commit_sha, diff_sha256: first.provenance.diff_sha256 };
    const kael = evidenceWorld('kael-live-provider', { candidate });
    try {
      const started = Date.parse(JSON.parse(readFileSync(kael.evidenceFile, 'utf8')).execution.started_at);
      const authorize = issuedAt => {
        const file = path.join(kael.directory, `authorization-${issuedAt}.json`);
        writeFileSync(file, JSON.stringify({ max_spend_usd_cents: 100, issued_at: new Date(issuedAt).toISOString(), expires_at: new Date(Date.now() + 3_600_000).toISOString() }));
        return file;
      };
      const statusOf = async extra => {
        const result = await runQuality(plan, { repository, base, probes: macosUnavailable, env: { NESTSCOUT_EVIDENCE_KAEL: kael.evidenceFile, NESTSCOUT_TRUST_ANCHORS: kael.anchorsFile, ...extra } });
        return result.suites.find(suite => suite.id === 'kael-live-provider');
      };
      const unauthorized = await statusOf({});
      assert.equal(unauthorized.status, 'BLOCKED');
      assert.match(unauthorized.requires.map(item => item.detail).join(' '), /authorization was not supplied/);
      const late = await statusOf({ NESTSCOUT_KAEL_LIVE_AUTHORIZATION: authorize(started + 1000) });
      assert.equal(late.status, 'FAIL');
      assert.match(late.reason, /authorization was issued after the paid run started/);
      const timely = await statusOf({ NESTSCOUT_KAEL_LIVE_AUTHORIZATION: authorize(started - 60_000) });
      assert.equal(timely.status, 'PASS');
    } finally { kael.clean(); }
  });
});

test('the stream redactor never splits a secret from its key across a line break, stays linear on separator-free output and masks across a forced cut', () => {
  const run = chunks => {
    const out = [];
    const redactor = createStreamRedactor(chunk => out.push(chunk));
    for (const chunk of chunks) redactor.push(Buffer.from(chunk));
    redactor.end();
    return out.join('');
  };
  assert.ok(!run(['Bearer\n', 'abcdefghijklmnopqrstuv\n']).includes('abcdefghijklmnopqrstuv'));
  assert.ok(!run(['secret\n', '= hunter2hunter2hunter2\n']).includes('hunter2hunter2hunter2'));
  assert.ok(!run(['Authorization: Bearer\n', 'tokenvalue1234567890abcd\n']).includes('tokenvalue1234567890abcd'));
  const begun = Date.now();
  const dots = Buffer.from('.'.repeat(64));
  const slow = [];
  const redactor = createStreamRedactor(chunk => slow.push(chunk));
  for (let index = 0; index < 16000; index += 1) redactor.push(dots);
  redactor.end();
  assert.equal(slow.join('').length, 1_024_000);
  assert.ok(Date.now() - begun < 3000, 'a separator-free megabyte must not be rescanned on every push');
  const secret = `sk-${'Q'.repeat(40)}LEAKTAIL`;
  const text = '.'.repeat(65_536 * 17 - 4096 - 20) + secret;
  const chunks = [];
  for (let offset = 0; offset < text.length; offset += 65_536) chunks.push(text.slice(offset, offset + 65_536));
  assert.ok(!run(chunks).includes('LEAKTAIL'));
  const total = 65_536 * 17;
  const forcedCut = total - 4096;
  for (const form of [value => ` Authorization: Bearer ${value} `, value => ` "apiKey": "${value}" `, value => ` sk-${value} `]) {
    for (const offset of [-30, -7, 0, 21, 497, 520]) {
      const injected = form('LEAKLEAKLEAKLEAK1234');
      const base = '.'.repeat(total);
      const placed = base.slice(0, forcedCut + offset) + injected + base.slice(forcedCut + offset + injected.length);
      const pieces = [];
      for (let start = 0; start < placed.length; start += 65_536) pieces.push(placed.slice(start, start + 65_536));
      assert.ok(!run(pieces).includes('LEAKLEAK'), `forced cut leaked ${injected.trim().slice(0, 12)} at offset ${offset}`);
    }
  }
  for (const secretToken of ['sk-LEAKLEAKLEAKLEAK1234', 'ghp_LEAKLEAKLEAKLEAKLEAKLEAK12']) {
    for (const offset of [-40, -7, 0, 11, 300, 520]) {
      const base = '.'.repeat(total);
      const placed = base.slice(0, forcedCut + offset) + secretToken + base.slice(forcedCut + offset + secretToken.length);
      const written = [];
      const streaming = createStreamRedactor(piece => written.push(piece));
      let produced = 0;
      for (let start = 0; start < placed.length; start += 65_536) {
        streaming.push(Buffer.from(placed.slice(start, start + 65_536)));
        produced = written.join('').length;
      }
      assert.ok(produced > 0, 'a forced cut must release output before the stream ends');
      streaming.end();
      assert.ok(!written.join('').includes('LEAKLEAK'), `delimiter-free secret leaked at offset ${offset}`);
    }
  }
  const tricky = 'x '.repeat(9000) + 'password=hunter(2SECRETTAIL' + 'q'.repeat(5000);
  assert.ok(!run([tricky]).includes('2SECRETTAIL'));
  const spaced = ['password:', ' '.repeat(300_000), 'hunter2SECRETVALUExyz\n'];
  const begunSpaced = Date.now();
  assert.ok(!run(spaced.map((piece, index) => (index === 1 ? piece : piece))).includes('hunter2SECRETVALUExyz'));
  const spacedChunks = [];
  for (let start = 0; start < spaced[1].length; start += 64) spacedChunks.push(spaced[1].slice(start, start + 64));
  assert.ok(!run(['password:', ...spacedChunks, spaced[2]]).includes('hunter2SECRETVALUExyz'));
  assert.ok(Date.now() - begunSpaced < 3000, 'a key followed by a huge whitespace run must stay linear and keep the value masked');
  const wide = Array.from({ length: 17 }, () => ' '.repeat(65_536));
  assert.ok(!run(['password:', ...wide, 'hunter2SECRETVALUExyz\n']).includes('hunter2SECRETVALUExyz'), 'a key followed by more than a megabyte of whitespace must still mask its value');
  assert.ok(!run(['Authorization: Bearer ' + 'A'.repeat(1100) + ' token=' + '\n'.repeat(5000)]).includes('A'.repeat(50)), 'collapse must not release a key apart from its value');
  assert.ok(!run(['password:' + ' '.repeat(5000) + 'mySECRETvalue' + ' '.repeat(5000), 'more\n']).includes('mySECRETvalue'));
  const crawl = Date.now();
  const singles = [];
  const crawler = createStreamRedactor(piece => singles.push(piece));
  crawler.push('hello ');
  for (let index = 0; index < 20_000; index += 1) crawler.push(' ');
  crawler.end();
  assert.equal(singles.join('').length, 6 + 20_000);
  assert.ok(Date.now() - crawl < 3000, 'a long whitespace run must not be re-walked on every push');
  const prompt = [];
  const latency = createStreamRedactor(piece => prompt.push(piece));
  for (const line of ['Using token\n', 'export DATABASE_URL=\n', 'done\n', 'more\n']) latency.push(line);
  assert.ok(prompt.join('').includes('done'), 'a clean newline cut must be released after an earlier unsafe one');
  latency.end();
  const stalled = Date.now();
  const held = [];
  const blocked = createStreamRedactor(chunk => held.push(chunk));
  blocked.push('Result:\n');
  for (let index = 0; index < 4096; index += 1) blocked.push(dots);
  blocked.end();
  assert.equal(held.join('').length, 'Result:\n'.length + 4096 * 64);
  assert.ok(Date.now() - stalled < 3000, 'a line ending in a colon must not be retried on every push');
});
