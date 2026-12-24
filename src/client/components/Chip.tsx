import type { ReactNode } from 'react';
import type { ChipTone } from '../types';
import { cn } from '../lib/format';

const TONE_CLASS: Record<ChipTone, string> = {
  green: 'chip-green',
  amber: 'chip-amber',
  red: 'chip-red',
  blue: 'chip-blue',
  neutral: 'chip-neutral',
  outline: 'chip-outline',
  brand: 'chip-brand',
  orange: 'fbd-chip-orange',
};

export interface ChipProps {
  tone?: ChipTone;
  children: ReactNode;
  dot?: boolean;
  icon?: ReactNode;
  className?: string;
  title?: string;
}

/** Flat semantic status chip — deliberately not a glass control (status must scan quickly). */
export function Chip({ tone = 'neutral', children, dot = false, icon, className, title }: ChipProps) {
  return (
    <span className={cn('chip', TONE_CLASS[tone], className)} title={title}>
      {dot && <span className="dot" aria-hidden />}
      {icon}
      {children}
    </span>
  );
}
