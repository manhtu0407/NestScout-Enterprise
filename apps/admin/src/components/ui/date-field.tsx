import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { calendarDate, dayMs, displayDay, monthDays, shiftMonth, vietnamToday } from '@/lib/calendar';
import { useFloatingPanel } from './use-floating-panel';

export function DateField({ label, name }: { label: string; name: string }) {
  const anchor = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [value, setValue] = useState('');
  const [cursor, setCursor] = useState('');
  const [open, setOpen] = useState(false);
  const reduced = useReducedMotion();
  const iso = calendarDate(value);
  const today = vietnamToday();
  const current = cursor || iso || today;
  useFloatingPanel(open, anchor, panel, () => setOpen(false), 400);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function choose(day: string) {
    setValue(displayDay(day));
    close();
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const delta = moves[event.key];
    if (delta === undefined && event.key !== 'PageUp' && event.key !== 'PageDown') return;
    event.preventDefault();
    const next = delta === undefined ? shiftMonth(current, event.key === 'PageUp' ? -1 : 1)
      : new Date(Date.parse(current) + delta * dayMs).toISOString().slice(0, 10);
    if (calendarDate(next)) {
      setCursor(next);
      requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus());
    }
  }

  return <div className="ns-date">
    <label htmlFor={id}>{label}</label>
    <div ref={anchor}>
      <input id={id} type="text" name={name} placeholder="dd/mm/yyyy" value={value} autoComplete="off"
        inputMode="numeric" aria-invalid={value.length >= 8 && iso === null} onChange={event => setValue(event.target.value)}
        onBlur={() => { if (iso) setValue(displayDay(iso)); }} />
      <button ref={trigger} aria-label={'Chọn ' + label.toLowerCase()} type="button" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => {
          if (open) return close();
          setCursor(iso || today);
          setOpen(true);
          requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus({ preventScroll: true }));
        }}><CalendarDays size={16} aria-hidden /></button>
    </div>
    {typeof document !== 'undefined' && createPortal(<AnimatePresence>
      {open && <motion.div ref={panel} role="dialog" aria-label={label} className="ns-menu ns-calendar" onKeyDown={navigate}
        initial={{ opacity: 0, scale: reduced ? 1 : 0.96 }}
        animate={{ opacity: 1, scale: 1, transition: reduced ? { duration: 0 } : { type: 'spring', duration: 0.22, bounce: 0 } }}
        exit={{ opacity: 0, pointerEvents: 'none', transition: { duration: reduced ? 0 : 0.1 } }}>
        <header>
          <strong aria-live="polite">Tháng {Number(current.slice(5, 7))} năm {current.slice(0, 4)}</strong>
          <button type="button" aria-label="Tháng trước" disabled={current.startsWith('2000-01')} onClick={() => setCursor(shiftMonth(current, -1))}><ChevronLeft size={17} /></button>
          <button type="button" aria-label="Tháng sau" disabled={current.startsWith('9999-12')} onClick={() => setCursor(shiftMonth(current, 1))}><ChevronRight size={17} /></button>
        </header>
        <div className="ns-week">
          {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(day => <small key={day}>{day}</small>)}
          {monthDays(current).map((day, i) => day ?
            <button type="button" key={day} aria-label={displayDay(day)} aria-pressed={day === iso} aria-current={day === today ? 'date' : undefined}
              tabIndex={day === current ? 0 : -1} onClick={() => choose(day)}>{Number(day.slice(-2))}</button>
            : <span aria-hidden key={i} />)}
        </div>
        <footer>
          <button type="button" onClick={() => choose('')}>Xóa ngày</button>
          <button type="button" onClick={() => choose(today)}>Hôm nay</button>
        </footer>
      </motion.div>}
    </AnimatePresence>, document.body)}
  </div>;
}
