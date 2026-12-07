import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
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

const impactRules = Object.freeze([
  { when: /^supabase\/(?:migrations|tests|functions)\//, run: ['npm run verify:supabase', 'npm run typecheck:db'] },
  { when: /^apps\/admin\/src\/lib\/[^/]+\.ts$/, run: ['npm run test:admin'] },
]);
const mobileSource = /^apps\/mobile\/src\/(?!testing\/)[A-Za-z0-9._/-]+\.tsx?$/;
const mobilePrefix = 'apps/mobile/';

export function impactedVerification(files, exists = file => existsSync(path.join(root, file))) {
  const mobile = [];
  const commands = [];
  for (const file of files) {
    if (mobileSource.test(file)) {
      if (!exists(file)) return { full: true, commands: ['npm run check'] };
      mobile.push(file.slice(mobilePrefix.length));
      continue;
    }
    const rule = impactRules.find(item => item.when.test(file));
    if (!rule || !exists(file)) return { full: true, commands: ['npm run check'] };
    for (const command of rule.run) if (!commands.includes(command)) commands.push(command);
  }
  if (mobile.length > 0) {
    commands.push(`npm exec --workspace apps/mobile -- jest --ci --findRelatedTests ${mobile.join(' ')}`);
    commands.push('npm exec --workspace apps/mobile -- jest --ci src/testing');
  }
  return { full: false, commands };
}

function changedFiles(repository, base) {
  const tracked = git(repository, ['diff', '--no-renames', '--name-only', '--diff-filter=ACMRD', '-z', base, '--']).split('\0');
  const untracked = git(repository, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0');
  return [...new Set([...tracked, ...untracked].filter(Boolean))];
}

function runImpact(final) {
  const base = targetBase();
  if (base === null) throw new Error('No comparison base resolved; run the full check.');
  const files = changedFiles(root, base);
  const plan = final ? { full: true, commands: ['npm run check'] } : impactedVerification(files);
  console.log(`${plan.full ? 'Full' : 'Targeted'} verification for ${files.length} changed files:`);
  for (const command of plan.commands) {
    console.log(`> ${command}`);
    if (spawnSync(command, { cwd: root, stdio: 'inherit', shell: true }).status !== 0) process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [flag, ...extra] = process.argv.slice(2);
  if (flag === '--impact') {
    if (extra.length > 1 || (extra.length === 1 && extra[0] !== '--final')) throw new Error('Use --impact or --impact --final.');
    runImpact(extra[0] === '--final');
  } else {
    if (flag !== undefined) throw new Error('Use no arguments or --impact [--final].');
    checkNewTestSuites();
    checkTestSelection();
    console.log('Persistent test selection and aggregate checks passed for index and working tree.');
  }
}
