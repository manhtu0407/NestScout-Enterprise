import { spawn, spawnSync } from 'node:child_process';
import { createStreamRedactor, redactText } from './nqh-redaction.mjs';

export const commandTimeoutMs = 60 * 60 * 1000;
export const probeTimeoutMs = 2 * 60 * 1000;
const outputLimit = 200000;

export const activeRun = { child: null, stop: null, cancelled: false };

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

const killGraceMs = 10000;

export function runCommand(command, { cwd, timeoutMs }) {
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
    const emit = (chunk, stream) => {
      if (settled) return;
      (stream === process.stderr ? sinks.err : sinks.out).push(chunk);
    };
    try {
      child = spawn(command, { cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
    } catch (error) {
      finish('FAIL', `could not start: ${error.message}`);
      return;
    }
    child.stdout.on('data', chunk => emit(chunk, process.stdout));
    child.stderr.on('data', chunk => emit(chunk, process.stderr));
    let stopReason = null;
    let forced;
    const stop = reason => {
      if (stopReason !== null) return;
      stopReason = reason;
      terminateTree(child);
      forced = setTimeout(() => {
        sinks.out.end();
        sinks.err.end();
        if (reason === 'cancelled') finish('NOT_RUN', 'cancelled by operator; the process tree did not close within the grace period', { exit_status: null, signal: null });
        else finish('FAIL', `timed out after ${timeoutMs} ms; the process tree did not close within the grace period`, { exit_status: null, signal: null });
      }, killGraceMs);
    };
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    activeRun.child = child;
    activeRun.stop = stop;
    child.once('error', error => {
      clearTimeout(timer);
      sinks.out.end();
      sinks.err.end();
      finish('FAIL', `could not start: ${error.message}`);
    });
    child.once('close', (status, signal) => {
      clearTimeout(timer);
      clearTimeout(forced);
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

export const interruptState = { requested: false };

export function installInterruptHandlers(target, cancel = cancelActiveCommands, state = interruptState) {
  let interrupts = 0;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    target.on(signal, () => {
      interrupts += 1;
      state.requested = true;
      cancel();
      if (interrupts > 1) target.exit(130);
    });
  }
}

export function cancelActiveCommands() {
  activeRun.cancelled = true;
  if (activeRun.stop) activeRun.stop('cancelled');
}
