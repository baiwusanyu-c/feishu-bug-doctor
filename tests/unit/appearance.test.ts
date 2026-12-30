import { afterEach, describe, expect, it } from 'vitest';
import { resolveAppearance, syncDocumentTheme } from '../../src/client/appearance';

describe('appearance preference', () => {
  it('resolves light / dark directly and falls back to the OS scheme for system', () => {
    expect(resolveAppearance('light', true)).toBe('light');
    expect(resolveAppearance('dark', false)).toBe('dark');
    expect(resolveAppearance('system', true)).toBe('dark');
    expect(resolveAppearance('system', false)).toBe('light');
  });

  it('keeps an unknown (custom DSH theme) id safe by following the OS scheme', () => {
    expect(resolveAppearance('midnight-custom', true)).toBe('dark');
    expect(resolveAppearance('midnight-custom', false)).toBe('light');
  });
});

describe('syncDocumentTheme — bridge DSH scheme to Liquid Glass v4', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-appearance');
    document.documentElement.style.colorScheme = '';
  });

  it('writes data-theme / data-appearance on <html> so the kit reads the host scheme', () => {
    const dispose = syncDocumentTheme('dark');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(document.documentElement).toHaveAttribute('data-appearance', 'dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    dispose();
    expect(document.documentElement).not.toHaveAttribute('data-theme');
    expect(document.documentElement).not.toHaveAttribute('data-appearance');
  });

  it('restores a previous value instead of deleting it when unmounting', () => {
    document.documentElement.setAttribute('data-theme', 'light');
    document.documentElement.setAttribute('data-appearance', 'light');
    const dispose = syncDocumentTheme('dark');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    dispose();
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(document.documentElement).toHaveAttribute('data-appearance', 'light');
  });
});
