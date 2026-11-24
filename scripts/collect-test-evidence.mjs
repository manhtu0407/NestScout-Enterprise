import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localEnvironment, localRuntime, redactDiagnostic, safeDiagnostic } from './supabase-local.mjs';
import { gitEnvironment } from './git-environment.mjs';
import { root } from './tool-path.mjs';

export function testCounts(output) {
  const value = label => {
    const match = output.match(new RegExp(`(?:^|\\n)\\s*ℹ\\s+${label}\\s+(\\d+)\\s*(?:\\n|$)`, 'u'));
    return match ? Number(match[1]) : null;
  };
  return { tests: value('tests'), passed: value('pass'), failed: value('fail'), skipped: value('skipped') };
}

export function testEnvironment(source) {
  return Object.fromEntries(Object.entries(localEnvironment(source)).filter(([name]) => !/(?:TOKEN|SECRET|PASSWORD|KEY)$/iu.test(name)));
}

export function collectLocalTests(file) {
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
  const args = ['scripts/run-tests.mjs', 'scripts/supabase-local.test.mjs', 'scripts/kael-edge.test.mjs'];
  const started = new Date().toISOString();
  const env = testEnvironment(process.env);
  const result = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  const finished = new Date().toISOString();
  if (runtime.verify().id !== identity.id || git(['rev-parse', 'HEAD']) !== commit || git(['rev-parse', 'HEAD^{tree}']) !== tree || git(['status', '--porcelain'])) {
    throw new Error('Candidate or local stack changed during verification.');
  }
  const output = redactDiagnostic(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
  const counts = testCounts(output);
  const passed = result.status === 0 && !result.error && counts.tests !== null && counts.tests > 0
    && counts.passed === counts.tests && counts.failed === 0 && counts.skipped === 0;
  const record = { kind: 'automated', commit, tree, environment: 'local', deployment: identity.id, status: passed ? 'PASS' : 'FAIL',
    command: 'node scripts/run-tests.mjs scripts/supabase-local.test.mjs scripts/kael-edge.test.mjs', started, finished,
    exitCode: result.status, counts, output };
  const content = JSON.stringify(record, null, 2) + '\n';
  writeFileSync(path.join(parent, path.basename(file)), content, { flag: 'wx', mode: 0o600 });
  return { status: record.status, sha256: createHash('sha256').update(content).digest('hex'), file };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('Provide an absolute output path.');
    const result = collectLocalTests(process.argv[2]);
    console.log(JSON.stringify(result));
    if (result.status !== 'PASS') process.exitCode = 1;
  } catch (error) { console.error(`BLOCKED: ${safeDiagnostic(error)}`); process.exitCode = 1; }
}
