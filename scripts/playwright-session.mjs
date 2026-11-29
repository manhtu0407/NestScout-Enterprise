import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { root } from './tool-path.mjs';
import { assertAppUrl, canarySecrets, playwrightCli, playwrightEnvironment, previewOrigin, sessionConfig, sessionName, verifyPreviewBackend } from './playwright-guard.mjs';

export const sessionDirectory = path.join(root, '.cache', 'playwright', 'sessions');
export const evidenceDirectory = path.join(root, '.cache', 'playwright', 'evidence');

const element = { positional: [1, 1] };
const none = { positional: [0, 0] };

export const interactionRules = Object.freeze({
  open: { positional: [1, 1], options: [/^--headed$/, /^--run=[0-9a-f-]{36}$/] },
  goto: { positional: [1, 1] },
  snapshot: { positional: [0, 1], options: [/^--depth=\d{1,2}$/] },
  find: { positional: [1, 1] },
  click: { positional: [1, 2] },
  dblclick: { positional: [1, 2] },
  fill: { positional: [2, 2], options: [/^--submit$/] },
  type: { positional: [1, 1], options: [/^--submit$/] },
  press: element,
  hover: element,
  select: { positional: [2, 2] },
  check: element,
  uncheck: element,
  screenshot: { positional: [0, 1], options: [/^--filename=[a-z0-9][a-z0-9-]{0,63}\.png$/, /^--full-page$/] },
  console: { positional: [0, 1] },
  requests: { positional: [0, 0], options: [/^--static$/] },
  'go-back': none,
  'go-forward': none,
  reload: none,
  resize: { positional: [2, 2] },
  mousewheel: { positional: [2, 2], signed: true },
  'dialog-accept': { positional: [0, 1] },
  'dialog-dismiss': none,
  close: none,
});

export function parseInteraction(args) {
  const [agent, task, role, command, ...rest] = args;
  const session = sessionName(agent, task, role);
  if (!Object.hasOwn(interactionRules, command ?? '')) {
    throw new Error(`Command is not authorized for NestScout browser sessions. Allowed: ${Object.keys(interactionRules).join(', ')}.`);
  }
  const rule = interactionRules[command];
  const isOption = value => value.startsWith('-') && !(rule.signed && /^-\d+$/.test(value));
  const options = rest.filter(isOption);
  const positional = rest.filter(value => !isOption(value));
  if (options.some(option => !(rule.options ?? []).some(pattern => pattern.test(option))) || new Set(options.map(option => option.split('=')[0])).size !== options.length) {
    throw new Error(`Unauthorized or repeated option for ${command}.`);
  }
  if (positional.length < rule.positional[0] || positional.length > rule.positional[1]) throw new Error(`Wrong number of arguments for ${command}.`);
  return { session, role, command, positional, options };
}

export function assertNoGlobalOverride(home = homedir()) {
  if (existsSync(path.join(home, '.playwright', 'cli.config.json'))) {
    throw new Error('A personal ~/.playwright/cli.config.json would merge into the guarded session; NestScout sessions fail closed while it exists.');
  }
}

function ownedDirectory(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (lstatSync(directory).isSymbolicLink() || realpathSync(directory) !== path.resolve(realpathSync(root), path.relative(root, directory))) {
    throw new Error('Browser session storage must be a real directory inside this worktree.');
  }
}

export function nativeRunner(args, cwd, env = playwrightEnvironment()) {
  return spawnSync(process.execPath, [playwrightCli, 'cli', ...args], { cwd, env, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
}

function report(result) {
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Playwright CLI exited with status ${result.status}.`);
}

function retire(directory, session) {
  const output = path.join(directory, 'output');
  if (existsSync(output)) {
    const evidence = path.join(evidenceDirectory, session);
    for (const file of readdirSync(output).filter(name => name.endsWith('.png'))) {
      ownedDirectory(evidence);
      renameSync(path.join(output, file), path.join(evidence, file));
    }
  }
  rmSync(directory, { recursive: true, force: true });
}

export async function runInteraction(args, { run = nativeRunner, verify = verifyPreviewBackend, secrets = canarySecrets, directory = sessionDirectory, home = homedir() } = {}) {
  const { session, role, command, positional, options } = parseInteraction(args);
  const folder = path.join(directory, session);
  const stateFile = path.join(folder, 'session.json');
  const invoke = rest => run([`-s=${session}`, ...rest], folder);
  if (command === 'open') {
    if (!/^\d+$/.test(positional[0])) throw new Error('Use: open <preview-port> [--run=<canary-run-id>] [--headed].');
    const port = Number(positional[0]);
    const origin = previewOrigin(port);
    assertNoGlobalOverride(home);
    if (existsSync(folder)) throw new Error(`Session ${session} already exists; close it before opening it again.`);
    const runOption = options.find(option => option.startsWith('--run='));
    const credentials = runOption ? secrets(runOption.slice('--run='.length), role) : undefined;
    await verify(port);
    ownedDirectory(directory);
    mkdirSync(folder, { mode: 0o700 });
    try {
      const config = path.join(folder, 'cli.config.json');
      writeFileSync(config, JSON.stringify(sessionConfig({ port, outputDir: path.join(folder, 'output'), secrets: credentials })), { flag: 'wx', mode: 0o600 });
      writeFileSync(stateFile, JSON.stringify({ port }), { flag: 'wx', mode: 0o600 });
      report(invoke(['open', `${origin}/`, `--config=${config}`, '--browser=chromium', ...options.filter(option => option === '--headed')]));
    } catch (error) {
      invoke(['close']);
      retire(folder, session);
      throw error;
    }
    return { session, command, port };
  }
  if (!existsSync(stateFile)) throw new Error(`Session ${session} is not open; use open <preview-port> first.`);
  const { port } = JSON.parse(readFileSync(stateFile, 'utf8'));
  previewOrigin(port);
  if (command === 'close') {
    try { report(invoke(['close'])); }
    finally { retire(folder, session); }
    return { session, command, port };
  }
  const forwarded = options.map(option => {
    if (!option.startsWith('--filename=')) return option;
    const evidence = path.join(evidenceDirectory, session);
    ownedDirectory(evidence);
    return `--filename=${path.join(evidence, option.slice('--filename='.length))}`;
  });
  const values = command === 'goto' ? [assertAppUrl(positional[0], port)] : positional;
  report(invoke([command, ...values, ...forwarded]));
  return { session, command, port };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await runInteraction(process.argv.slice(2));
  } catch (error) {
    console.error(`BLOCKED: ${error.message}`);
    process.exitCode = 1;
  }
}
