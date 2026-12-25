import { MoreHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n';
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from './liquid-glass/glass-dropdown-menu';

export interface RowMenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
  separatorBefore?: boolean;
}

/** The row-overflow menu. Trigger is the quiet icon button the boards draw; the list is real glass. */
export function RowMenu({ items, ariaLabel }: { items: RowMenuItem[]; ariaLabel?: string }) {
  const { t } = useI18n();
  return (
    <GlassDropdownMenu over="center">
      {/*
        Do NOT use `asChild` here: the asChild branch of GlassDropdownMenuTrigger omits the
        GlassPopupAnchor, so the glass popup measures 0×0 and its [data-glass-list] stays at
        opacity 0 — the menu exists in the DOM but is invisible. The stock trigger carries the
        anchor; we only shrink it into the quiet 28px icon button with `fbd-row-menu-trigger`.
      */}
      <GlassDropdownMenuTrigger
        className="fbd-row-menu-trigger !h-7 !w-7 !min-w-0 !gap-0 !p-0"
        aria-label={ariaLabel ?? t('更多操作')}
      >
        <MoreHorizontal size={16} aria-hidden />
      </GlassDropdownMenuTrigger>
      <GlassDropdownMenuContent align="end" sideOffset={6}>
        {items.map((item, index) => (
          <RowMenuItemView key={`${item.label}-${index}`} item={item} />
        ))}
      </GlassDropdownMenuContent>
    </GlassDropdownMenu>
  );
}

function RowMenuItemView({ item }: { item: RowMenuItem }) {
  return (
    <>
      {item.separatorBefore && <GlassDropdownMenuSeparator />}
      <GlassDropdownMenuItem
        destructive={item.destructive}
        onSelect={() => {
          item.onSelect();
        }}
      >
        {item.icon}
        {item.label}
      </GlassDropdownMenuItem>
    </>
  );
}
