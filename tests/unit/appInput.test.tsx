import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { APP_INPUT_OPTICS, AppInput } from '../../src/client/components/AppInput';

describe('AppInput (product-wide GlassInput)', () => {
  it('turns off the liquid-glass cast shadow through the documented optics prop', () => {
    expect(APP_INPUT_OPTICS).toMatchObject({ shadow: 0, shadowSoftness: 0, shadowOffset: 0 });
  });

  it('renders the real GlassInput host with the fbd-input no-shadow hook', () => {
    render(<AppInput aria-label="测试输入" placeholder="输入内容" clearable={false} />);
    const input = screen.getByLabelText('测试输入');
    const host = input.closest('[data-glass-host]');
    expect(host).not.toBeNull();
    expect(host?.classList.contains('fbd-input')).toBe(true);
  });

  it('merges caller optics without re-enabling the shadow', () => {
    render(<AppInput aria-label="自定义输入" optics={{ shadowSoftness: 2 }} clearable={false} />);
    const input = screen.getByLabelText('自定义输入');
    expect(input.closest('[data-glass-host]')?.classList.contains('fbd-input')).toBe(true);
    expect(APP_INPUT_OPTICS.shadow).toBe(0);
  });
});
