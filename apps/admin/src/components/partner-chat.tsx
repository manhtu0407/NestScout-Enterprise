import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { animate, useReducedMotion } from 'motion/react';
import { ArrowUp, ChevronLeft, Heart, Plus, Reply, Smile, ThumbsDown, ThumbsUp } from 'lucide-react';
import { Clock3, Headphones, Search, SlidersHorizontal, UsersRound, X } from './tallie/section-icons';
import { displayDay, vietnamToday } from '@/lib/calendar';
import { contacts, joins, markRead, previewSend, reactions, roomsFor, toggleReaction, unread, type Contact, type Message, type Reaction, type Team } from '@/lib/partner-preview';

type Room = ReturnType<typeof roomsFor>[number];
type Draft = { text: string; reply?: string };
type Props = { team: Team; change: (team: Team) => void };
const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
const date = (at: number) => vietnamToday(at) === vietnamToday() ? 'Hôm nay' : displayDay(vietnamToday(at));
const fold = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').trim();
const replies = ['Mình đã nhận việc.', 'Mình đang kiểm tra nhé.', 'Đã hoàn tất, cảm ơn bạn!'];

const marks: Record<Reaction, ReactNode> = {
  'Yêu thích': <Heart fill="currentColor" />, 'Thích': <ThumbsUp fill="currentColor" />,
  'Không thích': <ThumbsDown fill="currentColor" />, 'Ha ha': <strong>Ha!</strong>,
  'Nhấn mạnh': <strong>!!</strong>, 'Thắc mắc': <strong>?</strong>,
};

function Portrait({ person, room }: { person?: Contact; room?: Room }) {
  const Icon = room?.id === 'handover' ? Clock3 : room?.id === 'support' ? Headphones : UsersRound;
  return <span className="im-portrait" data-color={person?.color ?? room?.id} aria-hidden>
    {person ? person.name.split(' ').map(word => word[0]).join('').slice(0, 2).toUpperCase() : <Icon size={27} />}
  </span>;
}

function SearchBox({ label, value, set, close }: {
  label: string; value: string; set: (value: string) => void; close?: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (close) field.current?.focus(); }, [Boolean(close)]);
  return <div className="im-search">
    <Search size={18} aria-hidden />
    <input ref={field} aria-label={label} value={value} placeholder={label} onChange={e => set(e.target.value)}
      onKeyDown={e => { if (e.key === 'Escape') { set(''); close?.(); } }} />
    {value && <button aria-label="Xóa từ khóa" onClick={() => { set(''); field.current?.focus(); }}><X size={14} /></button>}
  </div>;
}

function Conversations({ team, rooms, choose, drafts }: {
  team: Team; rooms: Room[]; choose: (room: string) => void; drafts: Record<string, Draft>;
}) {
  const [query, setQuery] = useState('');
  const [onlyNew, filter] = useState(false);
  const items = rooms.map(room => {
    const last = team.messages.findLast(message => message.room === room.id);
    const preview = last ? (last.author === team.actor ? 'Bạn: ' : '') + last.text : room.person?.team ?? 'Chưa có tin nhắn';
    const draft = drafts[room.id]?.text.trim();
    return { room, last, preview, draft, count: unread(team, room.id) };
  }).filter(item => (!onlyNew || item.count > 0)
    && fold([item.room.name, item.preview, item.draft, item.room.person?.team].join(' ')).includes(fold(query)));
  return <nav className="im-list" aria-label="Cuộc trò chuyện">
    <div className="im-list-tools">
      <SearchBox label="Tìm cuộc trò chuyện" value={query} set={setQuery} />
      <button className="im-icon" title="Chỉ hiện chưa đọc" aria-label="Chỉ hiện chưa đọc" aria-pressed={onlyNew} onClick={() => filter(!onlyNew)}><SlidersHorizontal size={22} active={onlyNew} /></button>
    </div>
    <div className="im-rooms">
      {[false, true].map(personal => {
        const group = items.filter(item => Boolean(item.room.person) === personal).sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0));
        return group.length > 0 && <div key={String(personal)}>
          <h3>{personal ? 'Tin nhắn riêng' : 'Nhóm làm việc'}</h3>
          {group.map(({ room, preview, last, count, draft }) => <button key={room.id} aria-label={room.name + (count ? ' · ' + count + ' chưa đọc' : '')}
            aria-pressed={team.room === room.id} onClick={() => { choose(room.id); filter(false); }}>
            <Portrait person={room.person} room={room} />
            <span className="im-summary"><strong>{room.name}</strong>
              <span>{draft ? <><b>Nháp </b>{draft}</> : preview}</span>
            </span>
            <span className="im-meta">{last && <time>{date(last.at) === 'Hôm nay' ? clock.format(last.at) : date(last.at).slice(0, 5)}</time>}
              {count > 0 && <span>{count}</span>}
            </span>
          </button>)}
        </div>;
      })}
      {!items.length && <div className="im-empty">{onlyNew && !query ? 'Không còn tin chưa đọc.' : 'Không tìm thấy cuộc trò chuyện.'}</div>}
    </div>
  </nav>;
}

function Tapbacks({ message, actor, onReact, reply, dismiss }: {
  message: Message; actor: string; onReact: (value: Reaction) => void; reply: () => void; dismiss: () => void;
}) {
  return <div className="im-tapbacks" role="group" aria-label="Cảm xúc và trả lời">
    <small>{clock.format(message.at)} · {message.text}</small>
    <div>{reactions.map(value => <button key={value} aria-label={value} aria-pressed={message.votes?.[actor] === value}
      title={value} onClick={() => onReact(value)}>{marks[value]}</button>)}
      <button title="Trả lời" aria-label="Trả lời" onClick={reply}><Reply /></button>
      <button aria-label="Đóng cảm xúc" onClick={dismiss}><X /></button>
    </div>
  </div>;
}

type Launch = { id: string; origin: DOMRect; top?: number };

function useSendMotion(room: string, last: string | undefined, query: string, listing: boolean) {
  const stream = useRef<HTMLDivElement>(null);
  const launch = useRef<Launch | null>(null);
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    const list = stream.current;
    if (!list) return;
    const flight = launch.current;
    launch.current = null;
    list.scrollTop = list.scrollHeight;
    if (reduced || !flight || flight.id !== last) return;
    const row = list.lastElementChild;
    const packet = row?.querySelector<HTMLElement>('.im-packet');
    if (!packet || !row) return;
    const rect = packet.getBoundingClientRect();
    const dx = flight.origin.right - rect.right;
    const previous = row.previousElementSibling;
    const shift = previous && flight.top !== undefined ? flight.top - previous.getBoundingClientRect().top : 0;
    const moveHistory = shift > 1 && shift < list.clientHeight;
    const dy = Math.max(0, flight.origin.bottom - rect.bottom, moveHistory ? shift : 0);
    const spring = { type: 'spring' as const, duration: 0.28, bounce: 0.1 };
    const visible: Element[] = [];
    if (moveHistory) {
      const top = list.getBoundingClientRect().top;
      for (let item = previous; item && item.getBoundingClientRect().bottom + shift > top; item = item.previousElementSibling) visible.push(item);
    }
    const animations = [
      animate(packet, { transform: ['translate(' + dx + 'px,' + dy + 'px) scale(.86)', 'translate(0px,0px) scale(1)'] }, spring),
      animate(packet, { opacity: [0.5, 1] }, { duration: 0.15 }),
    ];
    if (visible.length) animations.push(animate(visible, { transform: ['translateY(' + shift + 'px)', 'translateY(0px)'] }, spring));
    const receipt = row.querySelector<HTMLElement>('.im-receipt');
    if (receipt) animations.push(animate(receipt, { opacity: [0, 1] }, { delay: 0.12, duration: 0.15 }));
    return () => { for (const animation of animations) animation.complete(); };
  }, [room, last, query, reduced, listing]);
  return { stream, launch };
}

export function PartnerChat({ team, change }: Props) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [query, setQuery] = useState('');
  const [searching, search] = useState(false);
  const [listing, showList] = useState(false);
  const [quick, setQuick] = useState(false);
  const [selected, select] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const rooms = roomsFor(team);
  const room = rooms.find(item => item.id === team.room) ?? rooms[0]!;
  const draft = drafts[room.id] ?? { text: '' };
  const save = (value: Draft) => setDrafts(previous => ({ ...previous, [room.id]: value }));
  const history = team.messages.filter(message => message.room === room.id);
  const messages = history.filter(message => fold(message.text).includes(fold(query)));
  const original = history.find(message => message.id === draft.reply);
  const active = messages.find(message => message.id === selected);
  const latest = messages.at(-1);
  const people = new Map(contacts(team).map(person => [person.id, person]));
  const { stream, launch } = useSendMotion(room.id, latest?.id, query, listing);

  useEffect(() => {
    const next = markRead(team, room.id);
    if (!listing && next !== team) change(next);
  }, [team, change, room.id, listing]);

  function closeTools() {
    select('');
    setQuick(false);
  }

  function dismissSearch() {
    setQuery('');
    search(false);
  }

  function choose(id: string) {
    closeTools();
    dismissSearch();
    showList(false);
    change({ ...team, room: id });
  }

  function send() {
    const id = crypto.randomUUID();
    const next = previewSend(team, draft.text, draft.reply, id, Date.now());
    if (next === team || !input.current) return;
    launch.current = { id, origin: input.current.getBoundingClientRect(), top: query ? undefined : stream.current?.lastElementChild?.getBoundingClientRect().top };
    change(next);
    closeTools();
    dismissSearch();
    save({ text: '' });
    input.current.focus({ preventScroll: true });
  }

  return <section className="im-chat" data-listing={listing} onKeyDown={e => {
    if (e.key === 'Escape') { closeTools(); dismissSearch(); }
  }}>
    <Conversations team={team} rooms={rooms} choose={choose} drafts={drafts} />
    <div className="im-thread" data-group={!room.person}>
      <header>
        <button className="im-icon im-back" aria-label="Danh sách trò chuyện" onClick={() => showList(true)}><ChevronLeft /></button>
        {searching ? <SearchBox label="Tìm tin nhắn" value={query} set={setQuery} close={dismissSearch} /> :
          <div key={room.id} className="im-heading">
            <Portrait person={room.person} room={room} />
            <div><h2>{room.name}</h2><small>{room.person ? room.person.team : 'Chỉ trong tab này'}</small></div>
          </div>}
        <button className="im-icon" aria-label={searching ? 'Đóng tìm kiếm' : 'Tìm tin nhắn'} title={searching ? 'Đóng tìm kiếm' : 'Tìm tin nhắn'}
          onClick={() => { closeTools(); if (searching) dismissSearch(); else search(true); }}>{searching ? <X /> : <Search />}</button>
      </header>
      <div key={room.id} ref={stream} className="im-stream" role="log" aria-label={'Tin nhắn · ' + room.name} onClick={e => { if (e.target === e.currentTarget) closeTools(); }}>
        {!messages.length && <div className="im-empty"><Smile />{query ? 'Không tìm thấy tin nhắn.' : 'Bắt đầu cuộc trò chuyện với ' + room.name}</div>}
        {messages.map((message, i) => {
          const person = people.get(message.author)!;
          const mine = message.author === team.actor;
          const before = messages[i - 1];
          const start = Boolean(query) || !joins(before, message);
          const end = Boolean(query) || !joins(message, messages[i + 1]);
          const separator = !before || message.at - before.at > 1800000 || vietnamToday(message.at) !== vietnamToday(before.at);
          const quoted = message.reply && history.find(item => item.id === message.reply);
          const votes = Object.entries(message.votes ?? {});
          const kinds = [...new Set(votes.map(([, value]) => value))];
          const receipt = mine && !query && message.id === history.at(-1)?.id && room.person;
          return <div className="im-row" key={message.id} data-mine={mine} data-start={start} data-end={end} data-votes={votes.length > 0}>
            {separator && <div className="im-time">{date(message.at)} · {clock.format(message.at)}</div>}
            {!room.person && !mine && start && <small className="im-from">{person.name}</small>}
            <div className="im-line">
              {!room.person && !mine && end && <Portrait person={person} />}
              <div className="im-packet">
                {quoted && <div className="im-quote"><strong>{people.get(quoted.author)?.name}</strong>{quoted.text}</div>}
                <button type="button" className="im-balloon" title={person.name + ' · ' + clock.format(message.at)}
                  aria-expanded={selected === message.id}
                  onClick={() => { setQuick(false); select(selected === message.id ? '' : message.id); }}>
                  <span className="sr-only">{person.name + ', ' + clock.format(message.at) + ': '}</span>{message.text}
                  {kinds.length > 0 && <span className="im-votes" title={votes.map(([id, vote]) => people.get(id)?.name + ' · ' + vote).join(', ')}>
                    {kinds.slice(0, 2).map(kind => <span key={kind} aria-label={kind}>{marks[kind]}</span>)}{votes.length > 1 && votes.length}
                  </span>}
                </button>
              </div>
            </div>
            {receipt && <small className="im-receipt">{team.read[receipt.id + ':' + room.id] === message.id ? 'Đã đọc' : 'Đã lưu trong tab'}</small>}
          </div>;
        })}
      </div>
      <div className="im-bottom">
        {active && <Tapbacks message={active} actor={team.actor} dismiss={closeTools} reply={() => {
          save({ ...draft, reply: active.id }); closeTools(); input.current?.focus();
        }} onReact={reaction => { change(toggleReaction(team, active.id, reaction)); closeTools(); }} />}
        {quick && <div className="im-quick">
          {replies.map(text => <button key={text} disabled={draft.text.length + text.length + 1 > 1200} onClick={() => {
            save({ ...draft, text: (draft.text ? draft.text + ' ' : '') + text }); closeTools(); input.current?.focus();
          }}>{text}</button>)}
        </div>}
        {original && <div className="im-answer">
          <Reply size={16} /><span>Trả lời {people.get(original.author)?.name} · {original.text}</span>
          <button aria-label="Hủy trả lời" onClick={() => save({ text: draft.text })}><X size={16} /></button>
        </div>}
        <div className="im-compose">
          <button className="im-icon im-plus" title="Câu trả lời nhanh" aria-label="Câu trả lời nhanh" aria-expanded={quick}
            onClick={() => { select(''); setQuick(!quick); }}><Plus /></button>
          <div className="im-field">
            <textarea ref={input} rows={1} value={draft.text} placeholder="Tin nhắn" aria-label="Tin nhắn" maxLength={1200}
              onFocus={closeTools} onChange={e => save({ ...draft, text: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
            <button type="button" className="im-send" aria-label="Gửi trong tab này" disabled={!draft.text.trim()}
              onPointerDown={e => e.preventDefault()} onClick={send}><ArrowUp strokeWidth={3} size={19} /></button>
          </div>
        </div>
      </div>
    </div>
  </section>;
}
