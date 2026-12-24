import { describe, expect, it } from 'vitest';
import { SECRET_MASK, scrollTopForSection, secretFieldValue } from '../../src/client/lib/uiState';

describe('secretFieldValue', () => {
  it('shows filled password dots for a configured credential that is not being edited', () => {
    expect(secretFieldValue({ configured: true, editing: false, draft: '' })).toBe(SECRET_MASK);
    expect(SECRET_MASK.length).toBeGreaterThanOrEqual(8);
  });

  it('shows the draft while editing so the user can type a replacement', () => {
    expect(secretFieldValue({ configured: true, editing: true, draft: '' })).toBe('');
    expect(secretFieldValue({ configured: true, editing: true, draft: 'new-token' })).toBe('new-token');
  });

  it('never masks an unconfigured credential', () => {
    expect(secretFieldValue({ configured: false, editing: false, draft: '' })).toBe('');
    expect(secretFieldValue({ configured: false, editing: false, draft: 'typed' })).toBe('typed');
  });
});

describe('scrollTopForSection', () => {
  it('aligns the target below the inner scroller top with the 16px offset', () => {
    // Scroller is already scrolled 200px; the target is 500px below its current viewport top.
    expect(scrollTopForSection({ scrollTop: 200, top: 0 }, 500)).toBe(684);
  });

  it('accounts for a scroller whose own bounding box is not at the viewport top', () => {
    expect(scrollTopForSection({ scrollTop: 0, top: 100 }, 300)).toBe(184);
  });

  it('clamps at zero instead of scrolling above the first section', () => {
    expect(scrollTopForSection({ scrollTop: 0, top: 0 }, 8)).toBe(0);
    expect(scrollTopForSection({ scrollTop: 0, top: 100 }, 20)).toBe(0);
  });
});
