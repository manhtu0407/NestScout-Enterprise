import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acknowledge, direct, joins, markRead, moveTask, previewSend, roomsFor, toggleReaction, startPreview, unread, type Team } from './partner-preview.ts';

test('A signed-in administrator starts with no seeded records or shared state', () => {
  const team = startPreview('first');
  assert.deepEqual([team.actor, team.manager], ['first', 'first']);
  assert.deepEqual([team.people, team.posts, team.tasks, team.messages, team.read], [[], [], [], [], {}]);
  assert.equal(roomsFor(team).some(room => room.person), false);
  const sent = previewSend(team, 'Local', undefined, 'local', 1);
  assert.equal(sent.messages[0]?.author, 'first');
  assert.deepEqual(startPreview('second').messages, []);
  assert.deepEqual(startPreview('first'), team);
});

function populatedTeam(): Team {
  const ids = ['vy', 'huy', 'chi', 'nam', 'ha'];
  return {
    ...startPreview('an'),
    people: ids.map(id => ({ id, name: id, team: '', color: 'jade', shift: 0, status: 'Ngoài ca' })),
    posts: ['p1', 'p2'].map(id => ({ id, author: 'an', at: 1, title: id, text: id, urgent: false, seen: ['an', 'vy', 'huy', 'chi'] })),
    tasks: ['vy', 'an', 'huy', 'an'].map((owner, index) => ({
      id: 't' + (index + 1), owner, due: '2027-01-02', title: owner,
      stage: index === 1 ? 'Cần làm' : index === 3 ? 'Hoàn tất' : 'Đang làm',
    })),
    messages: ['general', 'general', 'general', 'handover', 'support', direct('an', 'vy')].map((room, index) => ({
      room, author: 'vy', text: room, at: index, id: 'm' + (index + 1),
    })),
  };
}

test('Preview conversations keep the same recipients in both directions and exclude other simulated roles', () => {
  const team = populatedTeam();
  const room = direct('an', 'vy');
  assert.equal(room, direct('vy', 'an'));
  assert.equal(roomsFor(team).some(item => item.id === room), true);
  assert.equal(roomsFor({ ...team, actor: 'huy' }).some(item => item.id === room), false);
  assert.equal(unread(team, room), 1);
  assert.equal(unread(markRead(team, room), room), 0);
  assert.equal(unread({ ...team, actor: 'vy' }, room), 0);
});

test('Preview reads stay independent across channels and announcements only count a person once', () => {
  const team = { ...populatedTeam(), actor: 'ha' };
  const next = markRead(team, 'general');
  assert.equal(unread(next, 'general'), 0);
  assert.equal(unread(next, 'handover'), 1);
  assert.equal(unread({ ...next, actor: 'nam' }, 'general'), 3);
  const seen = acknowledge(acknowledge(team, 'p1'), 'p1');
  assert.deepEqual(seen.posts[0]?.seen, ['an', 'vy', 'huy', 'chi', 'ha']);
  assert.equal(seen.posts[1]?.seen.includes('ha'), false);
  assert.equal(populatedTeam().posts[0]?.seen.includes('ha'), false);
});

test('Preview sending quotes only a message from the active conversation and rejects empty or inaccessible destinations', () => {
  const team = populatedTeam();
  assert.equal(previewSend(team, '   ', undefined, 'out', 0), team);
  const other = { ...team, room: direct('vy', 'ha') };
  assert.equal(previewSend(other, 'test', undefined, 'out', 0), other);
  const sent = previewSend(team, '  Cảm ơn  ', 'm6', 'out', 0);
  assert.equal(sent.messages.at(-1)?.text, 'Cảm ơn');
  assert.equal(sent.messages.at(-1)?.reply, undefined);
  const replied = previewSend(sent, 'Xong', 'm3', 'reply', 1);
  assert.equal(replied.messages.at(-1)?.reply, 'm3');
  assert.equal(unread(replied, 'general'), 0);
  assert.equal(unread({ ...replied, actor: 'ha' }, 'general'), 5);
});

test('Message clusters split on sender, day boundaries, long pauses and replies', () => {
  const first = { at: Date.parse('2027-01-02T16:59:59Z'), text: 'A', id: 'a', room: 'general', author: 'vy' };
  const next = { ...first, id: 'b', at: first.at + 500 };
  assert.equal(joins(first, next), true);
  assert.equal(joins(first, { ...next, at: first.at + 1500 }), false);
  assert.equal(joins({ ...first, at: first.at - 300000 }, next), false);
  assert.equal(joins(first, { ...next, author: 'an' }), false);
  assert.equal(joins(first, { ...next, reply: first.id }), false);
});

test('Reactions are per participant, replaceable, reversible and confined to the conversation', () => {
  const team = toggleReaction(populatedTeam(), 'm1', 'Thích');
  const second = toggleReaction({ ...team, actor: 'ha' }, 'm1', 'Yêu thích');
  const updated = toggleReaction(second, 'm1', 'Ha ha');
  assert.deepEqual(updated.messages[0]?.votes, { an: 'Thích', ha: 'Ha ha' });
  assert.deepEqual(toggleReaction(updated, 'm1', 'Ha ha').messages[0]?.votes, { an: 'Thích' });
  assert.deepEqual(toggleReaction(team, 'm6', 'Thích'), team);
});

test('Preview completion restores the previous column and preserves other owners and tasks', () => {
  const team = { ...populatedTeam(), actor: 'vy' };
  const complete = moveTask(team, 't1', 'Hoàn tất');
  const task = complete.tasks.find(item => item.id === 't1')!;
  assert.equal(task.stage, 'Hoàn tất');
  assert.equal(task.resume, 'Đang làm');
  const reopened = moveTask(complete, task.id, task.resume);
  assert.equal(reopened.tasks[0]?.stage, 'Đang làm');
  assert.equal(reopened.tasks[1], team.tasks[1]);
  assert.equal(moveTask(team, 't2', 'Hoàn tất'), team);
  assert.equal(moveTask(team, 't1', 'unknown'), team);
  assert.equal(moveTask({ ...team, actor: 'an' }, 't1', 'Cần làm').tasks[0]?.stage, 'Cần làm');
});

test('Cross-column drops insert at the indicated position and reject invalid targets and actors', () => {
  const team = populatedTeam();
  const inserted = moveTask(team, 't2', 'Đang làm', 't1');
  assert.deepEqual(inserted.tasks.filter(task => task.stage === 'Đang làm').map(task => task.id), ['t2', 't1', 't3']);
  const finished = moveTask(inserted, 't2', 'Hoàn tất', null);
  assert.equal(finished.tasks.at(-1)?.id, 't2');
  assert.equal(finished.tasks.at(-1)?.resume, 'Đang làm');
  assert.equal(moveTask(team, 't2', 'Đang làm', 't4'), team);
  assert.equal(moveTask(team, 't2', 'Cần làm', null), team);
  const member = { ...team, actor: 'vy' };
  assert.equal(moveTask(member, 't2', 'Đang làm', 't3'), member);
  assert.equal(moveTask(member, 't1', 'Cần làm', null).tasks.at(-1)?.stage, 'Cần làm');
  assert.equal(team.tasks[1]?.stage, 'Cần làm');
});

test('Priority changes only reorder the chosen column and keep progress and reopen state', () => {
  const team = populatedTeam();
  const promoted = moveTask(team, 't3', 'Đang làm', 't1');
  assert.deepEqual(promoted.tasks.map(task => task.id), ['t3', 't2', 't1', 't4']);
  assert.equal(promoted.tasks[0], team.tasks[2]);
  assert.deepEqual(moveTask(promoted, 't3', 'Đang làm', null), team);
  for (const before of [undefined, 't1', 't2', 't3', 'missing']) {
    assert.equal(moveTask(team, 't1', 'Đang làm', before), team);
  }
  const done = moveTask(team, 't1', 'Hoàn tất');
  const reordered = moveTask(done, 't1', 'Hoàn tất', null);
  assert.equal(reordered.tasks.at(-1)?.resume, 'Đang làm');
  const staff = { ...team, actor: 'vy' };
  assert.equal(moveTask(staff, 't3', 'Đang làm', 't1'), staff);
  assert.equal(moveTask(staff, 't1', 'Đang làm', null).tasks[2]?.id, 't1');
});

test('Filtered priority changes preserve slots occupied by other staff', () => {
  const team = moveTask(moveTask(populatedTeam(), 't2', 'Đang làm'), 't4', 'Đang làm');
  const sorted = moveTask(team, 't4', 'Đang làm', 't2', true);
  assert.deepEqual(sorted.tasks.map(task => task.id), ['t1', 't4', 't3', 't2']);
  assert.equal(moveTask(team, 't2', 'Đang làm', 't3', true), team);
  assert.equal(moveTask(team, 't1', 'Đang làm', null, true), team);
  assert.deepEqual(moveTask(sorted, 't4', 'Đang làm', null, true), team);
});
