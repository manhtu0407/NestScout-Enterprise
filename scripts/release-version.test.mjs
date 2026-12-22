import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { git } from './repository-files.mjs';
import { bumpFrom, checkReleaseNotes, historyModule, historyPath, nextVersion, parseHistoryModule, planRelease, readCommits, releaseNote, summarizeReleaseChanges } from './release-version.mjs';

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
  ]), { hasChanges: true, notes: [], rejected: [] });
});

test('Release-Note trailers can be repeated, take their kind from the first words, and none never hides a written note', () => {
  assert.deepEqual(summarizeReleaseChanges([
    commit('fix(mobile): refine appearance (#208)\n\nBody text.\n\nRelease-Note: Thêm giao diện tối\nRelease-Note: cải thiện thanh cuộn.'),
    commit('fix: internal retry tuning\n\nRelease-Note: none'),
    commit('feat(mobile): squashed branch (#209)\n\nRelease-Note: none\n\n* fix: swipe\n\nRelease-Note: Sửa lỗi vuốt bị khựng'),
    commit('fix(mobile): same change again\n\nRelease-Note: Thêm giao diện tối'),
  ]).notes, [
    { kind: 'feature', text: 'Thêm giao diện tối' },
    { kind: 'fix', text: 'Cải thiện thanh cuộn' },
    { kind: 'fix', text: 'Sửa lỗi vuốt bị khựng' },
  ]);
});

test('a commit can ask for a larger bump than the notes imply', () => {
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

test('a release requires a written note, and only something new raises the minor number', () => {
  const head = 'c'.repeat(40);
  const plan = (...messages) => planRelease({ history: baseline, version: '0.1.0', commits: messages.map(commit), head, date: '2026-12-01' });
  assert.equal(plan('chore: tidy'), null);
  assert.equal(plan('fix: internal tuning\n\nRelease-Note: none'), null);
  assert.throws(() => plan('fix: smoother swipe'), /Add a short Vietnamese Release-Note/);
  const fix = plan('fix: internal retry handling', 'feat: smoother swipe\n\nRelease-Note: Cải thiện thao tác vuốt');
  assert.deepEqual(fix.release, { version: '0.1.1', date: '2026-12-01', commit: head, notes: [{ kind: 'fix', text: 'Cải thiện thao tác vuốt' }] });
  assert.deepEqual(fix.history.releases.map(release => release.version), ['0.1.1', '0.1.0']);
  assert.equal(plan('fix: stickers\n\nRelease-Note: Thêm sticker Kael').release.version, '0.2.0');
  assert.equal(plan('fix: redesign' + TRAILER_MINOR + '\nRelease-Note: Cải thiện giao diện').release.version, '0.2.0');
  assert.equal(plan('feat: launch' + TRAILER_MAJOR + '\nRelease-Note: Thêm bản chính thức').release.version, '1.0.0');
  assert.throws(() => planRelease({ history: baseline, version: '0.3.0', commits: [], head, date: '2026-12-01' }), /does not match/);
  assert.throws(() => planRelease({ history: { releases: [] }, version: '0.1.0', commits: [], head, date: '2026-12-01' }), /baseline/);
});

test('a bad note that reached main is never published and never blocks a later release', () => {
  const plan = (...messages) => planRelease({ history: baseline, version: '0.1.0', commits: messages.map(commit), head: 'c'.repeat(40), date: '2026-12-01' });
  const bad = 'fix: gate\n\nRelease-Note: Siết kiểm tra Intl trên Hermes';
  assert.throws(() => plan(bad), /Add a short Vietnamese Release-Note[\s\S]*Start a Release-Note with/);
  const released = plan(bad, 'fix: swipe\n\nRelease-Note: Sửa lỗi vuốt');
  assert.deepEqual(released.release.notes, [{ kind: 'fix', text: 'Sửa lỗi vuốt' }]);
  assert.equal(released.rejected.length, 1);
  assert.match(released.rejected[0], /^a{40}: Start a Release-Note with/);
});

test('a note is short, plain Vietnamese that starts with what changed for the user', () => {
  for (const [text, reason] of [
    ['Restore previous settings', /Start a Release-Note with/],
    ['Them sticker Kael', /Start a Release-Note with/],
    ['Cộng đồng dùng dữ liệu thật', /Start a Release-Note with/],
    [`Thêm ${'cài đặt '.repeat(10)}`, /60 characters or fewer/],
    ['Thêm sticker; làm mới biểu tượng', /one thing per Release-Note/],
    ['Thêm mã mời (cho thợ)', /one thing per Release-Note/],
    ['Cải thiện API đặt lịch', /cannot say "API"/],
    ['Sửa lỗi kiểm tra trên Hermes', /cannot say "Hermes"/],
    ['Cải thiện trang với dữ liệu thật', /cannot say "dữ liệu thật"/],
    ['Cải thiện bằng chứng phát hành', /cannot say "bằng chứng phát hành"/],
  ]) assert.throws(() => releaseNote(text), reason, text);
  assert.equal(releaseNote('Thêm ảnh bằng chứng khi hoàn tất việc').kind, 'feature');
  const note = 'Cải thiện phần cài đặt';
  assert.deepEqual(releaseNote(`  ${note.normalize('NFD')} .`), { kind: 'fix', text: note });
  assert.deepEqual(releaseNote('thêm thanh toán ở dạng thử nghiệm'), { kind: 'feature', text: 'Thêm thanh toán ở dạng thử nghiệm' });
  const lines = count => ['ảnh', 'mã', 'sticker', 'ghim'].slice(0, count).map(item => `Release-Note: Thêm ${item}`).join('\n');
  assert.doesNotThrow(() => checkReleaseNotes(`feat: a\n\n${lines(3)}\nRelease-Note: none`));
  assert.throws(() => checkReleaseNotes(`feat: a\n\n${lines(4)}`), /at most 3/);
});

test('every note already recorded in the app follows the same rules', () => {
  const { releases } = parseHistoryModule(readFileSync(historyPath, 'utf8'));
  const notes = releases.flatMap(release => release.notes);
  assert.deepEqual(notes, notes.map(note => releaseNote(note.text)));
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
