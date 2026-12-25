import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildTimeEvidenceErrors, checkBuildEnvironment, checkCommittedProfile, committedEnvErrors, evidenceShapeErrors, hermesRuntime, hostedNativeProfiles, isHostedNativeProfile, nativeReleaseRequired, releaseEvidenceErrors, storeProfileErrors, testflightGroupErrors, type EasProfile, type EasSubmitProfile, type EvidenceRecord } from './native-release-policy.ts';

type Options = Readonly<Record<string, string | undefined>>;
type EasConfig = { build: Record<string, EasProfile>; submit?: Record<string, EasSubmitProfile> };

const repositoryRoot = path.resolve('..', '..');

function parseOptions(argv: readonly string[]): Options {
  const options: Record<string, string | undefined> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag?.startsWith('--')) {
      options[flag.slice(2)] = argv[index + 1];
      index += 1;
    }
  }
  return options;
}

function readEasConfig(): EasConfig {
  return JSON.parse(readFileSync(path.resolve('eas.json'), 'utf8')) as EasConfig;
}

function finish(errors: readonly string[], success: string): void {
  if (errors.length === 0) {
    console.log(success);
    return;
  }
  for (const error of errors) console.error(`FAIL: ${error}`);
  process.exitCode = 1;
}

function runPreBuild(options: Options): void {
  const profile = options.profile ?? process.env.EAS_BUILD_PROFILE;
  if (!profile) {
    console.error('FAIL: a build profile is required (EAS_BUILD_PROFILE or --profile)');
    process.exit(1);
  }
  const config = readEasConfig();
  if (!isHostedNativeProfile(profile)) {
    const definition = config.build[profile];
    const errors = definition === undefined
      ? [`${profile}: profile is not defined in eas.json; the native release gate cannot classify it`]
      : storeProfileErrors({ [profile]: definition });
    finish(errors, `NOTE: ${profile} is a non-store profile; the native release gate does not apply.`);
    return;
  }
  const errors = [
    ...checkCommittedProfile(profile, config.build[profile]),
    ...checkBuildEnvironment(profile, process.env),
    ...buildTimeEvidenceErrors(process.env),
  ];
  finish(errors, `PASS: ${profile} build readiness is valid; native acceptance is checked by native:preflight --mode release before submission.`);
}

function git(args: readonly string[]): string {
  return execFileSync('git', args, { cwd: repositoryRoot, encoding: 'utf8' }).trim();
}

function gitLines(args: readonly string[]): string[] {
  return execFileSync('git', args, { cwd: repositoryRoot, encoding: 'utf8' }).split('\n').filter((line) => line.length > 0);
}

function isAncestor(ancestor: string, descendant: string): boolean {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], { cwd: repositoryRoot, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function changedPathsSince(baseline: string): string[] {
  return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', baseline, 'HEAD'], { cwd: repositoryRoot, encoding: 'utf8' })
    .split('\0')
    .filter((line) => line.length > 0);
}

function hiddenIndexEntries(): string[] {
  return execFileSync('git', ['ls-files', '-v'], { cwd: repositoryRoot, encoding: 'utf8' })
    .split('\n')
    .filter((line) => line.length > 0 && line[0] !== 'H');
}

function parseEvidence(text: string): { evidence?: unknown; error?: string } {
  try {
    return { evidence: JSON.parse(text) as unknown };
  } catch {
    return { error: 'the evidence file is not valid JSON' };
  }
}

function runRelease(options: Options): void {
  const profile = options.profile;
  if (!profile || !isHostedNativeProfile(profile)) {
    console.error(`FAIL: --profile must be one of ${hostedNativeProfiles.join(', ')}`);
    process.exit(1);
  }
  if (!options.evidence) {
    console.error('FAIL: --evidence <file> is required; native acceptance is never read from the environment');
    process.exit(1);
  }
  if (!options.artifact) {
    console.error('FAIL: --artifact <file> is required; release evidence binds to the artifact file bytes');
    process.exit(1);
  }
  const config = readEasConfig();
  const errors = [
    ...checkCommittedProfile(profile, config.build[profile]),
    ...(profile === 'testflight' ? testflightGroupErrors(config.submit?.testflight) : []),
  ];
  const revision = git(['rev-parse', 'HEAD']);
  if (git(['status', '--porcelain', '--untracked-files=all']) !== '') {
    errors.push('the checkout has uncommitted or untracked changes; release evidence must bind to a clean committed revision');
  }
  const ignoredInApp = gitLines(['ls-files', '--others', '--ignored', '--exclude-standard', '--', 'apps/mobile', ':!apps/mobile/node_modules']);
  if (ignoredInApp.length > 0) {
    errors.push('git-ignored files exist under apps/mobile; release evidence must bind to the committed tree, so remove them before the release build');
  }
  if (hiddenIndexEntries().length > 0) {
    errors.push('the index hides changes (assume-unchanged or skip-worktree entries); release evidence must bind to the committed tree');
  }
  let carriedRevision: string | undefined;
  if (options.baseline) {
    const baseline = git(['rev-parse', '--verify', `${options.baseline}^{commit}`]);
    if (!isAncestor(baseline, revision)) {
      errors.push('the baseline must be an ancestor of the release revision; native impact cannot be compared across diverged history');
    } else {
      const native = nativeReleaseRequired(changedPathsSince(baseline));
      console.log(`INFO: native impact since ${baseline}: ${native ? 'yes' : 'no'}`);
      if (!native) carriedRevision = baseline;
    }
  }
  const artifactSha256 = createHash('sha256').update(readFileSync(path.resolve(options.artifact))).digest('hex');
  const parsed = parseEvidence(readFileSync(path.resolve(options.evidence), 'utf8'));
  if (parsed.error) errors.push(parsed.error);
  else {
    const shape = evidenceShapeErrors(parsed.evidence);
    if (shape.length > 0) errors.push(...shape);
    else errors.push(...releaseEvidenceErrors(parsed.evidence as EvidenceRecord[], { profile, revision, artifactSha256, carriedRevision }));
  }
  const success = profile === 'testflight'
    ? `PASS: ${profile} internal submission authorization binds to ${revision} and artifact ${artifactSha256}.`
    : `PASS: ${profile} physical-device acceptance and release authorization bind to ${revision} and artifact ${artifactSha256}.`;
  finish(errors, success);
}

async function runStatic(): Promise<void> {
  const config = readEasConfig();
  const errors = [
    ...hostedNativeProfiles.flatMap((profile) => checkCommittedProfile(profile, config.build[profile])),
    ...testflightGroupErrors(config.submit?.testflight),
    ...storeProfileErrors(config.build),
    ...Object.entries(config.build).flatMap(([name, profile]) => committedEnvErrors(name, profile)),
  ];
  const gate = await import('./hermes-intl-gate.ts');
  const sourceRoot = path.resolve('src');
  for (const file of gate.productionSourceFiles(sourceRoot)) {
    const relative = path.relative(sourceRoot, file).split(path.sep).join('/');
    for (const violation of gate.hermesIntlViolations(readFileSync(file, 'utf8'), file)) {
      errors.push(`Intl gate: ${relative}:${violation}`);
    }
  }
  const load = createRequire(path.resolve('package.json'));
  const reactNative = (load('react-native/package.json') as { version: string }).version;
  const hermesCompiler = (load('hermes-compiler/package.json') as { version: string }).version;
  if (reactNative !== hermesRuntime.reactNative) errors.push(`installed react-native ${reactNative} does not match the Hermes evidence ${hermesRuntime.reactNative}`);
  if (hermesCompiler !== hermesRuntime.hermesCompiler) errors.push(`installed hermes-compiler ${hermesCompiler} does not match the Hermes evidence ${hermesRuntime.hermesCompiler}`);
  finish(errors, 'PASS: committed profiles, Intl gate and installed Hermes package versions are valid.');
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  if (options.mode === 'pre-build') runPreBuild(options);
  else if (options.mode === 'release') runRelease(options);
  else if (options.mode === 'static') await runStatic();
  else {
    console.error(`FAIL: unknown mode ${options.mode ?? '(none)'}; use pre-build, release or static`);
    process.exit(2);
  }
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error && error.name !== 'SyntaxError' ? error.message : 'the release gate could not complete'}`);
  process.exit(1);
});
