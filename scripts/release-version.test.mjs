import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { git } from './repository-files.mjs';
import { bumpFrom, historyModule, nextVersion, parseHistoryModule, planRelease, readCommits, summarizeReleaseChanges } from './release-version.mjs';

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

test('only explicit notes from feat and fix commits appear in the history', () => {
  assert.deepEqual(summarizeReleaseChanges([
    commit('feat(mobile): show web source chips (#210)'),
    commit('fix: keep the slide-to-confirm thumb under the finger'),
    commit('chore(governance): enforce Language Policy V2 (#209)\n\nRelease-Note: Đổi công cụ nội bộ'),
    commit('docs: explain releases\n\nRelease-Note: Cập nhật hướng dẫn'),
    commit('test: cover slider'),
  ]), { hasChanges: true, notes: [] });
});

test('Release-Note trailers replace the title, can be repeated, and none skips the commit', () => {
  assert.deepEqual(summarizeReleaseChanges([
    commit('feat(mobile): refine appearance (#208)\n\nBody text.\n\nRelease-Note: Giao diện sáng và tối mượt hơn\nRelease-Note: Thanh cuộn được ẩn'),
    commit('fix: internal retry tuning\n\nRelease-Note: none'),
    commit('fix(mobile): same change again\n\nRelease-Note: Giao diện sáng và tối mượt hơn'),
  ]).notes, [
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

test('a release requires an explicit Vietnamese note and matching app version', () => {
  const head = 'c'.repeat(40);
  assert.equal(planRelease({ history: baseline, version: '0.1.0', commits: [commit('chore: tidy')], head, date: '2026-12-01' }), null);
  assert.equal(planRelease({ history: baseline, version: '0.1.0', commits: [commit('fix: internal tuning\n\nRelease-Note: none')], head, date: '2026-12-01' }), null);
  assert.throws(() => planRelease({ history: baseline, version: '0.1.0', commits: [commit('fix: smoother swipe')], head, date: '2026-12-01' }), /Add a short Vietnamese Release-Note/);
  const plan = planRelease({ history: baseline, version: '0.1.0', commits: [
    commit('fix: internal retry handling'),
    commit('fix: smoother swipe\n\nRelease-Note: Vuốt xác nhận mượt hơn'),
  ], head, date: '2026-12-01' });
  const large = planRelease({ history: baseline, version: '0.1.0', commits: [commit('feat: redesign' + TRAILER_MINOR + '\nRelease-Note: Làm mới giao diện')], head, date: '2026-12-01' });
  assert.equal(large.release.version, '0.2.0');
  assert.deepEqual(large.release.notes, [{ kind: 'feature', text: 'Làm mới giao diện' }]);
  assert.deepEqual(plan.release, { version: '0.1.1', date: '2026-12-01', commit: head, notes: [{ kind: 'fix', text: 'Vuốt xác nhận mượt hơn' }] });
  assert.deepEqual(plan.history.releases.map(release => release.version), ['0.1.1', '0.1.0']);
  assert.throws(() => planRelease({ history: baseline, version: '0.3.0', commits: [], head, date: '2026-12-01' }), /does not match/);
  assert.throws(() => planRelease({ history: { releases: [] }, version: '0.1.0', commits: [], head, date: '2026-12-01' }), /baseline/);
});

test('release notes require Vietnamese diacritics and a short complete message', () => {
  assert.throws(() => summarizeReleaseChanges([commit('fix: rollback\n\nRelease-Note: Restore previous settings')]), /Vietnamese with diacritics/);
  assert.throws(() => summarizeReleaseChanges([commit(`fix: rollback\n\nRelease-Note: ${'Cài đặt '.repeat(20)}`)]), /120 characters or fewer/);
  const note = 'Cài đặt hoạt động ổn định hơn';
  assert.deepEqual(summarizeReleaseChanges([commit(`fix: settings\n\nRelease-Note: ${note.normalize('NFD')}`)]).notes, [{ kind: 'fix', text: note }]);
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
    assert.deepEqual(summarizeReleaseChanges(commits).notes, [{ kind: 'fix', text: 'Sửa lỗi vuốt' }]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
