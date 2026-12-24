import { LoaderCircle } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { GlassButton, type GlassButtonProps, type GlassButtonSize } from './liquid-glass/glass-button';
import { cn } from '../lib/format';

export type ActionTone = 'primary' | 'clear' | 'danger' | 'success';

export interface ActionButtonProps extends Omit<GlassButtonProps, 'children' | 'size' | 'material'> {
  tone?: ActionTone;
  size?: GlassButtonSize;
  children?: ReactNode;
  loading?: boolean;
}

const TONE_CLASS: Record<ActionTone, string> = {
  primary: 'fbd-gbtn-primary bg-[#2d5cf2] text-white shadow-[0_10px_26px_rgba(45,92,242,0.32)] dark:bg-[#3f63f3]',
  clear: 'fbd-gbtn-clear',
  danger: 'fbd-gbtn-danger bg-[#d92d20] text-white shadow-[0_10px_26px_rgba(217,45,32,0.28)] dark:bg-[#e5483a]',
  success: 'fbd-gbtn-success text-[var(--fbd-fg-success)]',
};

/** Primary and destructive actions use a tinted glass body; quiet actions stay clear. */
export function actionMaterial(tone: ActionTone): 'tinted' | 'clear' {
  return tone === 'primary' || tone === 'danger' ? 'tinted' : 'clear';
}

/**
 * Thin semantic wrapper over the real liquid-glass GlassButton: it only picks the material and
 * the documented background/text class hooks. No engine, shader or button internals are replaced.
 */
export function ActionButton({
  tone = 'clear',
  size = 'sm',
  children,
  loading = false,
  className,
  disabled,
  icon,
  iconPosition = 'start',
  ...rest
}: ActionButtonProps) {
  return (
    <GlassButton
      size={size}
      material={actionMaterial(tone)}
      className={cn('fbd-gbtn', TONE_CLASS[tone], className)}
      disabled={disabled || loading}
      icon={loading ? <LoaderCircle className="animate-spin" aria-hidden /> : icon}
      iconPosition={iconPosition}
      {...rest}
    >
      <span className="fbd-gbtn-label">{children}</span>
    </GlassButton>
  );
}

export interface TextButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: 'muted' | 'danger' | 'brand';
}

/** Low-emphasis inline text action (忽略 / 收起 / 查看). Not a primary control surface. */
export function TextButton({ tone = 'muted', className, type = 'button', ...rest }: TextButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'fbd-text-btn',
        tone === 'muted' && 'link-muted',
        tone === 'brand' && 'link',
        tone === 'danger' && 'fbd-text-btn-danger',
        className,
      )}
      {...rest}
    />
  );
}
