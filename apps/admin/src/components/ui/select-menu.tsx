'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useFloatingPanel } from './use-floating-panel';
import { createPortal } from 'react-dom';
import { Check, ChevronsUpDown } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

type Props = {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  icon?: ReactNode;
  name?: string;
  disabled?: boolean;
  placeholder?: string;
  required?: boolean;
};

const folded = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');

export function SelectMenu({ label, value, options, onChange, icon, name, disabled, placeholder, required }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const reduced = useReducedMotion();
  const [cursor, setCursor] = useState<number | null>(null);
  const selected = options.findIndex(option => option.value === value);
  const open = cursor !== null && !disabled;
  const current = options[selected];

  useFloatingPanel(open, trigger, list, () => setCursor(null));

  useEffect(() => {
    if (cursor !== null && list.current) {
      const menu = list.current;
      const option = menu.children[cursor] as HTMLElement | undefined;
      if (!option) return;
      if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop - 5;
      if (option.offsetTop + option.offsetHeight > menu.scrollTop + menu.clientHeight) {
        menu.scrollTop = option.offsetTop + option.offsetHeight - menu.clientHeight + 5;
      }
    }
  }, [cursor]);

  function choose(index: number) {
    if (disabled || !options[index]) return;
    setCursor(null);
    trigger.current?.focus({ preventScroll: true });
    if (options[index].value !== value) onChange(options[index].value);
  }

  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Tab') { setCursor(null); return; }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const last = options.length - 1;
    switch (event.key) {
      case 'Escape':
        if (!open) return;
        event.stopPropagation();
        setCursor(null);
        break;
      case 'Enter': case ' ':
        if (cursor === null) setCursor(Math.max(selected, 0));
        else choose(cursor);
        break;
      case 'Home': setCursor(0); break;
      case 'End': setCursor(last); break;
      case 'ArrowDown': setCursor(cursor === null ? Math.max(selected, 0) : Math.min(last, cursor + 1)); break;
      case 'ArrowUp': setCursor(cursor === null ? (selected < 0 ? last : selected) : Math.max(0, cursor - 1)); break;
      default: {
        if (event.key.length !== 1) return;
        const now = Date.now();
        const text = (now - typed.current.at < 700 ? typed.current.text : '') + folded(event.key);
        typed.current = { text, at: now };
        const match = options.findIndex(option => folded(option.label).startsWith(text));
        if (match >= 0) setCursor(match);
      }
    }
    event.preventDefault();
  }

  return <>
    <button ref={trigger} type="button" role="combobox" aria-haspopup="listbox" aria-label={label}
      aria-controls={open ? id : undefined} aria-expanded={open} aria-required={required} disabled={disabled}
      aria-activedescendant={open ? id + '-' + cursor : undefined} className="ns-picker"
      onKeyDown={keyDown} onClick={() => setCursor(open ? null : Math.max(selected, 0))}>
      {icon}<span>{current?.label ?? placeholder}</span><ChevronsUpDown size={15} aria-hidden />
    </button>
    {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
    {typeof document !== 'undefined' && createPortal(<AnimatePresence>
      {open && <motion.div id={id} ref={list} role="listbox" aria-label={label} className="ns-menu"
        initial={{ opacity: 0, scale: reduced ? 1 : 0.96 }}
        animate={{ opacity: 1, scale: 1, transition: reduced ? { duration: 0 } : { type: 'spring', bounce: 0, duration: 0.23 } }}
        exit={{ opacity: 0, scale: reduced ? 1 : 0.98, pointerEvents: 'none', transition: { duration: reduced ? 0 : 0.1 } }}>
        {options.map((option, i) => <div id={id + '-' + i} key={option.value} role="option"
          aria-selected={i === selected} data-highlight={cursor === i}
          onMouseDown={event => event.preventDefault()} onPointerMove={event => { if (event.pointerType === 'mouse' && cursor !== i) setCursor(i); }}
          onClick={event => { event.preventDefault(); choose(i); }}>
          <Check size={16} strokeWidth={2.4} aria-hidden />{option.label}
        </div>)}
      </motion.div>}
    </AnimatePresence>, document.body)}
  </>;
}
