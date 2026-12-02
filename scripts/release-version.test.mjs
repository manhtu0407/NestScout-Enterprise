import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { git } from './repository-files.mjs';
import { bumpFrom, historyModule, nextVersion, notesFrom, parseHistoryModule, planRelease, readCommits } from './release-version.mjs';

test('the release history module round-trips and rejects any other shape', () => {
  const history = { releases: [{ version: '0.1.0', date: '2026-11-30', commit: 'b'.repeat(40), notes: [{ kind: 'fix', text: 'A' }] }] };
  assert.deepEqual(parseHistoryModule(historyModule(history)), history);
  assert.throws(() => parseHistoryModule('export const other = {};\n'), /unexpected shape/);
});

const TRAILER_MINOR = '\n\nRelease-Bump: minor';
const TRAILER_MAJOR = '\n\nRelease-Bump: major';
const TRAILER_HUGE = '\n\nRelease-Bump: huge';
const commit = message => ({ sha: 'a'.repeat(40), message });
const baseline = { releases: [{ version: '0.1.0', date: '2026-11-30', commit: 'b'.repeat(40), notes: [] }] };

test('only feat and fix commits become notes, with PR numbers and prefixes removed', () => {
  assert.deepEqual(notesFrom([
    commit('feat(mobile): show web source chips (#210)'),
    commit('fix: keep the slide-to-confirm thumb under the finger'),
    commit('chore(governance): enforce Language Policy V2 (#209)'),
    commit('docs: explain releases'),
    commit('test: cover slider'),
  ]), [
    { kind: 'feature', text: 'Show web source chips' },
    { kind: 'fix', text: 'Keep the slide-to-confirm thumb under the finger' },
  ]);
});

test('Release-Note trailers replace the title, can be repeated, and none skips the commit', () => {
  assert.deepEqual(notesFrom([
    commit('feat(mobile): refine appearance (#208)\n\nBody text.\n\nRelease-Note: Giao diện sáng và tối mượt hơn\nRelease-Note: Thanh cuộn được ẩn'),
    commit('fix: internal retry tuning\n\nRelease-Note: none'),
    commit('fix(mobile): same change again\n\nRelease-Note: Giao diện sáng và tối mượt hơn'),
  ]), [
    { kind: 'feature', text: 'Giao diện sáng và tối mượt hơn' },
    { kind: 'feature', text: 'Thanh cuộn được ẩn' },
  ]);
});

test('every release raises the patch number unless a commit asks for a larger bump', () => {
  assert.equal(nextVersion('0.2.239'), '0.2.240');
  assert.equal(nextVersion('0.2.239', 'minor'), '0.3.0');
  assert.equal(nextVersion('0.2.239', 'major'), '1.0.0');
  assert.throws(() => nextVersion('0.1'), /MAJOR\.MINOR\.PATCH/);
  assert.equal(bumpFrom([commit('feat: new card')]), 'patch');
  assert.equal(bumpFrom([commit('fix: a'), commit('feat: b' + TRAILER_MINOR)]), 'minor');
  assert.equal(bumpFrom([commit('feat: b' + TRAILER_MINOR), commit('feat: c' + TRAILER_MAJOR)]), 'major');
  assert.equal(bumpFrom([commit('feat: b' + TRAILER_HUGE)]), 'patch');
  assert.equal(bumpFrom([commit('chore: tooling' + TRAILER_MAJOR), commit('fix: a')]), 'patch');
  assert.equal(bumpFrom([commit('docs: guide' + TRAILER_MINOR)]), 'patch');
});

test('a release is planned only from user-facing commits and only when app.json matches the history', () => {
  const head = 'c'.repeat(40);
  assert.equal(planRelease({ history: baseline, version: '0.1.0', commits: [commit('chore: tidy')], head, date: '2026-12-01' }), null);
  const plan = planRelease({ history: baseline, version: '0.1.0', commits: [commit('fix: smoother swipe')], head, date: '2026-12-01' });
  const large = planRelease({ history: baseline, version: '0.1.0', commits: [commit('feat: redesign' + TRAILER_MINOR)], head, date: '2026-12-01' });
  assert.equal(large.release.version, '0.2.0');
  assert.deepEqual(plan.release, { version: '0.1.1', date: '2026-12-01', commit: head, notes: [{ kind: 'fix', text: 'Smoother swipe' }] });
  assert.deepEqual(plan.history.releases.map(release => release.version), ['0.1.1', '0.1.0']);
  assert.throws(() => planRelease({ history: baseline, version: '0.3.0', commits: [], head, date: '2026-12-01' }), /does not match/);
  assert.throws(() => planRelease({ history: { releases: [] }, version: '0.1.0', commits: [], head, date: '2026-12-01' }), /baseline/);
});

test('commits are read from the recorded release commit to HEAD in order, without merges', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nestscout-release-version-'));
  try {
    const run = args => git(directory, args);
    run(['init', '--quiet', '--initial-branch=main']);
    run(['config', 'user.name', 'Release Test']);
    run(['config', 'user.email', 'release@example.invalid']);
    run(['config', 'commit.gpgsign', 'false']);
    const save = (file, message) => {
      writeFileSync(path.join(directory, file), file);
      run(['add', file]);
      run(['commit', '--quiet', '-m', message]);
    };
    save('a.txt', 'chore: baseline');
    const base = run(['rev-parse', 'HEAD']).trim();
    save('b.txt', 'feat: first feature');
    save('c.txt', 'fix: first fix\n\nRelease-Note: Sửa lỗi vuốt');
    const commits = readCommits(directory, base);
    assert.deepEqual(commits.map(item => item.message.split('\n')[0]), ['feat: first feature', 'fix: first fix']);
    assert.deepEqual(notesFrom(commits), [{ kind: 'feature', text: 'First feature' }, { kind: 'fix', text: 'Sửa lỗi vuốt' }]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
