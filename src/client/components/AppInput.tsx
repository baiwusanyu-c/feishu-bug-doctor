import type { GlassOptics } from './liquid-glass/glass-layer';
import { GlassInput, type GlassInputProps } from './liquid-glass/glass-input';
import { cn } from '../lib/format';

/**
 * Product-wide text field: the real liquid-glass GlassInput with the kit's heavy cast shadow
 * turned off through its documented `optics` prop. We only tune the material; the engine,
 * shader, accessibility and clear-droplet behaviour stay untouched.
 */
export const APP_INPUT_OPTICS: GlassOptics = {
  shadow: 0,
  shadowSoftness: 0,
  shadowOffset: 0,
  shadowFlush: true,
};

export function AppInput({ optics, className, ...rest }: GlassInputProps) {
  return <GlassInput {...rest} optics={{ ...APP_INPUT_OPTICS, ...optics }} className={cn('fbd-input', className)} />;
}

export default AppInput;
