import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AppearanceProvider, type AppearanceState } from '../../src/client/appearance';
import { HeaderExternalLinks } from '../../src/client/components/HeaderExternalLinks';
import { ThemeMenu } from '../../src/client/components/ThemeMenu';
import { I18nProvider } from '../../src/client/i18n';

function appearanceState(overrides: Partial<AppearanceState> = {}): AppearanceState {
  return {
    preference: 'system',
    scheme: 'light',
    setPreference: vi.fn(),
    ...overrides,
  };
}

describe('<HeaderExternalLinks />', () => {
  it('renders safe external GitHub and X links with translated accessible names', () => {
    const { container } = render(<HeaderExternalLinks />);
    const github = screen.getByRole('link', { name: '打开 GitHub 仓库' });
    const x = screen.getByRole('link', { name: '打开 baiwusanyu 的 X 主页' });

    expect(github).toHaveAttribute('href', 'https://github.com/baiwusanyu-c/feishu-bug-doctor');
    expect(github).toHaveAttribute('target', '_blank');
    expect(github).toHaveAttribute('rel', 'noreferrer');
    expect(x).toHaveAttribute('href', 'https://x.com/baiwusanyu');
    expect(x).toHaveAttribute('target', '_blank');
    expect(x).toHaveAttribute('rel', 'noreferrer');
    expect(container.querySelectorAll('a[data-testid^="header-"]')).toHaveLength(2);
    expect(github.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(x.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('uses the English accessible names after the locale switch', () => {
    render(
      <I18nProvider locale="en">
        <HeaderExternalLinks />
      </I18nProvider>,
    );
    expect(screen.getByRole('link', { name: 'Open GitHub repository' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open baiwusanyu on X' })).toBeInTheDocument();
  });
});

describe('<ThemeMenu />', () => {
  it('renders nothing when the host exposes no appearance service', () => {
    const { container } = render(<ThemeMenu />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the selected preference and switches through its anchored menu', async () => {
    const setPreference = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <AppearanceProvider value={appearanceState({ setPreference })}>
        <ThemeMenu />
      </AppearanceProvider>,
    );

    const trigger = screen.getByTestId('theme-menu-trigger');
    expect(trigger).toHaveAttribute('aria-label', '外观：跟随系统');
    expect(trigger).toHaveTextContent('跟随系统');

    await user.click(trigger);
    const menu = await screen.findByTestId('theme-menu');
    expect(within(menu).getByTestId('theme-option-system')).toHaveAttribute('aria-checked', 'true');
    expect(within(menu).getByTestId('theme-option-dark')).toHaveAttribute('aria-checked', 'false');

    await user.click(within(menu).getByTestId('theme-option-dark'));
    expect(setPreference).toHaveBeenCalledWith('dark');

    rerender(
      <AppearanceProvider value={appearanceState({ preference: 'midnight-custom', scheme: 'dark', setPreference })}>
        <ThemeMenu />
      </AppearanceProvider>,
    );
    expect(screen.getByTestId('theme-menu-trigger')).toHaveTextContent('深色');
  });

  it('falls back to the resolved scheme for a custom host theme id', () => {
    const state = appearanceState({
      preference: 'midnight-custom',
      scheme: 'dark',
      setPreference: vi.fn(),
    });
    render(
      <AppearanceProvider value={state}>
        <ThemeMenu />
      </AppearanceProvider>,
    );
    const trigger = screen.getByTestId('theme-menu-trigger');
    expect(trigger).toHaveTextContent('深色');
    expect(trigger).toHaveAttribute('aria-label', '外观：深色');
  });
});
