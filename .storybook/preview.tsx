import { useEffect, type ReactNode } from 'react';
import type { Decorator, Preview } from '@storybook/react-vite';
import '../src/client/styles/styles.css';
import './preview.css';

type ThemeName = 'light' | 'dark';

function StoryFrame({ theme, wrapRoot, children }: { theme: ThemeName; wrapRoot: boolean; children: ReactNode }) {
  // The liquid-glass engine follows `data-theme` on the nearest ancestor (or html.dark), while the
  // product tokens follow `data-appearance` on `.fbd-root`. Put both on the frame and on <html>
  // so every kit control + the app's own tokens switch together from the toolbar.
  useEffect(() => {
    const html = document.documentElement;
    html.dataset.appearance = theme;
    html.dataset.theme = theme;
    html.classList.toggle('dark', theme === 'dark');
    document.body.dataset.theme = theme;
    return () => {
      delete html.dataset.appearance;
      delete html.dataset.theme;
      html.classList.remove('dark');
      delete document.body.dataset.theme;
    };
  }, [theme]);

  return (
    <div className="fbd-story-frame" data-appearance={theme} data-theme={theme}>
      {wrapRoot ? (
        <div className="fbd-root fbd-story-root" data-testid="fbd-story-root">
          {children}
        </div>
      ) : (
        children
      )}
    </div>
  );
}

const withFbdFrame: Decorator = (Story, context) => {
  const theme: ThemeName = context.globals.theme === 'dark' ? 'dark' : 'light';
  // App stories render their own `.fbd-root` inside BugDoctorApp; component boards get one here.
  const wrapRoot = context.parameters.fbdRoot !== false;
  return (
    <StoryFrame theme={theme} wrapRoot={wrapRoot}>
      <Story />
    </StoryFrame>
  );
};

const preview: Preview = {
  decorators: [withFbdFrame],
  globalTypes: {
    theme: {
      name: 'Theme',
      description: 'Preview theme — data-appearance (tokens) + data-theme (liquid-glass engine)',
      defaultValue: 'light',
      toolbar: {
        title: 'Theme',
        icon: 'circlehollow',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    theme: 'light',
  },
  parameters: {
    layout: 'fullscreen',
    backgrounds: { disable: true },
    controls: { disable: true },
    actions: { disable: true },
    options: {
      storySort: {
        order: ['00 材质与组件', '01 业务页面', '02 状态与组件', '03 空态与异常'],
      },
    },
  },
};

export default preview;
