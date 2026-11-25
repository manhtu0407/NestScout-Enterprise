import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localEnvironment, localRuntime, redactDiagnostic, safeDiagnostic, requireLocal } from './supabase-local.mjs';
import { gitEnvironment } from './git-environment.mjs';
import { root } from './tool-path.mjs';
import { stripVTControlCharacters } from 'node:util';
import os from 'node:os';

export function testCounts(output) {
  const text = stripVTControlCharacters(output).replaceAll('\r\n', '\n');
  const counts = { tests: 0, passed: 0, failed: 0, skipped: 0 };
  let summaries = 0;
  for (const block of text.split(/(?=^ℹ tests )/mu).filter(value => value.startsWith('ℹ tests '))) {
    for (const [key, label] of Object.entries({ tests: 'tests', passed: 'pass', failed: 'fail', skipped: 'skipped' })) {
      const match = block.match(new RegExp(`^ℹ ${label} (\\d+)\\s*$`, 'mu'));
      if (!match) return { tests: null, passed: null, failed: null, skipped: null };
      counts[key] += Number(match[1]);
    }
    summaries++;
  }
  for (const match of text.matchAll(/^Tests:\s+(.+)$/gmu)) {
    const values = Object.fromEntries([...match[1].matchAll(/(\d+)\s+(passed|failed|skipped|total)/gu)].map(value => [value[2], Number(value[1])]));
    if (!Number.isInteger(values.total)) continue;
    counts.tests += values.total;
    counts.passed += values.passed ?? 0;
    counts.failed += values.failed ?? 0;
    counts.skipped += values.skipped ?? 0;
    summaries++;
  }
  for (const match of text.matchAll(/^Files=\d+, Tests=(\d+),/gmu)) {
    const tests = Number(match[1]);
    counts.tests += tests;
    if (/^Result: PASS$/mu.test(text)) counts.passed += tests;
    else counts.failed += tests;
    summaries++;
  }
  return summaries ? counts : { tests: null, passed: null, failed: null, skipped: null };
}

export function testEnvironment(source) {
  return Object.fromEntries(Object.entries(localEnvironment(source)).filter(([name]) => !/(?:TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY$)|^EXPO_PUBLIC_|^(?:NODE_OPTIONS|npm_config_node_options)$/iu.test(name)));
}

export const automatedSuites = Object.freeze({
  repository: ['check', 'verify:negative'],
  database: ['db:history', 'db:test', 'db:mcp:test', 'db:lint', 'db:drift', 'db:types:check'],
});

export function collectLocalTests(file, suite = 'mandatory') {
  if (!['mandatory', ...Object.keys(automatedSuites)].includes(suite)) throw new Error('Use mandatory, repository or database evidence collection.');
  if (!path.isAbsolute(file)) throw new Error('Evidence destination must be absolute.');
  const parent = realpathSync(path.dirname(file));
  const relative = path.relative(realpathSync(root), parent);
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('Evidence must be outside the worktree.');
  }
  const git = args => execFileSync('git', args, { cwd: root, env: gitEnvironment(), encoding: 'utf8' }).trim();
  if (realpathSync(git(['rev-parse', '--show-toplevel'])) !== realpathSync(root)) throw new Error('Git root mismatch.');
  if (git(['status', '--porcelain'])) throw new Error('Candidate worktree must be clean.');
  const commit = git(['rev-parse', 'HEAD']);
  const tree = git(['rev-parse', 'HEAD^{tree}']);
  const runtime = localRuntime();
  const identity = runtime.verify();
  const started = new Date().toISOString();
  const env = { ...testEnvironment(process.env), CI: '1' };
  const npm = process.platform === 'win32' ? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
    : path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js');
  const commands = suite === 'mandatory' ? Object.values(automatedSuites).flat() : automatedSuites[suite];
  const executions = [];
  for (const command of commands) {
    const begin = new Date().toISOString();
    const result = spawnSync(process.execPath, [npm, 'run', command], { cwd: root, env, encoding: 'utf8', timeout: 2700000, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
    let output = redactDiagnostic(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
    for (const home of [os.homedir(), os.homedir().replaceAll('\\', '/'), encodeURI(os.homedir().replaceAll('\\', '/'))]) output = output.replaceAll(home, '[user-home]');
    const counts = testCounts(output);
    const countsRequired = ['check', 'verify:negative', 'db:test', 'db:mcp:test'].includes(command);
    const passed = result.status === 0 && !result.error && (!countsRequired || counts.tests > 0 && counts.passed === counts.tests && counts.failed === 0 && counts.skipped === 0);
    executions.push({ command: `npm run ${command}`, started: begin, finished: new Date().toISOString(), exitCode: result.status,
      status: passed ? 'PASS' : 'FAIL', countsRequired, counts, output });
    if (!passed) break;
    if (runtime.verify().id !== identity.id || git(['rev-parse', 'HEAD']) !== commit || git(['status', '--porcelain'])) requireLocal(false, 'Candidate or local stack changed during execution; no acceptance result emitted.');
  }
  const finished = new Date().toISOString();
  if (runtime.verify().id !== identity.id || git(['rev-parse', 'HEAD']) !== commit || git(['rev-parse', 'HEAD^{tree}']) !== tree || git(['status', '--porcelain'])) {
    requireLocal(false, 'Candidate or local stack changed during verification; no acceptance result emitted.');
  }
  const counts = executions.reduce((sum, execution) => Object.fromEntries(Object.keys(sum).map(key => [key, sum[key] + (execution.counts[key] ?? 0)])), { tests: 0, passed: 0, failed: 0, skipped: 0 });
  const passed = executions.length === commands.length && executions.every(execution => execution.status === 'PASS');
  const record = { kind: 'automated', commit, tree, environment: 'local', deployment: identity.id, status: passed ? 'PASS' : 'FAIL',
    command: commands.map(command => `npm run ${command}`).join(' && '), suite, executions, started, finished,
    exitCode: passed ? 0 : executions.at(-1)?.exitCode ?? 1, counts, provenance: 'captured child-process output; independent review required' };
  const content = JSON.stringify(record, null, 2) + '\n';
  writeFileSync(path.join(parent, path.basename(file)), content, { flag: 'wx', mode: 0o600 });
  return { status: record.status, sha256: createHash('sha256').update(content).digest('hex'), file };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length < 3 || process.argv.length > 4) throw new Error('Provide an absolute output path and optional suite.');
    const result = collectLocalTests(process.argv[2], process.argv[3]);
    console.log(JSON.stringify(result));
    if (result.status !== 'PASS') process.exitCode = 1;
  } catch (error) { console.error(`BLOCKED: ${safeDiagnostic(error)}`); process.exitCode = 1; }
}
