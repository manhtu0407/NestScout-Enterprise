import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { lstatSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { localStackNotStartedMessage } from './supabase-local.mjs';
import { root } from './tool-path.mjs';
import { git } from './repository-files.mjs';
import { evidenceKinds, isInside, readStableFile } from './nqh-common.mjs';
import { liveAuthorization } from './nqh-evidence.mjs';
import { executionPolicy } from './nqh-planner.mjs';
import { probeTimeoutMs } from './nqh-process.mjs';
import { redactText } from './nqh-redaction.mjs';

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
    const read = readStableFile(file, evidenceKinds.maxBytes);
    if (read.defect) return { state: 'unavailable', detail: `supplied ${label} ${read.defect}`, remedy };
    let parsed;
    try { parsed = JSON.parse(read.buffer.toString('utf8')); } catch { return { state: 'unavailable', detail: `supplied ${label} is not valid JSON`, remedy }; }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length === 0) return { state: 'unavailable', detail: `supplied ${label} is not a non-empty JSON object`, remedy };
  }
  return { state: 'available', detail: 'contract and approval are regular, non-empty JSON files outside the checkout; the product runner validates their identity and scope' };
}

function liveAuthorizationProbe() {
  const result = liveAuthorization();
  return result.problem ? { state: 'unavailable', detail: result.problem, remedy: result.remedy } : { state: 'available', detail: 'live-provider authorization supplied with a spend limit' };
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
  'live-spend-limit': liveAuthorizationProbe,
});

export function probeRequirements(ids, registry, observed) {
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

export function runNativeAcceptance(deps = {}) {
  const platform = deps.platform ?? process.platform;
  const run = deps.run ?? ((command, args) => { const result = spawnSync(command, args, { encoding: 'utf8', cwd: root, shell: process.platform === 'win32', timeout: 3_600_000 }); return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }; });
  const steps = [];
  const blocked = reason => ({ status: 'BLOCKED', exit: 3, reason: redactText(reason), steps });
  const failed = (name, result) => ({ status: 'FAIL', exit: 1, reason: redactText(`${name} exited with status ${result.status ?? 'none'}: ${(result.stderr || result.stdout).slice(-600)}`), steps });
  if (platform !== 'darwin') return blocked('native iOS acceptance requires a macOS host');
  const xcode = run('xcodebuild', ['-version']);
  if (xcode.status !== 0) return blocked('Xcode is not installed or its license is not accepted');
  steps.push({ name: 'xcodebuild -version', status: 'PASS' });
  const listing = run('xcrun', ['simctl', 'list', 'devices', 'available', '--json']);
  let device = null;
  try {
    const devices = JSON.parse(listing.stdout).devices;
    for (const [runtime, items] of Object.entries(devices)) if (/iOS/.test(runtime) && items.length && device === null) device = { kind: 'simulator', name: items[0].name, os: runtime.split('.').pop().replace('-', ' ').replace(/-/g, '.') };
  } catch { return blocked('the simulator list could not be read'); }
  if (device === null) return blocked('no available iOS simulator is installed');
  steps.push({ name: 'simulator discovery', status: 'PASS' });
  const preflight = run('npm', ['run', 'native:preflight', '--workspace', 'apps/mobile']);
  if (preflight.status !== 0) { steps.push({ name: 'native:preflight', status: 'FAIL' }); return failed('native:preflight', preflight); }
  steps.push({ name: 'native:preflight', status: 'PASS' });
  const output = (deps.makeOutput ?? (() => mkdtempSync(path.join(tmpdir(), 'nestscout-native-'))))();
  try {
    const bundle = run('npm', ['exec', '--workspace', 'apps/mobile', '--', 'expo', 'export', '--platform', 'ios', '--output-dir', output]);
    if (bundle.status !== 0) { steps.push({ name: 'expo export ios', status: 'FAIL' }); return failed('expo export ios', bundle); }
    if (!(deps.hasOutput ?? (directory => readdirSync(directory).length > 0))(output)) { steps.push({ name: 'expo export ios', status: 'FAIL' }); return failed('expo export ios produced no output', { status: 1, stdout: '', stderr: '' }); }
    steps.push({ name: 'expo export ios', status: 'PASS' });
  } finally { if (!deps.makeOutput) rmSync(output, { recursive: true, force: true }); }
  return { status: 'SMOKE', exit: 4, reason: 'build and simulator prerequisites passed, but this repository has no native test target; device acceptance needs a signed evidence package from a provisioned host', device, xcode: xcode.stdout.split('\n')[0], steps };
}
