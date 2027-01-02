import { createPortal } from 'react-dom';
import { AnimatePresence, animate, motion, useReducedMotion } from 'motion/react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, CheckCheck, ChevronRight, CircleCheck, GripVertical, Plus, Trash2 } from 'lucide-react';
import { dayMs, displayDay, vietnamToday } from '@/lib/calendar';
import { acknowledge, contacts, direct, moveTask, roomsFor, shifts, stages, startPreview, statuses, unread, type Contact, type Member, type Team } from '@/lib/partner-preview';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { SelectMenu } from './ui/select-menu';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './ui/sheet';
import { taskSpring, useTaskDrag } from './use-task-drag';
import { PartnerChat } from './partner-chat';
import { Segment } from './segment';
import { ArrowUpRight, Bell, BriefcaseBusiness, Clock3, ListChecks, Megaphone, MessagesSquare, RefreshCcw, Search, EmployeeBadge, UsersRound } from './tallie/section-icons';

type Props = { team: Team; change: (team: Team) => void };
type Modal = { type: 'post' | 'reset' | 'add' } | { type: 'withdraw' | 'receipts' | 'member' | 'assign'; id: string };
const tabs = [
  { key: 'bang-tin', name: 'Bảng tin', icon: Megaphone },
  { key: 'trao-doi', name: 'Trao đổi', icon: MessagesSquare },
  { key: 'nhan-su', name: 'Nhân sự', icon: UsersRound },
  { key: 'cong-viec', name: 'Công việc', icon: ListChecks },
];
const route = (key: string) => { window.location.hash = 'doi-tac/' + key; };
const normalized = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').trim();
const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
const time = (at: number) => (vietnamToday(at) === vietnamToday() ? '' : displayDay(vietnamToday(at)) + ' · ') + clock.format(at);
const find = (team: Team, id: string) => contacts(team).find(person => person.id === id)!;
const outstanding = (team: Team, id: string) => team.tasks.filter(task => task.owner === id && task.stage !== 'Hoàn tất');
const pending = (team: Team) => team.posts.filter(post => !post.seen.includes(team.actor)).length;

const spring = { type: 'spring', duration: 0.28, bounce: 0.1 } as const;
const appear = { opacity: 0, transform: 'translateY(8px) scale(.98)' };
const visible = { opacity: 1, transform: 'translateY(0px) scale(1)' };

function Meter({ value, total }: { value: number; total: number }) {
  return <svg viewBox="0 0 36 36" className="pt-meter" aria-hidden>
    <circle cx="18" cy="18" r="15" opacity=".14" />
    <circle cx="18" cy="18" r="15" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - (total ? 100 * value / total : 0)} />
  </svg>;
}

function Tick() {
  return <svg className="pt-tick" viewBox="0 0 20 20" fill="none" aria-hidden>
    <path d="m4.5 10 3.6 3.7 7.5-7.6" pathLength="1" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

function NumberChange({ value }: { value: number }) {
  return <span className="pt-digits"><span key={value}>{value}</span></span>;
}

function Feedback({ text }: { text: string }) {
  const reduce = useReducedMotion();
  if (typeof document === 'undefined') return null;
  return createPortal(<div className="pt-feedback" role="status">
    <AnimatePresence>
      {text && <motion.div key={text} initial={reduce ? false : appear} animate={visible}
        exit={reduce ? { opacity: 0 } : appear} transition={reduce ? { duration: 0 } : spring}>
        <span><Tick /></span>{text}
      </motion.div>}
    </AnimatePresence>
  </div>, document.body);
}

function Avatar({ person }: { person: Contact }) {
  return <span className="pt-avatar im-portrait" data-color={person.color} aria-hidden>{person.name.split(' ').map(word => word[0]).join('').slice(0, 2)}</span>;
}

function Identity({ person, detail }: { person: Contact; detail?: string }) {
  return <span className="pt-person"><Avatar person={person} /><span><strong>{person.name}</strong><small>{detail ?? person.team}</small></span></span>;
}

function Count({ value }: { value: number }) {
  return value > 0 ? <span className="pt-count">{value}</span> : null;
}

export function PartnerBell({ team }: { team: Team }) {
  return <a className="pt-bell" href="#doi-tac/bang-tin" aria-label={'Bảng tin · ' + pending(team) + ' thông báo chưa đọc'} title="Bảng tin Đối tác">
    <Bell size={24} /><Count value={pending(team)} />
  </a>;
}

export function Partners({ team, change, tab }: Props & { tab?: string }) {
  const current = tabs.find(item => item.key === tab)?.key ?? 'bang-tin';
  const [modal, setModal] = useState<Modal>();
  const [notice, setNotice] = useState('');
  const feedback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    setNotice('');
    return () => clearTimeout(feedback.current);
  }, [team.actor]);

  function apply(next: Team) {
    let message = '';
    if (modal?.type === 'add') message = 'Đã thêm ' + next.people[0]!.name;
    if (modal?.type === 'member') message = 'Đã cập nhật ca của ' + find(next, modal.id).name;
    if (modal?.type === 'assign') message = 'Đã thêm việc cho ' + find(next, next.tasks[0]!.owner).name;
    if (modal?.type === 'post') message = 'Đã đăng thông báo';
    if (modal?.type === 'withdraw') message = 'Đã thu hồi thông báo';
    if (modal?.type === 'reset') message = 'Đã xóa dữ liệu trong tab';
    clearTimeout(feedback.current);
    setNotice(message);
    if (message) feedback.current = setTimeout(() => setNotice(''), 2600);
    change(next);
    setModal(undefined);
  }
  const actor = find(team, team.actor);
  const manager = team.actor === team.manager;
  const messages = roomsFor(team).reduce((sum, room) => sum + unread(team, room.id), 0);
  const openChat = (room: string) => {
    setModal(undefined);
    change({ ...team, room });
    route('trao-doi');
  };
  const member = (id: string) => setModal({ type: 'member', id });
  const assign = (id: string) => setModal({ type: 'assign', id });
  const action = current === 'bang-tin' && manager ? <Button onClick={() => setModal({ type: 'post' })}><Plus />Đăng thông báo</Button>
    : current === 'cong-viec' ? <Button onClick={() => assign(actor.id)}><Plus />{manager ? 'Giao việc' : 'Thêm việc'}</Button>
    : current === 'nhan-su' && manager ? <Button onClick={() => setModal({ type: 'add' })}><Plus />Thêm nhân sự</Button>
    : current === 'nhan-su' ? <Button variant="outline" onClick={() => member(actor.id)}><Clock3 />Ca của tôi</Button> : null;
  return <div className="ns-page pt-workspace" data-page="doi-tac">
    <div className="ns-heading">
      <div className="grid gap-1">
        <h1 className="admin-heading">Đối tác</h1>
        <p className="text-muted-foreground">Chỉ trong tab này · Nội dung sẽ mất khi tải lại trang</p>
      </div>
      {Boolean(team.people.length || team.posts.length || team.tasks.length || team.messages.length) && <div className="pt-actor">
        {team.people.length > 0 && <><span>Xem với vai</span>
        <SelectMenu label="Xem với vai" icon={<Avatar person={actor} />} value={team.actor}
          options={contacts(team).map(person => ({ value: person.id, label: person.name + (person.id === team.manager ? ' · Quản lý' : '') }))}
          onChange={id => { if (id !== team.actor) { setModal(undefined); change({ ...team, actor: id, room: 'general' }); } }} /></>}
        <Button variant="ghost" size="icon" title="Xóa dữ liệu trong tab" aria-label="Xóa dữ liệu trong tab" onClick={() => setModal({ type: 'reset' })}><RefreshCcw /></Button>
      </div>}
    </div>
    <div className="pt-nav">
      <div className="ns-segments" role="group" aria-label="Mục Đối tác">
        {tabs.map(({ key, name, icon: Icon }) => <Segment key={key} group="partner-pages" active={current === key} onClick={() => route(key)}>
          <Icon size={23} active={current === key} />{name}<Count value={key === 'trao-doi' ? messages : key === 'bang-tin' ? pending(team) : 0} />
        </Segment>)}
      </div>
      {action}
    </div>
    <div key={current + team.actor} className="pt-body">
      {current === 'bang-tin' ? <Board team={team} change={change} show={setModal} chat={openChat} />
        : current === 'trao-doi' ? <PartnerChat team={team} change={change} />
        : current === 'nhan-su' ? <Directory team={team} member={member} chat={openChat} />
        : <Tasks team={team} change={change} member={member} />}
    </div>
    <Feedback text={notice} />
    <Sheet open={Boolean(modal)} onOpenChange={open => { if (!open) setModal(undefined); }}>
      <SheetContent className="pt-sheet w-full gap-0 overflow-y-auto sm:max-w-md">
        {modal && <Editor key={modal.type} modal={modal} team={team} close={() => setModal(undefined)}
          change={apply} chat={openChat} assign={assign} />}
      </SheetContent>
    </Sheet>
  </div>;
}

function Board({ team, change, show, chat }: Props & { show: (modal: Modal) => void; chat: (room: string) => void }) {
  const reduce = useReducedMotion();
  const [onlyNew, filter] = useState(false);
  const previous = useRef(team.posts.length);
  useLayoutEffect(() => {
    if (team.posts.length > previous.current) filter(false);
    previous.current = team.posts.length;
  }, [team.posts.length]);
  const readers = contacts(team);
  const posts = team.posts.filter(post => !onlyNew || !post.seen.includes(team.actor));
  const online = team.people.filter(person => person.status === 'Đang trực');
  const tasks = outstanding(team, team.actor);
  return <div className="pt-board">
    <div className="pt-feed">
      <div className="pt-between">
        <h2 className="admin-section-title">Thông báo chung</h2>
        <div className="ns-segments" role="group" aria-label="Lọc thông báo">
          <Segment group="pt-news" active={!onlyNew} onClick={() => filter(false)}>Tất cả</Segment>
          <Segment group="pt-news" active={onlyNew} onClick={() => filter(true)}>Chưa đọc <NumberChange value={pending(team)} /></Segment>
        </div>
      </div>
      <AnimatePresence initial={false} mode="popLayout">
        {!posts.length && <motion.div key="empty" className="ns-list pt-empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.15 }}>
          <CircleCheck />{onlyNew ? 'Bạn đã đọc tất cả thông báo.' : 'Chưa có thông báo.'}
        </motion.div>}
        {posts.map(post => {
          const seen = post.seen.includes(team.actor);
          return <motion.article layout={reduce ? false : 'position'} key={post.id} className="ns-list pt-post"
            initial={reduce ? false : appear} animate={visible} exit={reduce ? { opacity: 0 } : appear}
            transition={reduce ? { duration: 0 } : spring} data-priority={post.urgent} data-seen={seen}>
            <div className="pt-between">
              <Identity person={find(team, post.author)} detail={'Toàn Dashboard · ' + time(post.at)} />
              {post.urgent && <span className="pt-priority"><Megaphone size={18} />Ưu tiên</span>}
            </div>
            <div><h3>{post.title}</h3><p>{post.text}</p></div>
            <div className="pt-foot">
              <button className="pt-receipts" aria-label={post.seen.length + '/' + readers.length + ' đã đọc'} onClick={() => show({ type: 'receipts', id: post.id })}>
                <span>{post.seen.slice(-3).map(id => <Avatar person={find(team, id)} key={id} />)}</span>
                <span><NumberChange value={post.seen.length} />/{readers.length} đã đọc</span>
                <ChevronRight size={14} aria-hidden />
              </button>
              <div className="pt-tools">
                <button className="pt-ack" disabled={seen} onClick={() => change(acknowledge(team, post.id))}>
                  {seen ? <><Tick />Đã đọc</> : <><Check size={15} />Xác nhận đã đọc</>}
                </button>
                {post.author === team.actor && <Button size="icon-sm" variant="ghost" className="text-muted-foreground" title="Thu hồi thông báo" aria-label={'Thu hồi thông báo ' + post.title} onClick={() => show({ type: 'withdraw', id: post.id })}><Trash2 /></Button>}
              </div>
            </div>
          </motion.article>;
        })}
      </AnimatePresence>
    </div>
    <aside className="pt-side">
      <section className="ns-list">
        <h2 className="admin-section-title"><UsersRound size={24} aria-hidden />Đang trực <span>{online.length}/{team.people.length}</span></h2>
        {online.map(person => <button className="pt-roster" key={person.id} onClick={() => show({ type: 'member', id: person.id })}>
          <Identity person={person} /><i aria-label="Đang trực" /><ChevronRight size={15} />
        </button>)}
        {!online.length && <p className="ns-hint">Chưa có người trực.</p>}
        <button className="pt-jump" onClick={() => route('nhan-su')}>Xem tất cả nhân sự<ArrowUpRight size={20} /></button>
      </section>
      <section className="ns-list">
        <h2 className="admin-section-title"><BriefcaseBusiness size={24} aria-hidden />Việc của tôi <span>{tasks.length}</span></h2>
        {tasks.slice(0, 3).map(task => <button key={task.id} className="pt-my-task" onClick={() => route('cong-viec')}><CircleCheck size={17} />{task.title}</button>)}
        {!tasks.length && <span className="ns-hint">Không có việc đang mở.</span>}
        <button className="pt-jump" onClick={() => chat('handover')}>Mở kênh bàn giao ca<MessagesSquare size={21} /></button>
      </section>
    </aside>
  </div>;
}

function Query({ value, set, label }: { value: string; set: (value: string) => void; label: string }) {
  return <div className="pt-search"><Search size={19} aria-hidden /><Input placeholder={label} aria-label={label} value={value} type="search" onChange={e => set(e.target.value)} /></div>;
}

function Directory({ team, member, chat }: { team: Team; member: (id: string) => void; chat: (room: string) => void }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('Tất cả');
  const previous = useRef(team.people.length);
  useLayoutEffect(() => {
    if (team.people.length > previous.current) { setQuery(''); setFilter('Tất cả'); }
    previous.current = team.people.length;
  }, [team.people.length]);
  const reduce = useReducedMotion();
  const matched = team.people.filter(person => normalized(person.name + ' ' + person.team).includes(normalized(query)));
  const people = matched.filter(person => filter === 'Tất cả' || filter === person.status);
  return <section className="ns-list pt-directory">
    <div className="pt-between">
      <h2 className="admin-section-title">Đội ngũ <NumberChange value={people.length} /></h2>
      <Query value={query} set={setQuery} label="Tìm tên hoặc bộ phận" />
    </div>
    <div className="ns-segments pt-filters" role="group" aria-label="Trạng thái ca trực">
      {['Tất cả', ...statuses].map(status => <Segment key={status} group="pt-people" active={status === filter} onClick={() => setFilter(status)}>
        {status !== 'Tất cả' && <i data-status={status} aria-hidden />}{status}
        <NumberChange value={status === 'Tất cả' ? matched.length : matched.filter(person => person.status === status).length} />
      </Segment>)}
    </div>
    <div className="pt-staff">
      <AnimatePresence initial={false} mode="popLayout">
        {people.map(person => <motion.div key={person.id} className="pt-member" layout={reduce ? false : 'position'}
          initial={reduce ? false : appear} animate={visible} exit={reduce ? { opacity: 0 } : appear} transition={reduce ? { duration: 0 } : spring}>
          <button onClick={() => member(person.id)}>
            <Identity person={person} />
            <span className="pt-shift" key={'shift-' + person.shift}><Clock3 size={15} aria-hidden />{shifts[person.shift]}</span>
            <span className="pt-state" data-status={person.status} key={person.status}>{person.status}</span>
            <span className="pt-load"><ListChecks size={16} aria-hidden />{outstanding(team, person.id).length} việc mở</span>
            <ChevronRight size={16} aria-hidden />
          </button>
          {person.id !== team.actor ? <Button className="pt-message" variant="ghost" size="icon" aria-label={'Nhắn cho ' + person.name} title="Nhắn riêng" onClick={() => chat(direct(person.id, team.actor))}><MessagesSquare /></Button>
            : <Button variant="ghost" size="icon" aria-label="Hồ sơ của tôi" onClick={() => member(person.id)}><EmployeeBadge /></Button>}
        </motion.div>)}
      </AnimatePresence>
      {!people.length && <div className="pt-empty"><Search size={19} />{team.people.length ? 'Không tìm thấy nhân sự phù hợp.' : 'Chưa có nhân sự.'}</div>}
    </div>
  </section>;
}

function Tasks({ team, change, member }: Props & { member: (id: string) => void }) {
  const [mine, setMine] = useState(false);
  const reduce = useReducedMotion();
  const board = useRef<HTMLDivElement>(null);
  const move = useRef<{ rects: Map<string, DOMRect>; id?: string; check?: boolean; dropped?: boolean; priority?: boolean } | null>(null);
  const today = vietnamToday();
  const tasks = team.tasks.filter(task => !mine || task.owner === team.actor);
  const completed = tasks.filter(task => task.stage === 'Hoàn tất').length;
  const added = useRef(team.tasks.length);

  useLayoutEffect(() => {
    const inserted = team.tasks.length > added.current ? team.tasks[0] : undefined;
    if (inserted && mine && inserted.owner !== team.actor) setMine(false);
    added.current = team.tasks.length;
    const previous = move.current ?? (inserted ? { rects: new Map<string, DOMRect>(), id: inserted.id, check: false } : null);
    move.current = null;
    if (!previous || !board.current) return;
    if (inserted && mine && inserted.owner !== team.actor) {
      move.current = previous;
      return;
    }
    const cards = [...board.current.querySelectorAll<HTMLElement>('[data-task]')];
    const target = cards.find(card => card.dataset.task === previous.id);
    if (previous.priority) target?.focus({ preventScroll: true });
    else target?.querySelector<HTMLElement>(previous.check ? '.pt-complete' : '[role=combobox]')?.focus({ preventScroll: true });
    const viewport = board.current.closest('.ns-scroll')?.getBoundingClientRect();
    const bounds = target?.getBoundingClientRect();
    const reveal = viewport && bounds && (bounds.top < viewport.top || bounds.bottom > viewport.bottom);
    if (reveal) target?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    if (reduce) return;
    const movements = cards.map(card => ({ card, before: previous.rects.get(card.dataset.task!), after: card.getBoundingClientRect() }));
    const animations = movements.flatMap(({ card, before, after }) => {
      if (!before) {
        if (previous.id && card !== target) return [];
        return [animate(card, { opacity: [0.35, 1], transform: ['translateY(7px) scale(.98)', 'translateY(0px) scale(1)'] }, spring)];
      }
      if (reveal && card !== target) return [];
      const x = before.x - after.x + (before.width - after.width) / 2;
      const y = Math.max(-window.innerHeight, Math.min(window.innerHeight, before.y - after.y + (before.height - after.height) / 2));
      const landing = previous.dropped && card === target;
      if (!landing && Math.abs(x) + Math.abs(y) < 1) return [];
      const from = 'translate(' + x + 'px,' + y + 'px) scale(' + (landing ? before.width / after.width : 1) + ')';
      return [animate(card, { transform: [from, 'translate(0px,0px) scale(1)'] }, landing ? taskSpring : spring)];
    });
    if (target) target.style.zIndex = '2';
    const settle = () => { if (target) target.style.removeProperty('z-index'); };
    void Promise.all(animations).then(settle);
    return () => { for (const animation of animations) animation.complete(); settle(); };
  }, [team.tasks, team.actor, reduce, mine]);

  function positions() {
    const rects = new Map<string, DOMRect>();
    board.current?.querySelectorAll<HTMLElement>('[data-task]').forEach(card => rects.set(card.dataset.task!, card.getBoundingClientRect()));
    return rects;
  }

  function scope(value: boolean) {
    if (mine === value) return;
    move.current = { rects: positions() };
    setMine(value);
  }

  const drag = useTaskDrag(team, mine, (id, stage, before, rect) => {
    const next = moveTask(team, id, stage, before, mine);
    if (next === team) return false;
    move.current = { id, rects: positions().set(id, rect), dropped: true };
    change(next);
    return true;
  });

  function update(id: string, stage: string, check: boolean) {
    const next = moveTask(team, id, stage);
    if (next === team) return;
    move.current = { id, rects: positions(), check };
    change(next);
  }

  return <>
    <div className="pt-tracker">
      <Meter value={completed} total={tasks.length} />
      <div><h2 className="admin-section-title">Tiến độ công việc</h2>
        <p aria-live="polite"><NumberChange value={completed} />/{tasks.length} hoàn tất · {tasks.length - completed} việc còn lại</p>
      </div>
      <div className="ns-segments" role="group" aria-label="Phạm vi công việc">
        <Segment active={!mine} group="scope" onClick={() => scope(false)}>Toàn đội</Segment>
        <Segment active={mine} group="scope" onClick={() => scope(true)}>Của tôi</Segment>
      </div>
    </div>
    <div className="pt-kanban" ref={board}>{stages.map((stage, index) => {
      const items = tasks.filter(task => task.stage === stage);
      const done = index === 2;
      return <section key={stage} className="pt-column" data-stage={index} data-status={stage}>
        <h3>{stage}<NumberChange value={items.length} /></h3>
        {items.map((task, position) => {
          const person = find(team, task.owner);
          const editable = team.actor === task.owner || team.actor === team.manager;
          return <article key={task.id} className="ns-list pt-task" data-task={task.id} data-movable={editable}
            tabIndex={editable && items.length > 1 ? 0 : undefined}
            aria-label={task.title + ' · Vị trí ' + (position + 1) + ' trên ' + items.length}
            aria-keyshortcuts={editable && items.length > 1 ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
            onKeyDown={event => {
              if (!editable || !event.altKey || event.target !== event.currentTarget) return;
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
              event.preventDefault();
              const up = event.key === 'ArrowUp';
              if (!items[position + (up ? -1 : 1)]) return;
              const next = moveTask(team, task.id, stage, items[position + (up ? -1 : 2)]?.id ?? null, mine);
              if (next === team) return;
              move.current = { id: task.id, rects: positions(), priority: true };
              change(next);
            }}
            onPointerDown={editable ? drag : undefined}>
            <div className="pt-task-head">
              <button type="button" className="pt-complete" role="checkbox" aria-checked={done} aria-label={'Hoàn tất ' + task.title}
                disabled={!editable} title={editable ? (done ? 'Mở lại công việc' : 'Đánh dấu hoàn tất') : 'Chỉ người phụ trách và quản lý có thể cập nhật'}
                onClick={() => update(task.id, done ? task.resume ?? 'Cần làm' : 'Hoàn tất', true)}>
                <span>{done && <Tick />}</span>
              </button>
              <strong>{task.title}</strong>
              {editable && <span className="pt-grip" aria-hidden title="Kéo để xếp ưu tiên hoặc chuyển cột · Esc để hủy · Alt + ↑/↓ để xếp bằng bàn phím"><GripVertical size={17} /></span>}
            </div>
            <div className="pt-between">
              {person.id === team.manager ? <span className="pt-task-owner"><Avatar person={person} />{person.name}</span>
                : <button onClick={() => member(person.id)} className="pt-task-owner"><Avatar person={person} />{person.name}</button>}
              <small data-late={!done && task.due < today}><Clock3 size={17} />{task.due === today ? 'Hôm nay' : displayDay(task.due)}</small>
            </div>
            {editable && <SelectMenu label={'Tiến độ ' + task.title} value={task.stage} options={stages.map(value => ({ value, label: value }))}
              onChange={value => update(task.id, value, false)} />}
          </article>;
        })}
        {!items.length && <p className="pt-empty">Chưa có việc</p>}
      </section>;
    })}</div>
  </>;
}

function Panel({ title, description, children, icon: Icon = UsersRound }: { icon?: typeof UsersRound; title: string; description: string; children: ReactNode }) {
  return <>
    <SheetHeader className="border-b px-6 py-5 pr-16">
      <SheetTitle><Icon size={24} />{title}</SheetTitle>
      <SheetDescription>{description}</SheetDescription>
    </SheetHeader>
    <div className="ns-detail-body pt-editor">{children}</div>
  </>;
}

function Choices({ title, labels, value, choose }: { title: string; labels: readonly string[]; value: number; choose: (index: number) => void }) {
  const group = useId();
  const reduce = useReducedMotion();
  return <fieldset><legend>{title}</legend><div>
    {labels.map((label, index) => <button type="button" key={label} aria-pressed={index === value} onClick={() => choose(index)}>
      {index === value && <motion.span aria-hidden className="pt-selected" layoutId={reduce ? undefined : group} transition={spring} />}
      {label}<span className="pt-choice-tick">{index === value && <Tick />}</span>
    </button>)}
  </div></fieldset>;
}

function Editor({ modal, team, change, chat, close, assign }: Props & {
  modal: Modal; chat: (room: string) => void; close: () => void; assign: (id: string) => void;
}) {
  const manager = team.actor === team.manager;
  const participants = contacts(team);
  const person = modal.type === 'member' ? team.people.find(item => item.id === modal.id) : undefined;
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [urgent, setUrgent] = useState(0);
  const [owner, setOwner] = useState(modal.type === 'assign' ? participants.findIndex(item => item.id === modal.id) : 0);
  const [due, setDue] = useState(0);
  const [shift, setShift] = useState(person?.shift ?? 0);
  const [status, setStatus] = useState(person ? statuses.indexOf(person.status) : 2);
  const [department, setDepartment] = useState(0);
  if (modal.type === 'add') {
    const teams = ['Điều phối', 'Chăm sóc khách hàng', 'Tài chính', 'Vận hành'];
    const name = title.trim().replace(/\s+/gu, ' ');
    const duplicate = participants.some(item => normalized(item.name) === normalized(name));
    return <Panel title="Thêm nhân sự" description="Hồ sơ chỉ có trong tab này. Không tạo tài khoản hay cấp quyền Dashboard.">
      <form onSubmit={e => {
        e.preventDefault();
        if (!manager || !name || duplicate) return;
        const item: Member = { id: crypto.randomUUID(), name, team: teams[department]!, color: 'iris', shift, status: 'Ngoài ca' };
        change({ ...team, people: [item, ...team.people] });
      }}>
        <label>Tên hiển thị<Input required maxLength={36} value={title} onChange={e => setTitle(e.target.value)} placeholder="Nhập họ tên" /></label>
        {duplicate && <p role="alert">Tên này đã có trong đội. Hãy thêm tên đệm để dễ phân biệt.</p>}
        <Choices title="Bộ phận" labels={teams} value={department} choose={setDepartment} />
        <Choices title="Ca làm việc hôm nay" labels={shifts} value={shift} choose={setShift} />
        <Button disabled={!name || duplicate}><Plus />Thêm vào đội</Button>
      </form>
    </Panel>;
  }
  if (modal.type === 'reset') return <Panel icon={RefreshCcw} title="Xóa dữ liệu trong tab?" description="Xóa nhân sự, tin nhắn, thông báo và công việc của Đối tác trong tab này. Không thể hoàn tác.">
    <Button variant="destructive" onClick={() => { change(startPreview(team.manager)); route('bang-tin'); }}>Xóa dữ liệu trong tab</Button>
    <Button variant="outline" onClick={close}>Hủy</Button>
  </Panel>;
  if (modal.type === 'withdraw') {
    const post = team.posts.find(item => item.id === modal.id && item.author === team.actor);
    if (!post) return null;
    return <Panel icon={Megaphone} title="Thu hồi thông báo?" description={post.title}>
      <p>Thông báo và danh sách xác nhận đã đọc sẽ được gỡ khỏi bảng tin trong tab này.</p>
      <Button variant="destructive" onClick={() => change({ ...team, posts: team.posts.filter(item => item.id !== post.id) })}>Thu hồi thông báo</Button>
      <Button variant="outline" onClick={close}>Hủy</Button>
    </Panel>;
  }
  if (modal.type === 'receipts') {
    const post = team.posts.find(item => item.id === modal.id)!;
    return <Panel title="Xác nhận đã đọc" description={post.title}>
      {participants.map(item => <div key={item.id} className="pt-between"><Identity person={item} />
        {post.seen.includes(item.id) ? <span className="pt-confirm"><CheckCheck size={15} />Đã đọc</span> : <small>Chưa đọc</small>}
      </div>)}
    </Panel>;
  }
  if (modal.type === 'post') return <Panel icon={Megaphone} title="Đăng thông báo" description="Chỉ hiển thị trong tab này. Không gửi thông báo đến tài khoản khác.">
    <form onSubmit={e => {
      e.preventDefault();
      if (!title.trim() || !text.trim() || !manager) return;
      const post = { id: crypto.randomUUID(), author: team.actor, at: Date.now(), title: title.trim(), text: text.trim(), urgent: Boolean(urgent), seen: [team.actor] };
      change({ ...team, posts: [post, ...team.posts] });
    }}>
      <label>Tiêu đề<Input required maxLength={100} value={title} onChange={e => setTitle(e.target.value)} placeholder="Nhập tiêu đề" /></label>
      <label>Nội dung<textarea rows={6} value={text} onChange={e => setText(e.target.value)} maxLength={1800} required placeholder="Điều cả đội cần biết…" /></label>
      <Choices title="Mức độ" labels={['Thông thường', 'Ưu tiên']} value={urgent} choose={setUrgent} />
      <Button disabled={!title.trim() || !text.trim()}><Megaphone />Đăng lên bảng tin</Button>
    </form>
  </Panel>;
  if (modal.type === 'assign') return <Panel icon={ListChecks} title={manager ? 'Giao việc' : 'Thêm việc của tôi'} description="Công việc chỉ hiển thị trong tab này.">
    <form onSubmit={e => {
      e.preventDefault();
      if (!title.trim()) return;
      const task = { id: crypto.randomUUID(), owner: manager ? participants[owner]!.id : team.actor, title: title.trim(), due: vietnamToday(Date.now() + due * dayMs), stage: stages[0] };
      change({ ...team, tasks: [task, ...team.tasks] });
      route('cong-viec');
    }}>
      <label>Công việc<Input maxLength={120} required value={title} onChange={e => setTitle(e.target.value)} placeholder="Nhập việc cần làm" /></label>
      {manager && <Choices title="Người phụ trách" labels={participants.map(item => item.name)} value={owner} choose={setOwner} />}
      <Choices title="Hạn hoàn thành" labels={['Hôm nay', 'Ngày mai', 'Ngày kia']} value={due} choose={setDue} />
      <Button disabled={!title.trim()}><Plus />{manager ? 'Giao việc' : 'Thêm việc'}</Button>
    </form>
  </Panel>;
  if (!person) return null;
  return <Panel icon={EmployeeBadge} title="Hồ sơ nhân sự" description="Lịch trực hôm nay và các việc đang phụ trách.">
    <Identity person={person} />
    {manager ? <Choices title="Ca làm việc" labels={shifts} value={shift} choose={value => { setShift(value); if (value === 3) setStatus(2); }} /> : <p>{shifts[shift]}</p>}
    {(manager || person.id === team.actor) && shift !== 3 ? <Choices title="Trạng thái" labels={statuses} value={status} choose={setStatus} /> : <span>{statuses[status]}</span>}
    {(manager || person.id === team.actor) && <Button disabled={person.shift === shift && statuses[status] === person.status} onClick={() => change({ ...team,
      people: team.people.map(item => item.id === person.id ? { ...person, shift, status: statuses[status]! } : item) })}>Lưu ca trực</Button>}
    <section><h3>Việc đang mở · {outstanding(team, person.id).length}</h3>
      {outstanding(team, person.id).map(task => <p key={task.id}>{task.title} · {task.stage}</p>)}
    </section>
    {manager && <Button variant="secondary" onClick={() => assign(person.id)}><ListChecks />Giao việc</Button>}
    {person.id !== team.actor && <Button variant="outline" onClick={() => chat(direct(person.id, team.actor))}><MessagesSquare />Nhắn riêng</Button>}
  </Panel>;
}
