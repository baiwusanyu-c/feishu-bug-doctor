import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 2,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  // Liquid Glass v4 mounts a larger WebGL engine on every page (including the glass tabs and
  // feedback composer); multi-dialog flows need more headroom than v3 under two workers on Windows.
  timeout: 180_000,
  expect: { timeout: 8_000 },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    // Chrome's screencast trace occasionally races context teardown on Windows; failure screenshots
    // are kept, and a trace can be requested ad hoc with `--trace on`.
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'off',
    locale: 'zh-CN',
    colorScheme: 'light',
    // The vendored liquid-glass runtime runs WebGL snapshots and spring loops. E2E asserts
    // settled UI states, so freeze motion by default to keep headless CI deterministic;
    // use PW_MOTION=full locally to exercise the normal-motion path.
    reducedMotion: process.env.PW_MOTION === 'full' ? 'no-preference' : 'reduce',
    // Local Windows runs use the installed Chrome; the CI test workflow sets PW_CHANNEL=chromium
    // after `pnpm exec playwright install chromium` (the full browser's new headless mode is
    // substantially faster than the default headless shell for the WebGL glass runtime).
    // Channel is omitted on POSIX unless PW_CHANNEL opts in.
    ...(process.env.PW_CHANNEL
      ? { channel: process.env.PW_CHANNEL }
      : process.platform === 'win32'
        ? { channel: 'chrome' }
        : {}),
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } },
    },
  ],
  webServer: {
    command: 'pnpm exec vite --host 127.0.0.1 --port 4173',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
