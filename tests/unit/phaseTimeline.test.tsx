import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PhaseTimeline } from '../../src/client/components/PhaseTimeline';
import { I18nProvider } from '../../src/client/i18n';
import type { BugPhase } from '../../src/client/types';

const PREFIX = '甲'.repeat(500);
const TAIL_MARKER = 'TAIL_MARKER_9f3a';

function makePhase(overrides: Partial<BugPhase> = {}): BugPhase {
  return { id: 'p1', title: '阶段标题', ...overrides };
}

/** The full detail must not survive anywhere in the DOM: text nodes, attributes or markup. */
function expectTextAbsent(container: HTMLElement, needle: string): void {
  expect(container.textContent).not.toContain(needle);
  expect(container.innerHTML).not.toContain(needle);
  for (const element of Array.from(container.querySelectorAll('*'))) {
    for (const attribute of Array.from(element.attributes)) {
      expect(attribute.value, `${element.tagName}[${attribute.name}]`).not.toContain(needle);
    }
  }
}

describe('<PhaseTimeline /> long details', () => {
  it('collapses a detail over 500 code points without rendering the rest of it', () => {
    const detail = `${PREFIX}${'乙'.repeat(120)}${TAIL_MARKER}`;
    const { container } = render(<PhaseTimeline phases={[makePhase({ id: 'long', detail })]} />);

    const desc = screen.getByTestId('timeline-detail-long');
    expect(desc.textContent).toBe(`${PREFIX}…`);
    expectTextAbsent(container, TAIL_MARKER);
    expectTextAbsent(container, detail);
    expect(container.querySelector('[title]')).toBeNull();
    expect(desc.getAttribute('title')).toBeNull();

    const toggle = screen.getByRole('button', { name: '展开全部' });
    expect(toggle).toHaveAttribute('type', 'button');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', desc.id);
    expect(document.getElementById(toggle.getAttribute('aria-controls') ?? '')).toBe(desc);
  });

  it('renders the full detail after expanding and removes it from the DOM again on collapse', () => {
    const detail = `${PREFIX}${'乙'.repeat(40)}${TAIL_MARKER}`;
    const { container } = render(<PhaseTimeline phases={[makePhase({ id: 'long', detail })]} />);
    const desc = screen.getByTestId('timeline-detail-long');

    fireEvent.click(screen.getByRole('button', { name: '展开全部' }));
    const collapse = screen.getByRole('button', { name: '收起' });
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    expect(desc.textContent).toBe(detail);
    expect(container.textContent).toContain(TAIL_MARKER);

    fireEvent.click(collapse);
    expect(screen.getByRole('button', { name: '展开全部' })).toHaveAttribute('aria-expanded', 'false');
    expect(desc.textContent).toBe(`${PREFIX}…`);
    expectTextAbsent(container, TAIL_MARKER);
    expectTextAbsent(container, detail);
  });

  it('leaves a detail of exactly 500 code points intact with no toggle', () => {
    const detail = '字'.repeat(500);
    const { container } = render(<PhaseTimeline phases={[makePhase({ id: 'exact', detail })]} />);

    const desc = screen.getByTestId('timeline-detail-exact');
    expect(desc.textContent).toBe(detail);
    expect(desc.textContent).not.toContain('…');
    expect(screen.queryByRole('button', { name: '展开全部' })).toBeNull();
    expect(container.querySelector('.fbd-tl-toggle')).toBeNull();
  });

  it('truncates a detail of 501 code points after the 500th', () => {
    const detail = `${'字'.repeat(500)}尾`;
    const { container } = render(<PhaseTimeline phases={[makePhase({ id: 'one-over', detail })]} />);

    const desc = screen.getByTestId('timeline-detail-one-over');
    expect(desc.textContent).toBe(`${'字'.repeat(500)}…`);
    expect(container.textContent).not.toContain('尾');
    expect(screen.getByRole('button', { name: '展开全部' })).toBeInTheDocument();
  });

  it('counts Unicode code points so surrogate pairs are never split', () => {
    const emoji = '😀';
    const exactly500 = emoji.repeat(500);
    const view = render(<PhaseTimeline phases={[makePhase({ id: 'emoji-ok', detail: exactly500 })]} />);
    expect(screen.getByTestId('timeline-detail-emoji-ok').textContent).toBe(exactly500);
    expect(screen.queryByRole('button', { name: '展开全部' })).toBeNull();
    view.unmount();

    const over = `${emoji.repeat(500)}🎯`;
    const { container } = render(<PhaseTimeline phases={[makePhase({ id: 'emoji-over', detail: over })]} />);
    const desc = screen.getByTestId('timeline-detail-emoji-over');
    expect(desc.textContent).toBe(`${emoji.repeat(500)}…`);
    expect(Array.from(desc.textContent ?? '')).toHaveLength(501);
    expect(
      Array.from(desc.textContent ?? '')
        .slice(0, 500)
        .every((char) => char === emoji),
    ).toBe(true);
    expect(desc.textContent).not.toContain('🎯');
    expect(desc.textContent).not.toContain('\uFFFD');
    expect(container.textContent).not.toContain('🎯');
    expect(screen.getByRole('button', { name: '展开全部' })).toBeInTheDocument();
  });

  it('toggles with the keyboard through the native button', async () => {
    const user = userEvent.setup();
    const detail = `${PREFIX}${TAIL_MARKER}`;
    render(<PhaseTimeline phases={[makePhase({ id: 'kbd', detail })]} />);
    const toggle = screen.getByRole('button', { name: '展开全部' });
    const desc = screen.getByTestId('timeline-detail-kbd');

    await user.tab();
    expect(toggle).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: '收起' })).toHaveAttribute('aria-expanded', 'true');
    expect(desc.textContent).toBe(detail);

    await user.keyboard(' ');
    expect(screen.getByRole('button', { name: '展开全部' })).toHaveAttribute('aria-expanded', 'false');
    expect(desc.textContent).toBe(`${PREFIX}…`);
    expect(desc.textContent).not.toContain(TAIL_MARKER);
  });

  it('expands each long phase independently', () => {
    const first = `${'甲'.repeat(500)}FIRST_TAIL`;
    const second = `${'乙'.repeat(500)}SECOND_TAIL`;
    render(<PhaseTimeline phases={[makePhase({ id: 'a', detail: first }), makePhase({ id: 'b', detail: second })]} />);

    const toggles = screen.getAllByRole('button', { name: '展开全部' });
    expect(toggles).toHaveLength(2);
    fireEvent.click(toggles[0]!);

    expect(screen.getByTestId('timeline-detail-a').textContent).toBe(first);
    expect(screen.getByTestId('timeline-detail-b').textContent).toBe(`${'乙'.repeat(500)}…`);
    expect(screen.getByRole('button', { name: '收起' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '展开全部' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the linkLabel session link working next to the toggle', () => {
    const onOpenLog = vi.fn();
    const detail = `${PREFIX}${TAIL_MARKER}`;
    render(<PhaseTimeline phases={[makePhase({ id: 'link', detail, linkLabel: '查看日志' })]} onOpenLog={onOpenLog} />);

    const link = screen.getByRole('button', { name: '查看日志' });
    expect(link).toHaveClass('fbd-tl-session-link');
    fireEvent.click(screen.getByRole('button', { name: '展开全部' }));
    expect(onOpenLog).not.toHaveBeenCalled();

    fireEvent.click(link);
    expect(onOpenLog).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '收起' }));
    expect(screen.getByTestId('timeline-detail-link').textContent).toBe(`${PREFIX}…`);
    expect(screen.getByRole('button', { name: '查看日志' })).toBeInTheDocument();
  });

  it('uses the English toggle labels under the en locale', () => {
    const detail = `${PREFIX}${TAIL_MARKER}`;
    render(
      <I18nProvider locale="en">
        <PhaseTimeline phases={[makePhase({ id: 'en', detail })]} />
      </I18nProvider>,
    );

    const toggle = screen.getByRole('button', { name: 'Show all' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('timeline-detail-en').textContent).toBe(detail);
  });
});
