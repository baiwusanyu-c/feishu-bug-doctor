import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PickOptionLabel } from '../../src/client/components/PickOptionLabel';

describe('PickOptionLabel', () => {
  it('returns a plain span element whose props children include the prefix (visible to UI SDK label learning)', () => {
    const element = PickOptionLabel('需求', '#712374811 · 数据面板二期需求');
    // Not a function component: learnLabels reads props.children of the element, and a
    // component would hide the prefix span inside its render output.
    expect(element.type).toBe('span');
    expect(element.props.className).toBe('fbd-option-label');
    const { container } = render(element);
    const label = container.querySelector('.fbd-option-label');
    expect(label).not.toBeNull();
    expect(label?.textContent?.replace(/\s+/g, ' ')).toBe('需求 #712374811 · 数据面板二期需求');
    expect(label?.querySelector('.fbd-pick-prefix')?.textContent).toBe('需求');
  });

  it('renders a short filter trigger label', () => {
    render(PickOptionLabel('触发', '全部'));
    expect(screen.getByText('触发')).toBeInTheDocument();
    expect(screen.getByText(/全部/)).toBeInTheDocument();
  });
});
