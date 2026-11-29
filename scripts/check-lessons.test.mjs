import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkLessons, lessonLimit, staleLessons, validateLessons } from './check-lessons.mjs';
import { git } from './repository-files.mjs';

const revision = 'a'.repeat(40);
const history = { exists: file => ['src/queue.mjs', 'tests/queue.test.mjs'].includes(file), isAncestor: value => value === revision };

const base = {
  Status: 'active',
  Domain: 'queue',
  Scope: 'Synthetic fixture queue consumers.',
  Problem: 'A synthetic consumer processed one message twice.',
  Cause: 'The fixture acknowledged before it persisted the result.',
  Action: 'Persist the result first and then acknowledge the message.',
  Evidence: `commit ${revision}; test tests/queue.test.mjs`,
  Revision: revision,
  Revalidate: 'When the fixture consumer changes.',
  Watch: 'src/queue.mjs',
};

function lesson(changes = {}, id = 'LES-9001', title = 'Synthetic duplicate delivery') {
  const values = { ...base, ...changes };
  return [`## ${id}: ${title}`, '', ...Object.entries(values).filter(([, value]) => value !== undefined).map(([key, value]) => `- ${key}: ${value}`), ''].join('\n');
}

const document = (...lessons) => `# Fixture lessons\n\nIntroduction.\n\n${lessons.join('\n')}`;
const rejects = (changes, pattern) => assert.throws(() => validateLessons(document(lesson(changes)), history), pattern);

test('an evidence-backed lesson validates with wrapped lines and an empty document is valid', () => {
  const wrapped = lesson().replace('persisted the result.', 'persisted\n  the result.');
  const [parsed] = validateLessons(document(wrapped), history);
  assert.equal(parsed.values.Cause, base.Cause);
  assert.deepEqual(validateLessons(document(), history), []);
});

test('incomplete, unstructured and unanchored lessons are rejected', () => {
  rejects({ Cause: undefined }, /missing Cause/);
  rejects({ Status: 'done' }, /Status/);
  rejects({ Status: 'retired (no)' }, /Status/);
  rejects({ Domain: 'Queue Domain' }, /kebab-case/);
  rejects({ Evidence: 'issue #12' }, /commit or regression test/);
  rejects({ Evidence: 'source src/queue.mjs' }, /commit or regression test/);
  rejects({ Evidence: 'I saw it happen' }, /evidence must be/);
  rejects({ Evidence: `commit ${'b'.repeat(40)}` }, /not in the current history/);
  rejects({ Evidence: 'test tests/invented.test.mjs' }, /does not exist/);
  rejects({ Revision: 'b'.repeat(40) }, /Revision/);
  assert.throws(() => validateLessons(document(`${lesson()}\nfree text\n`), history), /unstructured/);
  assert.throws(() => validateLessons(document(`${lesson()}- Extra: value\n`), history), /unknown or repeated field/);
  assert.throws(() => validateLessons(document('## LES-1: Short identifier\n'), history), /Malformed lesson heading/);
});

test('unverified causes, policy changes and sensitive values are rejected without echoing them', () => {
  rejects({ Cause: 'The consumer probably acknowledged too early.' }, /unverified hypothesis/);
  rejects({ Action: 'Skip the approval and publish the fix.' }, /policy, approvals or enforcement/);
  rejects({ Action: 'Deploy the fix without founder approval.' }, /policy, approvals or enforcement/);
  const synthetic = {
    'JSON Web Token': ['eyJ', 'abcdefgh12.', 'abcdefgh12.', 'sig'].join(''),
    'secret or access key': ['sb', 'secret', 'fixturefixture'].join('_'),
    'private key': ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
    'credential assignment': ['pass', 'word=', 'fixture-value'].join(''),
    'email address': ['someone', 'mail.invalid-host.com'].join('@'),
    'phone number': ['09', '12345678'].join(''),
    'conversation transcript': '\nuser: please remember this',
  };
  for (const [label, value] of Object.entries(synthetic)) {
    assert.throws(() => validateLessons(document(lesson({ Problem: `Observed ${value}` })), history),
      error => error.message.includes(label) && !error.message.includes(value));
  }
  assert.equal(validateLessons(document(lesson({ Problem: 'The account owner@example.invalid saw two receipts.' })), history).length, 1);
});

test('duplicate identifiers, titles and near-identical findings are rejected while distinct ones pass', () => {
  const second = changes => document(lesson(), lesson(changes.values ?? {}, changes.id ?? 'LES-9002', changes.title ?? 'Another title'));
  assert.throws(() => validateLessons(second({ id: 'LES-9001' }), history), /duplicate lesson identifier/);
  assert.throws(() => validateLessons(second({ title: 'synthetic DUPLICATE delivery' }), history), /duplicates LES-9001/);
  assert.throws(() => validateLessons(second({}), history), /duplicates LES-9001/);
  const distinct = { values: { Problem: 'Fixture pagination dropped the final page.', Action: 'Compare cursors instead of counting rows.' } };
  assert.equal(validateLessons(second(distinct), history).length, 2);
});

test('size and count stay bounded', () => {
  rejects({ Action: 'x'.repeat(1900) }, /exceeds/);
  const many = Array.from({ length: lessonLimit + 1 }, (_, index) => lesson({ Problem: `unique${index} alpha${index}`, Action: `bravo${index} charlie${index}` }, `LES-${String(8000 + index)}`, `Title ${index}`));
  assert.throws(() => validateLessons(document(...many), history), /bounded/);
});

test('outdated evidence is reported, vanished watch paths fail and retired lessons stay readable', () => {
  const lessons = validateLessons(document(lesson()), history);
  assert.deepEqual(staleLessons(lessons, () => ['src/queue.mjs']), [{ id: 'LES-9001', changed: ['src/queue.mjs'] }]);
  assert.deepEqual(staleLessons(lessons, () => []), []);
  rejects({ Watch: 'src/removed.mjs' }, /revalidate or retire/);
  const retired = validateLessons(document(lesson({ Status: 'retired (consumer was removed)', Watch: 'src/removed.mjs' })), history);
  assert.deepEqual(staleLessons(retired, () => ['src/removed.mjs']), []);
});

test('the checker validates index and working copies and flags changes after the lesson revision', () => {
  const repository = mkdtempSync(path.join(tmpdir(), 'nestscout-lessons-'));
  const write = (file, content) => {
    mkdirSync(path.dirname(path.join(repository, file)), { recursive: true });
    writeFileSync(path.join(repository, file), content);
  };
  const commit = message => git(repository, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--no-verify', '-m', message]);
  try {
    git(repository, ['init', '--quiet']);
    write('src/queue.mjs', 'export const queue = 1;\n');
    write('tests/queue.test.mjs', 'export const covered = true;\n');
    git(repository, ['add', '--', 'src/queue.mjs', 'tests/queue.test.mjs']);
    commit('fixture base');
    const head = String(git(repository, ['rev-parse', 'HEAD'])).trim();
    const valid = document(lesson({ Evidence: `commit ${head}; test tests/queue.test.mjs`, Revision: head }));
    write('docs/engineering-lessons.md', valid);
    git(repository, ['add', '--', 'docs/engineering-lessons.md']);
    assert.deepEqual(checkLessons(repository), { lessons: 1, revalidate: [] });
    write('src/queue.mjs', 'export const queue = 2;\n');
    assert.deepEqual(checkLessons(repository).revalidate, [{ id: 'LES-9001', changed: ['src/queue.mjs'] }]);
    write('docs/engineering-lessons.md', valid.replace(base.Cause, 'The cause is probably timing.'));
    git(repository, ['add', '--', 'docs/engineering-lessons.md']);
    write('docs/engineering-lessons.md', valid);
    assert.throws(() => checkLessons(repository), /unverified hypothesis/);
    git(repository, ['add', '--', 'docs/engineering-lessons.md']);
    rmSync(path.join(repository, 'docs', 'engineering-lessons.md'));
    assert.throws(() => checkLessons(repository), /missing/);
  } finally {
    assert.equal(path.dirname(realpathSync(repository)), realpathSync(tmpdir()));
    assert.ok(!lstatSync(repository).isSymbolicLink());
    rmSync(repository, { recursive: true, force: true });
  }
});
