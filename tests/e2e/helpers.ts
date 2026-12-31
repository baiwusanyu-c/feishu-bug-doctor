import { expect, type Locator, type Page } from '@playwright/test';

export const DEMO_ROUTES = {
  projects: '/#/projects',
  board: '/#/projects/proj-panda/board',
  pending: '/#/projects/proj-panda/board?group=pending',
  requirements: '/#/projects/proj-panda/requirements',
  runs: '/#/projects/proj-panda/runs',
  settings: '/#/settings',
  drawer: '/#/projects/proj-panda/board?group=acceptance&bug=proj-panda:7897944646',
} as const;

export async function gotoApp(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('bug-doctor-app')).toBeVisible();
}

/**
 * The liquid-glass engine marks a host `data-glass-ready` after its first frame. Hydration,
 * scrolling into view and a busy software renderer can delay that by seconds, so wait for it
 * before asserting anything that depends on the glass having taken over the host.
 */
export async function waitForGlassReady(locator: Locator): Promise<void> {
  await expect
    .poll(
      async () =>
        await locator.evaluate((el) => el.hasAttribute('data-glass-host') && el.hasAttribute('data-glass-ready')),
    )
    .toBe(true);
}

/** GlassTabs labels contain a count badge, so click by the visible label prefix inside the tab bar. */
export async function clickProjectTab(page: Page, label: string): Promise<void> {
  const tab = page.locator('.fbd-page-tabs').getByText(label, { exact: false }).first();
  await tab.click();
}

export async function chooseRequirementTab(page: Page): Promise<void> {
  await clickProjectTab(page, '需求与调度');
  await expect(page.getByRole('heading', { name: '需求与调度', level: 1 })).toBeVisible();
}

export async function openDrawer(page: Page, bugKey: string): Promise<void> {
  // A row's title button is the keyboard-accessible opener; it also avoids hitting action buttons.
  const row = page.locator(`[data-bug-key="${bugKey}"]`).first();
  await row.locator('.fbd-bug-title-btn').click();
  await expect(page.getByTestId('bug-drawer')).toBeVisible();
}
