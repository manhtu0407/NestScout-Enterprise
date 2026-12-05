import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { git } from './repository-files.mjs';
import { root } from './tool-path.mjs';

export const appConfigPath = path.join(root, 'apps', 'mobile', 'app.json');
export const historyPath = path.join(root, 'apps', 'mobile', 'src', 'features', 'horizon', 'release-history.ts');
const historyPrefix = 'export const releaseHistoryData: unknown = ';

export function parseHistoryModule(text) {
  const body = text.trimEnd();
  if (!body.startsWith(historyPrefix) || !body.endsWith(';')) throw new Error('Release history module has an unexpected shape.');
  return JSON.parse(body.slice(historyPrefix.length, -1));
}

export function historyModule(history) {
  return `${historyPrefix}${JSON.stringify(history, null, 2)};\n`;
}

const title = /^(feat|fix)(?:\([a-z0-9-]+\))?!?: .+$/;
const trailer = /^Release-Note:[ \t]*(.*)$/gim;
const bumpTrailer = /^Release-Bump:[ \t]*(minor|major)[ \t]*$/gim;
const semver =/^(\d+)\.(\d+)\.(\d+)$/;
const noteLimit = 120;
const vietnameseDiacritic = /[àáâãèéêìíòóôõùúýăđĩũơư\u1ea0-\u1ef9]/iu;

export function readCommits(repository, base) {
  const log = git(repository, ['log', '--no-merges', '--reverse', '--format=%H%x1f%B%x1e', `${base}..HEAD`]);
  return log.split('\x1e').map(entry => entry.trim()).filter(Boolean).map(entry => {
    const [sha, message = ''] = entry.split('\x1f');
    return { sha: sha.trim(), message: message.trim() };
  });
}

function sentence(text) {
  const normalized = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!vietnameseDiacritic.test(normalized)) throw new Error('Write each Release-Note in Vietnamese with diacritics.');
  if (Array.from(normalized).length > noteLimit) throw new Error(`Keep each Release-Note to ${noteLimit} characters or fewer.`);
  return normalized.charAt(0).toLocaleUpperCase('vi') + normalized.slice(1);
}

export function summarizeReleaseChanges(commits) {
  const notes = [];
  const seen = new Set();
  let hasChanges = false;
  for (const { message } of commits) {
    const [subject = '', ...body] = message.split(/\r?\n/);
    const match = title.exec(subject.trim());
    if (!match) continue;
    const kind = match[1] === 'feat' ? 'feature' : 'fix';
    const written = [...body.join('\n').matchAll(trailer)].map(found => found[1].trim()).filter(Boolean);
    if (written.some(text => text.toLowerCase() === 'none')) continue;
    hasChanges = true;
    for (const text of written) {
      const note = sentence(text);
      if (seen.has(note)) continue;
      seen.add(note);
      notes.push({ kind, text: note });
    }
  }
  return { hasChanges, notes };
}

export function bumpFrom(commits) {
  const levels = commits
    .filter(({ message }) => title.test(message.split(/\r?\n/, 1)[0].trim()))
    .flatMap(({ message }) => [...message.matchAll(bumpTrailer)].map(found => found[1].toLowerCase()));
  if (levels.includes('major')) return 'major';
  return levels.includes('minor') ? 'minor' : 'patch';
}

export function nextVersion(current, level = 'patch') {
  const parts = semver.exec(current);
  if (!parts) throw new Error(`Current version ${current} is not MAJOR.MINOR.PATCH.`);
  const [major, minor, patch] = parts.slice(1).map(Number);
  if (level === 'major') return `${major + 1}.0.0`;
  if (level === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function planRelease({ history, version, commits, head, date }) {
  const latest = history.releases[0];
  if (!latest) throw new Error('Release history needs a baseline entry.');
  if (latest.version !== version) throw new Error(`app.json version ${version} does not match the latest release ${latest.version}.`);
  const { hasChanges, notes } = summarizeReleaseChanges(commits);
  if (!hasChanges) return null;
  if (notes.length === 0) throw new Error('Add a short Vietnamese Release-Note to a release commit. Use Release-Note: none for commits that should not trigger a release.');
  const release = { version: nextVersion(version, bumpFrom(commits)), date, commit: head, notes };
  return { release, history: { releases: [release, ...history.releases] } };
}

export function releaseVersion({ repository = root, dryRun = false, date = new Date().toISOString().slice(0, 10) } = {}) {
  const history = parseHistoryModule(readFileSync(historyPath, 'utf8'));
  const config = JSON.parse(readFileSync(appConfigPath, 'utf8'));
  const base = history.releases[0]?.commit;
  if (!base) throw new Error('Release history needs a baseline commit.');
  const head = git(repository, ['rev-parse', 'HEAD']).trim();
  const plan = planRelease({ history, version: config.expo.version, commits: readCommits(repository, base), head, date });
  if (plan === null || dryRun) return plan;
  config.expo.version = plan.release.version;
  writeFileSync(appConfigPath, `${JSON.stringify(config, null, 2)}\n`);
  writeFileSync(historyPath, historyModule(plan.history));
  return plan;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const plan = releaseVersion({ dryRun: process.argv.includes('--dry-run') });
    if (plan === null) console.log('No eligible feat or fix commits since the last release; version unchanged.');
    else console.log(JSON.stringify(plan.release, null, 2));
  } catch (error) {
    console.error(`BLOCKED: ${error.message}`);
    process.exitCode = 1;
  }
}
