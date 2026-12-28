import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ActionButton, actionMaterial } from '../../src/client/components/ActionButton';

describe('ActionButton (semantic glass wrapper)', () => {
  it('uses tinted glass for primary and destructive actions, clear for quiet actions', () => {
    expect(actionMaterial('primary')).toBe('tinted');
    expect(actionMaterial('danger')).toBe('tinted');
    expect(actionMaterial('clear')).toBe('clear');
    expect(actionMaterial('success')).toBe('clear');
  });

  it('renders a red tinted glass danger button with a centered label wrapper', () => {
    render(
      <ActionButton tone="danger" size="sm">
        移出项目
      </ActionButton>,
    );
    const button = screen.getByRole('button', { name: '移出项目' });
    expect(button.className).toContain('fbd-gbtn');
    expect(button.className).toContain('fbd-gbtn-danger');
    expect(button.className).toContain('bg-[var(--fbd-danger-solid)]');
    expect(button.className).toContain('text-white');
    expect(button.querySelector('.fbd-gbtn-label')?.textContent).toBe('移出项目');
  });

  it('keeps the clear tone as a non-tinted glass button', () => {
    render(<ActionButton tone="clear">取消</ActionButton>);
    const button = screen.getByRole('button', { name: '取消' });
    expect(button.className).toContain('fbd-gbtn-clear');
    expect(button.className).not.toContain('fbd-gbtn-danger');
    expect(button.querySelector('.fbd-gbtn-label')).not.toBeNull();
  });
});
