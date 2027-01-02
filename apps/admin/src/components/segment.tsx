import { motion, useReducedMotion } from 'motion/react';
import type { ReactNode } from 'react';

export function Segment({ group, active, onClick, children }: {
  group: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const reduce = useReducedMotion();
  return <button type="button" aria-pressed={active} onClick={onClick}>
    {active && <motion.span aria-hidden className="ns-thumb" layoutId={reduce ? undefined : group}
      transition={{ duration: 0.21, ease: [0.2, 0.75, 0.25, 1] }} />}
    {children}
  </button>;
}
