import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 2,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  timeout: 90_000,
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
    // Local Windows runs use the installed Chrome; CI can set PW_CHANNEL=chromium after
    // `pnpm exec playwright install chromium`. Channel is omitted on POSIX by default.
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
