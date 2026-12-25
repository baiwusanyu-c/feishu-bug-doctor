'use client';

// A liquid-glass select for the board's date-hour filter. It keeps the same trigger and glass
// surface as GlassSelect, but windows its option list: only rows near the current scroll
// position are mounted, and older buckets load a page at a time when the list nears its end.

import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select';
import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { GlassPopupAnchor, GlassPopupSurface, useGlassPopup } from './liquid-glass/glass-popup';

export interface TimeBucketOption {
  value: string;
  /** Plain text used by the select for its trigger and typeahead. */
  text: string;
  /** Rich option content. */
  label: ReactNode;
}

export interface TimeBucketSelectProps {
  label: ReactNode;
  options: TimeBucketOption[];
  value: string;
  onValueChange?: (value: string) => void;
  triggerTestId?: string;
  className?: string;
  pageSize?: number;
}

const ROW_HEIGHT = 40;
const VIEWPORT_HEIGHT = 288;
const OVERSCAN = 4;
const DEFAULT_PAGE_SIZE = 20;

export function visibleRange(scrollTop: number, height: number, count: number): { start: number; end: number } {
  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(count, Math.ceil((scrollTop + height) / ROW_HEIGHT) + OVERSCAN);
  return { start, end };
}

export function scrollTopForRow(index: number, scrollTop: number, height: number): number {
  const top = index * ROW_HEIGHT;
  if (top < scrollTop) return top;
  if (top + ROW_HEIGHT > scrollTop + height) return top + ROW_HEIGHT - height;
  return scrollTop;
}

export function TimeBucketSelect({
  label,
  options,
  value,
  onValueChange,
  triggerTestId,
  className = '',
  pageSize = DEFAULT_PAGE_SIZE,
}: TimeBucketSelectProps) {
  const popup = useGlassPopup({ matchWidth: true });
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [limit, setLimit] = useState(pageSize);

  const optionByValue = useMemo(() => new Map(options.map((option) => [option.value, option])), [options]);
  const allItems = useMemo(() => options.map((option) => ({ value: option.value, label: option.text })), [options]);
  // The selected bucket must remain displayable even if it sits past the currently loaded page.
  const items = useMemo(() => {
    const head = allItems.slice(0, limit);
    if (value && !head.some((item) => item.value === value)) {
      const current = allItems.find((item) => item.value === value);
      if (current) return [current, ...head];
    }
    return head;
  }, [allItems, limit, value]);

  const count = items.length;
  const height = Math.min(VIEWPORT_HEIGHT, Math.max(ROW_HEIGHT, count * ROW_HEIGHT));

  const handleScroll = (el: HTMLDivElement): void => {
    setScrollTop(el.scrollTop);
    if (limit < options.length && el.scrollTop + el.clientHeight >= el.scrollHeight - ROW_HEIGHT * 2) {
      setLimit((current) => Math.min(options.length, current + pageSize));
    }
  };

  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next: unknown) => onValueChange?.(String(next ?? ''))}
      onOpenChange={(open) => {
        if (open) setScrollTop(0);
      }}
      onHighlight={(_, details) => {
        const el = scroller.current;
        if (!el) return;
        el.scrollTop = scrollTopForRow(details.index, el.scrollTop, el.clientHeight);
      }}
    >
      <div className={`flex w-64 flex-col gap-2 ${className}`}>
        <SelectLabel className="text-sm font-medium text-neutral-900 dark:text-white">{label}</SelectLabel>
        <SelectTrigger
          data-testid={triggerTestId}
          data-glass-host=""
          className="flex h-12 w-full cursor-pointer items-center justify-between rounded-full border border-black/10 bg-white/60 pr-4 pl-5 text-[15px] font-medium text-neutral-900 outline-none select-none focus-visible:ring-2 focus-visible:ring-[#3291FF] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/15 dark:bg-white/10 dark:text-white data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900"
        >
          <GlassPopupAnchor popup={popup} />
          <SelectValue />
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-4 shrink-0 opacity-60"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </SelectTrigger>
      </div>
      <SelectContent
        data-glass-popup=""
        data-glass-skip=""
        sideOffset={12}
        className="rounded-3xl p-1.5 text-[15px] text-neutral-900 outline-none data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900"
      >
        <GlassPopupSurface popup={popup} />
        <div
          ref={scroller}
          onScroll={(event) => handleScroll(event.currentTarget)}
          className="fbd-time-bucket-scroller"
          style={{ height, overflowY: 'auto' }}
        >
          <SelectList className="relative rounded-[18px] outline-none">
            {(state) => {
              const list = state.items as Array<{ value: string; label: string }>;
              const { start, end } = visibleRange(scrollTop, height, list.length);
              return (
                <div style={{ height: list.length * ROW_HEIGHT, position: 'relative' }}>
                  {list.slice(start, end).map((item, offset) => {
                    const index = start + offset;
                    const option = optionByValue.get(item.value);
                    return (
                      <SelectItem
                        key={item.value}
                        value={item.value}
                        label={item.label}
                        index={index}
                        style={
                          {
                            position: 'absolute',
                            left: 0,
                            right: 0,
                            top: index * ROW_HEIGHT,
                            height: ROW_HEIGHT,
                            '--glass-i': index,
                          } as CSSProperties
                        }
                        className="relative flex h-10 cursor-pointer items-center rounded-2xl px-3.5 font-medium outline-none select-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-40 data-[highlighted]:bg-black/8 data-[selected]:font-semibold dark:data-[highlighted]:bg-white/12"
                      >
                        {option?.label ?? item.label}
                      </SelectItem>
                    );
                  })}
                </div>
              );
            }}
          </SelectList>
        </div>
        {limit < options.length && (
          <div className="fbd-time-bucket-more px-3.5 pt-1.5 pb-1 text-xs opacity-60">
            {Math.min(limit, options.length)} / {options.length}
          </div>
        )}
      </SelectContent>
    </Select>
  );
}

export default TimeBucketSelect;
