import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync, lstatSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
import { checkNewTestSuites, checkTestSelection, impactedVerification, targetBase } from './check-test-selection.mjs';
import { checkMessage } from './check-metadata.mjs';
import { scanStaged, secretScanOptions, secretScanEnvironment } from './scan-staged.mjs';
import { canonical, digest, validateContract, loadContract, readVerificationRuntime, validateProductEvidence, registerCollection, aggregateVerification, checkFeatureMap, safeEvidencePath, inspectScreenshot, verificationNetwork } from './playwright-canary-smoke.mjs';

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

test('test impact selects related tests with paths that resolve from the mobile workspace and widens for everything else', () => {
  const present = () => true;
  const source = 'apps/mobile/src/features/horizon/pricing.ts';
  const test = 'apps/mobile/src/features/horizon/pricing.test.ts';
  const related = impactedVerification([source, test], present);
  assert.equal(related.full, false);
  assert.deepEqual(related.commands, [
    'npm exec --workspace apps/mobile -- jest --ci --findRelatedTests src/features/horizon/pricing.ts src/features/horizon/pricing.test.ts',
    'npm exec --workspace apps/mobile -- jest --ci src/testing',
  ]);
  const real = 'apps/mobile/src/features/horizon/kael-phase.ts';
  const [selection] = impactedVerification([real]).commands;
  const relative = selection.slice(selection.indexOf('--findRelatedTests ') + '--findRelatedTests '.length);
  const listed = spawnSync('npx', ['jest', '--listTests', '--findRelatedTests', relative], { cwd: path.join(root, 'apps/mobile'), encoding: 'utf8', shell: process.platform === 'win32' });
  assert.ok(listed.stdout.split(/\r?\n/).some(line => /kael-phase\.test\.ts$/.test(line)), 'Jest must resolve the emitted path to the owning test');
  assert.deepEqual(impactedVerification(['supabase/migrations/20260101000000_base.sql'], present).commands, ['npm run verify:supabase', 'npm run typecheck:db']);
  assert.deepEqual(impactedVerification(['apps/admin/src/lib/ledger.ts'], present).commands, ['npm run test:admin']);
  const full = { full: true, commands: ['npm run check'] };
  for (const shared of ['scripts/check-example.mjs', '.githooks/pre-commit', '.github/workflows/ci.yml', '.claude/settings.json', 'package.json', 'AGENTS.md', 'docs/operations.md', 'apps/mobile/package.json', 'apps/mobile/src/testing/design-governance.test.ts', 'services/kael-core/src/lib.rs', 'apps/mobile/src/features/horizon/with space.ts']) {
    assert.deepEqual(impactedVerification([source, shared], present), full, shared);
  }
  assert.deepEqual(impactedVerification([source], file => file !== source), full, 'a deleted file widens to the full check');
  assert.deepEqual(impactedVerification([], present), { full: false, commands: [] });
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
