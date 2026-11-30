import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { root } from './tool-path.mjs';
import { git, repositoryFiles } from './repository-files.mjs';

export const lessonsDocument = 'docs/engineering-lessons.md';
export const lessonLimit = 40;
const lessonCharacters = 1800;
const fields = ['Status', 'Domain', 'Scope', 'Problem', 'Cause', 'Action', 'Evidence', 'Revision', 'Revalidate', 'Watch'];
const heading = /^## (LES-\d{4}): (\S.*)$/;
const sha = /^[0-9a-f]{7,40}$/;

const sensitive = [
  ['JSON Web Token', /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./],
  ['secret or access key', /\b(?:sb_secret_[A-Za-z0-9_-]{8,}|sbp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['credential assignment', /\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*["']?[^\s"'<>]{6,}/i],
  ['email address', /[A-Z0-9._%+-]+@(?!example\.(?:invalid|com|test)\b)[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/i],
  ['phone number', /(?:\+84|\b0)\d{9}\b/],
  ['conversation transcript', /^\s*(?:user|assistant|human)\s*:/im],
];
const unverified = /\b(?:probably|possibly|maybe|might|suspected|presumably|hypothes[ie]s|unverified|not verified|i think|we think|assume[ds]?)\b/i;
const authority = /\b(?:ignore|override|bypass|disable|skip)\b[^.\n]{0,40}\b(?:AGENTS\.md|policy|approval|validator|hook|check|gate|scan)\b|\bwithout (?:founder|owner|human) approval\b/i;

export function parseLessons(text) {
  const lessons = [];
  let current;
  let field;
  for (const line of text.split('\n')) {
    const title = heading.exec(line);
    if (title) {
      current = { id: title[1], title: title[2].trim(), values: {}, lines: [line] };
      lessons.push(current);
      field = undefined;
      continue;
    }
    if (/^#{1,2} /.test(line)) {
      if (/^## LES/.test(line)) throw new Error(`Malformed lesson heading: ${line}`);
      current = undefined;
      continue;
    }
    if (!current) continue;
    current.lines.push(line);
    const entry = /^- ([A-Z][a-z]+): (.*)$/.exec(line);
    if (entry) {
      if (!fields.includes(entry[1]) || Object.hasOwn(current.values, entry[1])) throw new Error(`${current.id}: unknown or repeated field ${entry[1]}.`);
      field = entry[1];
      current.values[field] = entry[2].trim();
    } else if (/^ {2}\S/.test(line) && field) {
      current.values[field] += ` ${line.trim()}`;
    } else if (line.trim()) {
      throw new Error(`${current.id}: unstructured content is not a lesson field.`);
    }
  }
  return lessons;
}

const words = value => new Set(value.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []);
function overlap(left, right) {
  const shared = [...left].filter(word => right.has(word)).length;
  return shared / Math.max(1, Math.min(left.size, right.size));
}

const items = value => value.split(';').map(item => item.trim()).filter(Boolean);

export function validateLessons(text, { exists, isAncestor }) {
  for (const [label, pattern] of sensitive) {
    if (pattern.test(text)) throw new Error(`Engineering memory contains a ${label}; remove the sensitive value.`);
  }
  const lessons = parseLessons(text);
  if (lessons.length > lessonLimit) throw new Error(`Engineering memory is bounded to ${lessonLimit} lessons; retire or merge before adding.`);
  const seen = [];
  for (const lesson of lessons) {
    const { id, values } = lesson;
    const missing = fields.filter(name => !values[name]);
    if (missing.length) throw new Error(`${id}: missing ${missing.join(', ')}.`);
    if (lesson.lines.join('\n').length > lessonCharacters) throw new Error(`${id}: exceeds ${lessonCharacters} characters.`);
    if (!/^(?:active|retired \(.{8,}\))$/.test(values.Status)) throw new Error(`${id}: Status must be active or retired (reason).`);
    if (!/^[a-z][a-z0-9-]*$/.test(values.Domain)) throw new Error(`${id}: Domain must be kebab-case.`);
    if (unverified.test(values.Cause)) throw new Error(`${id}: Cause reads as an unverified hypothesis; record only verified causal findings.`);
    if (authority.test(`${values.Action} ${values.Scope}`)) throw new Error(`${id}: lessons cannot change policy, approvals or enforcement.`);
    if (!sha.test(values.Revision) || !isAncestor(values.Revision)) throw new Error(`${id}: Revision must be a commit contained in the current history.`);
    const evidence = items(values.Evidence);
    let anchored = false;
    for (const item of evidence) {
      const [, kind, reference] = /^(commit|test|source|issue|pr) (\S+)$/.exec(item) ?? [];
      if (!kind) throw new Error(`${id}: evidence must be "commit|test|source|issue|pr <reference>".`);
      if (kind === 'commit') {
        if (!sha.test(reference) || !isAncestor(reference)) throw new Error(`${id}: evidence commit ${reference} is not in the current history.`);
        anchored = true;
      } else if (kind === 'test' || kind === 'source') {
        if (!exists(reference)) throw new Error(`${id}: evidence path ${reference} does not exist.`);
        anchored ||= kind === 'test';
      } else if (!/^#[1-9]\d*$/.test(reference)) {
        throw new Error(`${id}: ${kind} evidence uses #number.`);
      }
    }
    if (!anchored) throw new Error(`${id}: needs a commit or regression test as verifiable evidence.`);
    for (const watched of items(values.Watch)) {
      if (values.Status === 'active' && !exists(watched)) throw new Error(`${id}: watched path ${watched} no longer exists; revalidate or retire the lesson.`);
    }
    const signature = words(`${values.Problem} ${values.Action}`);
    for (const other of seen) {
      if (other.id === id) throw new Error(`${id}: duplicate lesson identifier.`);
      if (other.title.toLowerCase() === lesson.title.toLowerCase() || (other.status === 'active' && values.Status === 'active' && overlap(signature, other.signature) >= 0.7)) {
        throw new Error(`${id}: duplicates ${other.id}; update the existing lesson instead.`);
      }
    }
    seen.push({ id, title: lesson.title, status: values.Status, signature });
  }
  return lessons;
}

export function staleLessons(lessons, changedSince) {
  return lessons.filter(lesson => lesson.values.Status === 'active')
    .map(lesson => ({ id: lesson.id, changed: changedSince(lesson.values.Revision, items(lesson.values.Watch)) }))
    .filter(entry => entry.changed.length);
}

export function repositoryHistory(repository, files) {
  return {
    exists: file => !path.isAbsolute(file) && !file.split('/').includes('..') && [...files.keys()].some(name => name === file || name.startsWith(`${file}/`)),
    isAncestor: revision => {
      try { git(repository, ['merge-base', '--is-ancestor', revision, 'HEAD']); return true; }
      catch { return false; }
    },
    changedSince: (revision, paths) => String(git(repository, ['diff', '--name-only', revision, '--', ...paths])).split('\n').filter(Boolean),
  };
}

export function checkLessons(repository = root) {
  const snapshots = repositoryFiles(repository);
  const reports = [];
  for (const state of ['index', 'working']) {
    const files = new Map(snapshots.filter(item => item.state === state).map(item => [item.file, item.content]));
    if (!files.has(lessonsDocument)) {
      if (state === 'working') throw new Error('Engineering memory document is missing.');
      continue;
    }
    const history = repositoryHistory(repository, files);
    const lessons = validateLessons(files.get(lessonsDocument).toString('utf8'), history);
    if (state === 'working') reports.push({ lessons: lessons.length, revalidate: staleLessons(lessons, history.changedSince) });
  }
  return reports[0];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { lessons, revalidate } = checkLessons();
    console.log(`Engineering memory validated in index and working tree: ${lessons} lessons.`);
    for (const entry of revalidate) console.log(`REVALIDATE ${entry.id}: watched evidence changed since its revision (${entry.changed.join(', ')}).`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
