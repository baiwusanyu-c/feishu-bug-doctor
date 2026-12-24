import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { mergeConfig } from 'vite';
import { defineMain } from '@storybook/react-vite/node';
import type { StorybookConfig } from '@storybook/react-vite';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Storybook for feishu-bug-doctor.
 *
 * The preview mounts the real client (BugDoctorApp + the liquid-glass kit) over the stateful
 * MockBugDoctorApi. Tailwind v4 and the `@/` alias mirror vite.config.ts / vite.client.config.ts.
 */
const config: StorybookConfig = {
  stories: ['../src/client/**/*.stories.tsx'],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y', '@storybook/addon-themes'],
  framework: {
    name: '@storybook/react-vite',
    options: {},
  },
  core: {
    disableTelemetry: true,
  },
  typescript: {
    // No auto-generated prop docs for the huge copied liquid-glass files: keeps the build fast.
    reactDocgen: false,
    check: false,
  },
  async viteFinal(viteConfig) {
    return mergeConfig(viteConfig, {
      plugins: [tailwindcss()],
      resolve: {
        alias: {
          '@': path.join(rootDir, 'src/client'),
        },
      },
    });
  },
};

export default defineMain(config);
