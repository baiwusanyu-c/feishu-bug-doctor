import { expect, test } from '@playwright/test';

test.describe('界面语言', () => {
  test('switches the whole preview between Chinese and English without a reload', async ({ page }) => {
    await page.goto('/?lang=zh#/projects', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('bug-doctor-app')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page.getByRole('heading', { name: 'Bug 医生', level: 1 })).toBeVisible();

    await page.getByTestId('language-switch').click();
    await expect(page.getByRole('heading', { name: 'Bug doctor', level: 1 })).toBeVisible();
    await expect(page.getByText('Fixes overnight. You review in the morning.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByTestId('language-switch')).toHaveText('中文');

    await page.getByTestId('language-switch').click();
    await expect(page.getByRole('heading', { name: 'Bug 医生', level: 1 })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  });

  test('routes, settings and the board render English copy from ?lang=en', async ({ page }) => {
    await page.goto('/?lang=en#/settings', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('bug-doctor-app')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await expect(page.getByTestId('settings-card-feishu')).toContainText('Feishu Project token');
    await expect(page.getByTestId('settings-card-platform')).toContainText('Code host');
    await expect(page.getByTestId('settings-card-notify')).toContainText('Feishu bot notifications');
    await expect(page.getByTestId('settings-card-defaults')).toContainText('Concurrent fixes');
    await expect(page.getByTestId('language-switch')).toHaveAccessibleName('Switch to Chinese');

    await page.goto('/?lang=en#/projects/proj-panda/board?group=pending', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('bug-doctor-app')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Bug board', level: 1 })).toBeVisible();
    await expect(page.getByRole('radio', { name: /Pending fixes/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh pending' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Fix now' }).first()).toBeVisible();
  });

  test('shows the acceptance drawer and its form in English', async ({ page }) => {
    await page.goto('/?lang=en#/projects/proj-panda/board?group=acceptance&bug=proj-panda:7897944646', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByTestId('bug-drawer')).toBeVisible();
    await expect(page.getByTestId('accept-form')).toContainText('Your review');
    await expect(page.getByTestId('accept-form')).toContainText('Submit review');
    await expect(page.getByRole('button', { name: 'Submit review' })).toBeDisabled();
  });
});
