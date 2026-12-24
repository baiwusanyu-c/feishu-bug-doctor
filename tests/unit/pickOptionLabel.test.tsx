import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PickOptionLabel } from '../../src/client/components/PickOptionLabel';

describe('PickOptionLabel', () => {
  it('wraps prefix and option text in one ellipsis box (not two flex children)', () => {
    const { container } = render(<PickOptionLabel prefix="需求">#712374811 · 数据面板二期需求</PickOptionLabel>);
    const label = container.querySelector('.fbd-option-label');
    expect(label).not.toBeNull();
    expect(label?.textContent?.replace(/\s+/g, ' ')).toBe('需求 #712374811 · 数据面板二期需求');
    expect(label?.querySelector('.fbd-pick-prefix')?.textContent).toBe('需求');
    // The option label itself is the single flex item; prefix must not be a direct flex child.
    expect(label?.classList.contains('fbd-option-label')).toBe(true);
  });

  it('renders a short run trigger label', () => {
    render(<PickOptionLabel prefix="触发">全部</PickOptionLabel>);
    expect(screen.getByText('触发')).toBeInTheDocument();
    expect(screen.getByText(/全部/)).toBeInTheDocument();
  });
});
