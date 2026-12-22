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
const noteLimit = 60;
const notesPerMessage = 3;
const openers = [['Thêm ', 'feature'], ['Sửa lỗi ', 'fix'], ['Cải thiện ', 'fix']];
const internalTerm = /(?<![\p{L}\p{N}])(api|backend|build|canary|ci|composer|database|edge|frontend|glass|hermes|intl|native|production|rls|rust|server|sidebar|supabase|testflight|typescript|bằng chứng phát hành|dữ liệu thật|nội bộ)(?![\p{L}\p{N}])/iu;

export function readCommits(repository, base) {
  const log = git(repository, ['log', '--no-merges', '--reverse', '--format=%H%x1f%B%x1e', `${base}..HEAD`]);
  return log.split('\x1e').map(entry => entry.trim()).filter(Boolean).map(entry => {
    const [sha, message = ''] = entry.split('\x1f');
    return { sha: sha.trim(), message: message.trim() };
  });
}

function writtenNotes(message) {
  return [...message.matchAll(trailer)].map(found => found[1].trim()).filter(Boolean);
}

const describesChange = text => text.toLowerCase() !== 'none';

export function releaseNote(text) {
  const plain = text.normalize('NFC').replace(/\s+/g, ' ').trim().replace(/[ .]+$/, '');
  const sentence = plain.charAt(0).toLocaleUpperCase('vi') + plain.slice(1);
  const reject = reason => { throw new Error(`${reason} Rewrite "${sentence}" or use Release-Note: none.`); };
  const opener = openers.find(([start]) => sentence.startsWith(start));
  if (!opener) reject('Start a Release-Note with "Thêm" (something new), "Sửa lỗi" or "Cải thiện".');
  if (Array.from(sentence).length > noteLimit) reject(`Keep each Release-Note to ${noteLimit} characters or fewer.`);
  if (/[;()]/.test(sentence)) reject('Say one thing per Release-Note, without ";" or brackets.');
  const internal = internalTerm.exec(sentence);
  if (internal) reject(`A Release-Note is for app users, so it cannot say "${internal[1]}".`);
  return { kind: opener[1], text: sentence };
}

export function checkReleaseNotes(message) {
  const notes = new Set(writtenNotes(message).filter(describesChange).map(text => releaseNote(text).text));
  if (notes.size > notesPerMessage) throw new Error(`Keep at most ${notesPerMessage} Release-Note lines in one message.`);
}

export function summarizeReleaseChanges(commits) {
  const notes = [];
  const rejected = [];
  const seen = new Set();
  let hasChanges = false;
  for (const { sha, message } of commits) {
    const [subject = '', ...body] = message.split(/\r?\n/);
    if (!title.test(subject.trim())) continue;
    const written = writtenNotes(body.join('\n'));
    const described = written.filter(describesChange);
    if (written.length > 0 && described.length === 0) continue;
    hasChanges = true;
    for (const text of described) {
      try {
        const note = releaseNote(text);
        if (seen.has(note.text)) continue;
        seen.add(note.text);
        notes.push(note);
      } catch (error) {
        rejected.push(`${sha}: ${error.message}`);
      }
    }
  }
  return { hasChanges, notes, rejected };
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
  const { hasChanges, notes, rejected } = summarizeReleaseChanges(commits);
  if (!hasChanges) return null;
  if (notes.length === 0) throw new Error(['Add a short Vietnamese Release-Note to a release commit. Use Release-Note: none for commits that should not trigger a release.', ...rejected].join('\n'));
  const declared = bumpFrom(commits);
  const level = declared === 'patch' && notes.some(note => note.kind === 'feature') ? 'minor' : declared;
  const release = { version: nextVersion(version, level), date, commit: head, notes };
  return { release, rejected, history: { releases: [release, ...history.releases] } };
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
    else {
      for (const reason of plan.rejected) console.log(`::warning::Release-Note not published. ${reason}`);
      console.log(JSON.stringify(plan.release, null, 2));
    }
  } catch (error) {
    console.error(`BLOCKED: ${error.message}`);
    process.exitCode = 1;
  }
}
