import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { DEMO_ROUTES, gotoApp } from './helpers';

const BUILTIN_PROMPT = fs.readFileSync(path.join(process.cwd(), 'src/host/prompts/self-check.md'), 'utf8').trim();

async function showHash(page: import('@playwright/test').Page, hash: string): Promise<void> {
  await page.evaluate((next) => {
    window.location.hash = next;
  }, hash);
}

async function expectNoHorizontalDialogScrolling(page: import('@playwright/test').Page): Promise<void> {
  const state = await page.evaluate(() => {
    const dialog = document.querySelector('[data-testid$="-self-check-dialog"]');
    if (!dialog) return null;
    const offenders = Array.from(dialog.querySelectorAll('*'))
      .filter((node) => {
        const overflowX = getComputedStyle(node).overflowX;
        return node.scrollWidth > node.clientWidth + 1 && (overflowX === 'auto' || overflowX === 'scroll');
      })
      .map((node) => `${node.tagName}.${String(node.className)}`);
    const scroller = dialog.querySelector<HTMLElement>('.fbd-selfcheck-scroll');
    if (scroller) scroller.scrollLeft = 80;
    const dialogRect = dialog.getBoundingClientRect();
    const verticalScrollers = Array.from(dialog.querySelectorAll('*'))
      .filter((node) => {
        const overflowY = getComputedStyle(node).overflowY;
        return node.scrollHeight > node.clientHeight + 1 && (overflowY === 'auto' || overflowY === 'scroll');
      })
      .map((node) => node.getAttribute('data-testid'));
    return {
      offenders,
      scrollerOverflowX: scroller ? getComputedStyle(scroller).overflowX : null,
      scrollerOverflowY: scroller ? getComputedStyle(scroller).overflowY : null,
      scrollLeftAfterAttempt: scroller?.scrollLeft ?? null,
      verticalScrollers,
      dialogTop: dialogRect.top,
      dialogBottom: dialogRect.bottom,
      viewportHeight: window.innerHeight,
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    };
  });
  expect(state).not.toBeNull();
  expect(state?.offenders).toEqual([]);
  expect(state?.scrollerOverflowX).toBe('clip');
  expect(state?.scrollerOverflowY).toBe('visible');
  expect(state?.scrollLeftAfterAttempt).toBe(0);
  expect(state?.verticalScrollers.every((testId) => testId === 'self-check-textarea')).toBe(true);
  expect(state?.dialogTop).toBeGreaterThanOrEqual(0);
  expect(state?.dialogBottom).toBeLessThanOrEqual(state!.viewportHeight);
  expect(state?.documentWidth).toBeLessThanOrEqual(state!.viewportWidth);
}

test.describe('自检提示词 · 全局 → 项目 → Bug', () => {
  test('global prompt edits feed inherited projects and can restore the built-in default', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.settings);
    await page.getByTestId('settings-nav-self-check').click();
    const card = page.getByTestId('settings-card-self-check');
    await expect(card).toBeVisible();
    const prompt = card.getByTestId('global-self-check-prompt');
    await expect(prompt).toHaveValue(BUILTIN_PROMPT);
    await expect(card.getByTestId('restore-builtin-self-check')).toBeDisabled();

    const custom = '全局统一自检：重点检查导出与分页。';
    await prompt.fill(custom);
    await card.getByTestId('save-global-self-check').click();
    await expect(page.getByText('全局自检提示词已保存').first()).toBeVisible();
    await expect(card.getByTestId('restore-builtin-self-check')).toBeEnabled();

    await showHash(page, '/projects');
    const row = page.getByTestId('project-self-check-proj-data');
    await expect(row).toContainText('继承全局');
    await row.getByRole('button').click();
    const dialog = page.getByTestId('project-self-check-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('self-check-textarea')).toHaveValue(custom);
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(dialog).toHaveCount(0);

    await showHash(page, '/settings');
    await card.scrollIntoViewIfNeeded();
    await card.getByTestId('restore-builtin-self-check').click();
    await expect(page.getByText('已恢复内置默认').first()).toBeVisible();
    await expect(prompt).toHaveValue(BUILTIN_PROMPT);
  });

  test('project card opens a self-check dialog, saves a project override, and restores inheritance', async ({
    page,
  }) => {
    await gotoApp(page, '/#/projects');
    const row = page.getByTestId('project-self-check-proj-data');
    await expect(row).toContainText('继承全局');
    await row.getByRole('button').click();

    const dialog = page.getByTestId('project-self-check-dialog');
    await expect(dialog).toContainText('继承全局');
    const textarea = dialog.getByTestId('self-check-textarea');
    await expect(textarea).toHaveValue(BUILTIN_PROMPT);
    await expect(dialog.getByTestId('save-project-self-check')).toBeDisabled();

    const custom = '项目自检：核对 1024 宽度下表格列宽。';
    await textarea.fill(custom);
    await dialog.getByTestId('save-project-self-check').click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText('项目自定义');

    await row.getByRole('button').click();
    await expect(dialog).toContainText('项目自定义');
    await expect(textarea).toHaveValue(custom);
    await dialog.getByTestId('restore-project-self-check').click();
    await expect(dialog).toHaveCount(0);
    await expect(row).toContainText('继承全局');

    await row.getByRole('button').click();
    await expect(dialog.getByTestId('self-check-textarea')).toHaveValue(BUILTIN_PROMPT);
  });

  test('manual fix uses the project prompt, stores the edit as a bug snapshot and continues from it after interruption', async ({
    page,
  }) => {
    await gotoApp(page, '/#/projects');
    await page.getByTestId('project-self-check-proj-panda').getByRole('button').click();
    const projectDialog = page.getByTestId('project-self-check-dialog');
    const projectPrompt = await projectDialog.getByTestId('self-check-textarea').inputValue();
    await projectDialog.getByRole('button', { name: '关闭' }).click();

    await showHash(page, '/projects/proj-panda/board?req=req-712374811&group=pending');
    await page.getByTestId('start-fix-7897944705').click();
    const dialog = page.getByTestId('bug-self-check-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('立即诊治');
    const textarea = dialog.getByTestId('self-check-textarea');
    await expect(textarea).toHaveValue(projectPrompt);

    const edited = '手动版自检：只核对 1024 宽度列宽。';
    await textarea.fill(edited);
    await dialog.getByTestId('confirm-self-check').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('radio', { name: /修复中/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('[data-bug-key="proj-panda:7897944705"][data-group="fixing"]')).toBeVisible();

    await page.getByTestId('abort-7897944705').click();
    await page.getByTestId('confirm-dialog-action').click();
    await expect(page.getByTestId('continue-7897944705')).toBeVisible();
    await page.getByTestId('continue-7897944705').click();

    const continueDialog = page.getByTestId('bug-self-check-dialog');
    await expect(continueDialog).toContainText('继续修复 · 中断后');
    await expect(continueDialog.getByTestId('self-check-textarea')).toHaveValue(edited);
    await continueDialog.getByTestId('confirm-self-check').click();
    await expect(continueDialog).toHaveCount(0);
    await expect(page.getByRole('radio', { name: /修复中/ })).toHaveAttribute('aria-checked', 'true');
  });

  test('rework prefills the last bug prompt; cancelling keeps feedback and confirming snapshots the edit', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.board);
    await page.getByTestId('go-accept-7897944646').click();
    const acceptForm = page.getByTestId('accept-form');
    await acceptForm.getByText('验收不通过').click();
    await page.getByTestId('accept-feedback').fill('第 2 页列头仍然错位；1024 宽度下右侧被截断。');
    await page.getByTestId('accept-submit').click();

    const dialog = page.getByTestId('bug-self-check-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('返工');
    await expect(dialog).toContainText('第 2 页列头仍然错位；1024 宽度下右侧被截断。');
    const initialPrompt = await dialog.getByTestId('self-check-textarea').inputValue();
    expect(initialPrompt).toContain('七项评审清单');
    expect(initialPrompt).toContain('8. **上次返工保留**');
    expect(initialPrompt).not.toContain('8. **项目补充**');
    await expect(dialog).toContainText('默认：上一次的 Bug 自检提示词');

    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('bug-drawer')).toBeVisible();
    await expect(page.getByTestId('accept-form').getByRole('radio', { name: '验收不通过' })).toBeChecked();
    await expect(page.getByTestId('accept-feedback')).toHaveValue('第 2 页列头仍然错位；1024 宽度下右侧被截断。');

    await page.getByTestId('accept-submit').click();
    const reopened = page.getByTestId('bug-self-check-dialog');
    await expect(reopened).toBeVisible();
    await expect(reopened.getByTestId('self-check-textarea')).toHaveValue(initialPrompt);
    const edited = '返工专用自检：重点核对分页与 1024 宽度。';
    await reopened.getByTestId('self-check-textarea').fill(edited);
    await reopened.getByTestId('confirm-self-check').click();
    await expect(reopened).toHaveCount(0);
    await expect(page.getByRole('radio', { name: /修复中/ })).toHaveAttribute('aria-checked', 'true');

    await page.getByTestId('abort-7897944646').click();
    await page.getByTestId('confirm-dialog-action').click();
    await page.getByTestId('continue-7897944646').click();
    await expect(page.getByTestId('bug-self-check-dialog').getByTestId('self-check-textarea')).toHaveValue(edited);
  });

  test('all self-check dialogs keep their long prompt inside the textarea without scrolling the whole dialog', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 784, height: 610 });
    await gotoApp(page, '/#/projects');

    for (const projectId of ['proj-data', 'proj-panda']) {
      await page.getByTestId(`project-self-check-${projectId}`).getByRole('button').click();
      const dialog = page.getByTestId('project-self-check-dialog');
      await expect(dialog).toBeVisible();
      await expectNoHorizontalDialogScrolling(page);
      await dialog.getByRole('button', { name: '关闭' }).click();
      await expect(dialog).toHaveCount(0);
    }

    await showHash(page, '/projects/proj-panda/board?req=req-712374811&group=pending');
    await page.getByTestId('start-fix-7897944705').click();
    const manualDialog = page.getByTestId('bug-self-check-dialog');
    await expect(manualDialog).toBeVisible();
    await manualDialog
      .getByTestId('self-check-textarea')
      .fill(
        '4. ' +
          '通讯：涉及 chat 页面的聊天对话的修改，需要兼容定时任务子对话 message 接口历史消息加载的兼容。'.repeat(3),
      );
    await expectNoHorizontalDialogScrolling(page);
    await manualDialog.getByRole('button', { name: '取消' }).click();
    await expect(manualDialog).toHaveCount(0);

    await showHash(page, '/projects/proj-panda/board?req=req-712374811&group=acceptance');
    await page.getByTestId('go-accept-7897944646').click();
    const acceptForm = page.getByTestId('accept-form');
    await acceptForm.getByText('验收不通过').click();
    await page.getByTestId('accept-feedback').fill('第 2 页列头仍然错位。');
    await page.getByTestId('accept-submit').click();
    await expect(page.getByTestId('bug-self-check-dialog')).toBeVisible();
    await expectNoHorizontalDialogScrolling(page);
    await page.getByTestId('bug-self-check-dialog').getByRole('button', { name: '取消' }).click();
    await expect(page.getByTestId('bug-self-check-dialog')).toHaveCount(0);

    await showHash(page, '/projects/proj-panda/board?req=req-712374811&group=pending');
    await page.getByTestId('start-fix-7897944705').click();
    await page.getByTestId('confirm-self-check').click();
    await expect(page.getByTestId('bug-self-check-dialog')).toHaveCount(0);
    await page.getByTestId('abort-7897944705').click();
    await page.getByTestId('confirm-dialog-action').click();
    await page.getByTestId('continue-7897944705').click();
    await expect(page.getByTestId('bug-self-check-dialog')).toBeVisible();
    await expectNoHorizontalDialogScrolling(page);
  });
});
