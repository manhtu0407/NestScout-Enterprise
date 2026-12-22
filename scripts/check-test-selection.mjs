import path from 'node:path';
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkPath } from './check-hygiene.mjs';
import { root } from './tool-path.mjs';
import { git, repositoryFiles } from './repository-files.mjs';
import { assertEvidenceOutsideRepository } from './nqh-common.mjs';
import { runNativeAcceptance } from './nqh-environment.mjs';
import { verifyEvidencePackage, verifySuiteEvidence } from './nqh-evidence.mjs';
import { changedFiles, impactModes, impactedVerification } from './nqh-planner.mjs';
import { installInterruptHandlers } from './nqh-process.mjs';
import { readQualityResult, renderQualityView } from './nqh-result.mjs';
import { runQuality } from './nqh-runner.mjs';

export { assertEvidenceOutsideRepository } from './nqh-common.mjs';
export { environmentVerification, interpretLocalStack, localStackProbe, probes, runNativeAcceptance } from './nqh-environment.mjs';
export { approvalReuse, liveAuthorization, verifyEvidencePackage, verifyExternalEvidence, verifySuiteEvidence, writeSuiteEvidence } from './nqh-evidence.mjs';
export { declaredFullCheckCovers, fullCheckInvocations, impactedVerification, proveFullCheckCoverage, readFeatureMap, readPackageScripts, registryDigest, requiredSuiteIds, withDependencies } from './nqh-planner.mjs';
export { cancelActiveCommands, extractCounts, installInterruptHandlers, interruptState, tailDiagnostics } from './nqh-process.mjs';
export { containsSecret, createStreamRedactor, redactText } from './nqh-redaction.mjs';
export { aggregateVerdict, assertQualityResult, readQualityResult, renderQualityView, sealQualityResult, validateQualityResult } from './nqh-result.mjs';
export { executeSuites, runQuality } from './nqh-runner.mjs';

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

function parseImpactArguments(args) {
  const options = { mode: 'targeted', plan: false, evidence: null, evidenceDir: null };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === '--plan') options.plan = true;
    else if (argument === '--mode' && impactModes.includes(args[index + 1])) options.mode = args[++index];
    else if (argument === '--kael-live') options.kaelLive = true;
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
  const plan = impactedVerification(files, undefined, { mode: options.mode, kaelLive: options.kaelLive === true });
  console.log(`${plan.mode} verification for ${files.length} changed files${plan.reasons.length ? ` (${plan.reasons.join('; ')})` : ''}:`);
  if (options.plan) {
    for (const suite of plan.suites) console.log(`  ${suite.id} [${suite.tier}]${suite.command ? ` ${suite.command}` : ''} — ${suite.reasons.join('; ')}`);
    return 0;
  }
  const result = await runQuality(plan, { repository: root, base, evidenceDir: options.evidenceDir, plannedFiles: files });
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
    installInterruptHandlers(process);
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
  if (flag === '--verify-package') {
    if (rest.length !== 3) throw new Error('Use --verify-package <result file> <evidence directory> <trust anchor file>.');
    const problems = verifyEvidencePackage(path.resolve(rest[0]), path.resolve(rest[1]), path.resolve(rest[2]));
    if (problems.length) throw new Error(`Evidence package does not verify: ${problems.join('; ')}`);
    console.log('Evidence package verified offline: result integrity, per-suite evidence, signatures, trust anchors, candidate binding and artifacts.');
    return 0;
  }
  if (flag === '--native-acceptance') {
    const outcome = runNativeAcceptance();
    console.log(JSON.stringify(outcome));
    return outcome.exit;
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
