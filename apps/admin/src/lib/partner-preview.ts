import { vietnamToday } from './calendar.ts';

export const channels = { general: 'Toàn đội', handover: 'Bàn giao ca', support: 'Hỗ trợ khách hàng' };
export const shifts = ['Ca sáng · 07–15h', 'Ca chiều · 15–23h', 'Ca đêm · 23–07h', 'Nghỉ hôm nay'];
export const statuses = ['Đang trực', 'Tạm nghỉ', 'Ngoài ca'] as const;
export const stages = ['Cần làm', 'Đang làm', 'Hoàn tất'] as const;
export type Contact = { id: string; name: string; team: string; color: string };
export type Member = Contact & { shift: number; status: typeof statuses[number] };
export type Post = { id: string; author: string; title: string; text: string; urgent: boolean; at: number; seen: string[] };
export type Message = { id: string; room: string; author: string; text: string; at: number; reply?: string; votes?: Record<string, Reaction> };
export type Task = { id: string; title: string; owner: string; due: string; stage: typeof stages[number]; resume?: 'Cần làm' | 'Đang làm' };
export type Team = {
  actor: string;
  manager: string;
  people: Member[];
  posts: Post[];
  tasks: Task[];
  messages: Message[];
  room: string;
  read: Record<string, string>;
};

export function direct(a: string, b: string) {
  return 'dm/' + [a, b].sort().join('/');
}

export function roomsFor(team: Team) {
  return [
    ...Object.entries(channels).map(([id, name]) => ({ id, name, person: undefined })),
    ...contacts(team).filter(person => person.id !== team.actor).map(person =>
      ({ id: direct(team.actor, person.id), name: person.name, person })),
  ];
}

export function unread(team: Team, room: string) {
  const messages = team.messages.filter(message => message.room === room);
  const last = team.read[team.actor + ':' + room];
  return messages.slice(messages.findIndex(message => message.id === last) + 1).filter(message => message.author !== team.actor).length;
}

export function markRead(team: Team, room: string) {
  const latest = team.messages.findLast(message => message.room === room);
  if (!latest || team.read[team.actor + ':' + room] === latest.id) return team;
  return { ...team, read: { ...team.read, [team.actor + ':' + room]: latest.id } };
}

export function acknowledge(team: Team, id: string): Team {
  return { ...team, posts: team.posts.map(post => post.id !== id || post.seen.includes(team.actor)
    ? post : { ...post, seen: [...post.seen, team.actor] }) };
}

export function startPreview(userId: string): Team {
  return { actor: userId, manager: userId, room: 'general', read: {}, people: [], posts: [], tasks: [], messages: [] };
}

export function contacts(team: Team): Contact[] {
  return [{ id: team.manager, name: 'Quản trị viên', team: 'Dashboard', color: 'jade' }, ...team.people];
}

export const reactions = ['Yêu thích', 'Thích', 'Không thích', 'Ha ha', 'Nhấn mạnh', 'Thắc mắc'] as const;
export type Reaction = typeof reactions[number];

export function toggleReaction(team: Team, messageId: string, reaction: Reaction): Team {
  if (!roomsFor(team).some(room => room.id === team.room)) return team;
  return { ...team, messages: team.messages.map(message => {
    if (message.room !== team.room || message.id !== messageId) return message;
    const votes = { ...message.votes };
    if (votes[team.actor] === reaction) delete votes[team.actor];
    else votes[team.actor] = reaction;
    return { ...message, votes };
  }) };
}

export function joins(previous: Message | undefined, next: Message | undefined) {
  return Boolean(previous && next && previous.author === next.author && previous.room === next.room
    && !next.reply && !Object.keys(next.votes ?? {}).length && next.at - previous.at < 300000
    && vietnamToday(previous.at) === vietnamToday(next.at));
}

export function previewSend(team: Team, text: string, reply: string | undefined, id: string, at: number): Team {
  const room = team.room;
  if (!text.trim() || text.length > 1200 || !roomsFor(team).some(item => item.id === room)) return team;
  const target = reply && team.messages.find(item => item.id === reply && item.room === room);
  const message: Message = { id, room, at, text: text.trim(), author: team.actor, reply: target ? target.id : undefined };
  return markRead({ ...team, messages: [...team.messages, message] }, room);
}

export function moveTask(team: Team, id: string, stage: string, before?: string | null, mine = false): Team {
  const task = team.tasks.find(item => item.id === id);
  const target = stages.find(value => value === stage);
  if (!task || !target || ((mine || team.actor !== team.manager) && task.owner !== team.actor)) return team;
  if (target === task.stage) {
    if (before === undefined || before === id) return team;
    const visible = (item: Task) => item.stage === target && (!mine || item.owner === team.actor);
    const column = team.tasks.filter(visible);
    const from = column.indexOf(task);
    column.splice(from, 1);
    const to = before === null ? column.length : column.findIndex(item => item.id === before);
    if (to < 0 || from === to) return team;
    column.splice(to, 0, task);
    let index = 0;
    return { ...team, tasks: team.tasks.map(item => visible(item) ? column[index++]! : item) };
  }
  const resume = target === 'Hoàn tất' && task.stage !== 'Hoàn tất' ? task.stage : undefined;
  const moved = { ...task, stage: target, resume };
  if (before === undefined) return { ...team, tasks: team.tasks.map(item => item.id === id ? moved : item) };
  const tasks = team.tasks.filter(item => item.id !== id);
  const index = before === null ? tasks.length : tasks.findIndex(item => item.id === before && item.stage === target);
  if (index < 0) return team;
  tasks.splice(index, 0, moved);
  return { ...team, tasks };
}
