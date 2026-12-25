import { afterEach, describe, expect, it } from 'vitest';
import { resolveAppearance } from '../../src/client/appearance';
import { glassThemeOf } from '../../src/client/components/liquid-glass/controls/glass/runtime';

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

describe('glassThemeOf — DSH and standalone theme signals', () => {
  afterEach(() => {
    document.body.removeAttribute('data-ds-dark-theme');
    document.documentElement.classList.remove('dark');
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.appearance;
  });

  it("reads DSH's body[data-ds-dark-theme] palette attribute", () => {
    const el = document.createElement('div');
    document.body.append(el);
    expect(glassThemeOf(el)).toBe('light');
    document.body.setAttribute('data-ds-dark-theme', '');
    expect(glassThemeOf(el)).toBe('dark');
    el.remove();
  });

  it('lets a nearer data-theme (storybook frame) and html data-appearance win', () => {
    const frame = document.createElement('div');
    frame.dataset.theme = 'dark';
    const el = document.createElement('div');
    frame.append(el);
    document.body.append(frame);
    expect(glassThemeOf(el)).toBe('dark');

    document.documentElement.dataset.appearance = 'dark';
    expect(glassThemeOf(document.createElement('div'))).toBe('dark');
    frame.remove();
  });
});
