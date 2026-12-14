import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkBuildEnvironment, checkCommittedProfile, checkReleaseEvidence, committedEnvErrors, hostedNativeProfiles, isHostedNativeProfile, nativeReleaseRequired, releaseEvidenceVariable, storeProfileErrors, type EasProfile, type Evidence } from './native-release-policy.ts';

type Options = Readonly<Record<string, string | undefined>>;
type EasConfig = { build: Record<string, EasProfile> };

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

function parseEvidence(text: string, label: string): { evidence?: unknown; error?: string } {
  try {
    return { evidence: JSON.parse(text) as unknown };
  } catch {
    return { error: `${label} is not valid JSON` };
  }
}

function finish(errors: readonly string[], success: string): void {
  if (errors.length === 0) {
    console.log(success);
    return;
  }
  for (const error of errors) console.error(`FAIL: ${error}`);
  process.exit(1);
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
  const errors = [...checkCommittedProfile(profile, config.build[profile]), ...checkBuildEnvironment(profile, process.env)];
  let evidence: unknown;
  if (process.env[releaseEvidenceVariable] !== undefined) {
    const parsed = parseEvidence(process.env[releaseEvidenceVariable], 'NESTSCOUT_RELEASE_EVIDENCE');
    if (parsed.error) errors.push(parsed.error);
    evidence = parsed.evidence;
  }
  errors.push(...checkReleaseEvidence(profile, evidence === undefined ? undefined : (evidence as Evidence[]), process.env.EAS_BUILD_GIT_COMMIT_HASH));
  finish(errors, `PASS: ${profile} build configuration and release evidence are valid.`);
}

function runRelease(options: Options): void {
  const profile = options.profile;
  if (!profile || !isHostedNativeProfile(profile)) {
    console.error(`FAIL: --profile must be one of ${hostedNativeProfiles.join(', ')}`);
    process.exit(1);
  }
  const config = readEasConfig();
  const errors = checkCommittedProfile(profile, config.build[profile]);
  let evidence: Evidence[] | undefined;
  if (options.evidence) {
    const parsed = parseEvidence(readFileSync(path.resolve(options.evidence), 'utf8'), 'the evidence file');
    if (parsed.error) errors.push(parsed.error);
    else evidence = parsed.evidence as Evidence[];
  }
  errors.push(...checkReleaseEvidence(profile, evidence, options.revision));
  finish(errors, `PASS: ${profile} release evidence is complete for ${options.revision}.`);
}

function changedPaths(base: string): string[] {
  return execFileSync('git', ['diff', '--name-only', `${base}...HEAD`], { cwd: path.resolve('..', '..'), encoding: 'utf8' })
    .split('\n')
    .filter((line) => line.length > 0);
}

async function runStatic(options: Options): Promise<void> {
  const config = readEasConfig();
  const errors = [
    ...hostedNativeProfiles.flatMap((profile) => checkCommittedProfile(profile, config.build[profile])),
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
  if (reactNative !== gate.hermesRuntime.reactNative) errors.push(`installed react-native ${reactNative} does not match the Hermes evidence ${gate.hermesRuntime.reactNative}`);
  if (hermesCompiler !== gate.hermesRuntime.hermesCompiler) errors.push(`installed hermes-compiler ${hermesCompiler} does not match the Hermes evidence ${gate.hermesRuntime.hermesCompiler}`);
  if (options.base) {
    const native = nativeReleaseRequired(changedPaths(options.base));
    console.log(`INFO: native-impact for ${options.base}...HEAD: ${native ? 'yes' : 'no'} (informational; app-store builds always require full evidence)`);
  }
  finish(errors, 'PASS: committed profiles, Intl gate and installed Hermes package versions are valid.');
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  if (options.mode === 'pre-build') runPreBuild(options);
  else if (options.mode === 'release') runRelease(options);
  else if (options.mode === 'static') await runStatic(options);
  else {
    console.error(`FAIL: unknown mode ${options.mode ?? '(none)'}; use pre-build, static or release`);
    process.exit(2);
  }
}

main().catch((error: unknown) => {
  console.error(`FAIL: ${error instanceof Error && error.name !== 'SyntaxError' ? error.message : 'the release gate could not complete'}`);
  process.exit(1);
});

