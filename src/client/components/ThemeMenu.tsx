import { Check, Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import { useAppearance, type AppearancePreference } from '../appearance';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/messages';
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger,
} from './liquid-glass/glass-dropdown-menu';

const OPTIONS: Array<{ value: AppearancePreference; label: MessageKey; Icon: LucideIcon }> = [
  { value: 'light', label: '浅色', Icon: Sun },
  { value: 'dark', label: '深色', Icon: Moon },
  { value: 'system', label: '跟随系统', Icon: Monitor },
];

/**
 * Header-level appearance control. In DSH it writes the same shared theme preference that
 * Settings → General → Appearance owns, so both surfaces stay in sync (including `system`).
 */
export function ThemeMenu() {
  const { t } = useI18n();
  const appearance = useAppearance();
  if (!appearance?.setPreference) return null;
  const current = OPTIONS.find((option) => option.value === appearance.preference);
  const shown = current ?? OPTIONS.find((option) => option.value === appearance.scheme) ?? OPTIONS[2]!;
  const Icon = shown.Icon;
  return (
    <GlassDropdownMenu>
      <GlassDropdownMenuTrigger
        className="fbd-theme-trigger"
        aria-label={t('外观：{label}', { label: t(shown.label) })}
        title={t('切换界面外观')}
        data-testid="theme-menu-trigger"
      >
        <Icon size={15} aria-hidden />
        <span className="fbd-theme-label">{t(shown.label)}</span>
      </GlassDropdownMenuTrigger>
      <GlassDropdownMenuContent
        align="end"
        sideOffset={6}
        collisionPadding={12}
        className="fbd-theme-menu"
        data-testid="theme-menu"
      >
        {OPTIONS.map((option) => {
          const OptionIcon = option.Icon;
          const checked = appearance.preference === option.value;
          return (
            <GlassDropdownMenuItem
              key={option.value}
              role="menuitemradio"
              aria-checked={checked}
              className={checked ? 'fbd-theme-option is-selected' : 'fbd-theme-option'}
              data-testid={`theme-option-${option.value}`}
              onSelect={() => appearance.setPreference?.(option.value)}
            >
              <OptionIcon size={15} aria-hidden />
              <span>{t(option.label)}</span>
              {checked ? <Check size={14} aria-hidden className="ml-auto" /> : null}
            </GlassDropdownMenuItem>
          );
        })}
      </GlassDropdownMenuContent>
    </GlassDropdownMenu>
  );
}
