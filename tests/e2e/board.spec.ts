import { expect, test } from '@playwright/test';
import { DEMO_ROUTES, gotoApp, waitForGlassReady } from './helpers';

test.describe('P3 / P3b / P4 · 缺陷工作台与验收抽屉', () => {
  test('defaults to waiting acceptance, renders the run summary, group counts and unfixable section', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.board);
    await expect(page.getByRole('heading', { name: '缺陷工作台', level: 1 })).toBeVisible();
    await expect(page.getByTestId('run-summary')).toContainText('5 个已修复，3 个等你验收');
    await expect(page.getByTestId('time-picker')).toContainText('全部时间');
    // 默认全部时间；选到具体的日期+小时后，才看单轮摘要里的验收分支
    await page.getByRole('combobox', { name: '筛选时间段' }).click();
    await page.getByRole('option', { name: /时间 12-23 01时/ }).click();
    await expect(page.getByTestId('run-summary')).toContainText('fix/2026-12-23_id_712374811');
    await expect(page.getByTestId('run-summary')).toContainText('仅本地');
    await page.getByRole('combobox', { name: '筛选时间段' }).click();
    await page.getByRole('option', { name: '时间 全部时间' }).click();
    await expect(page.getByRole('radio', { name: /待验收/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('radio', { name: /待修复/ })).toContainText('3');
    await expect(page.getByRole('radio', { name: /修复中/ })).toContainText('2');
    await expect(page.getByRole('radio', { name: /待验收/ })).toContainText('3');
    await expect(page.getByRole('radio', { name: /已通过/ })).toContainText('2');
    await expect(page.getByRole('radio', { name: /无法修复/ })).toContainText('2');
    await expect(page.getByRole('radio', { name: /已忽略/ })).toContainText('7');

    const waiting = page.locator('[data-group="acceptance"]');
    await expect(waiting).toHaveCount(3);
    await expect(waiting.nth(0)).toHaveAttribute('data-bug-key', 'proj-panda:7897944646');
    await expect(waiting.nth(1)).toHaveAttribute('data-bug-key', 'proj-panda:7897944788');
    await expect(waiting.nth(2)).toHaveAttribute('data-bug-key', 'proj-panda:7897944812');
    const unfixable = page.locator('[data-group="unfixable"]');
    await expect(unfixable).toHaveCount(2);
    await expect(page.getByText('无法复现', { exact: true })).toBeVisible();
    await expect(page.getByText('无法验证', { exact: true })).toBeVisible();
  });

  test('search filters the active group and the log dialog opens the doctor log', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.board);
    const search = page.getByRole('textbox', { name: '搜索标题或 bug id' });
    await search.fill('Excel');
    await expect(page.locator('[data-group="acceptance"]')).toHaveCount(1);
    await expect(page.locator('[data-group="acceptance"]')).toContainText('导出 Excel 文件名乱码');
    await search.fill('nothing-matches');
    await expect(page.getByText('没有等待验收的 bug')).toBeVisible();
    await search.fill('');
    await expect(page.locator('[data-group="acceptance"]')).toHaveCount(3);

    await page.getByRole('combobox', { name: '筛选时间段' }).click();
    await page.getByRole('option', { name: /时间 12-23 01时/ }).click();
    await page.getByTestId('open-run-log').click();
    await expect(page.getByTestId('log-dialog')).toBeVisible();
    await expect(page.getByTestId('doctor-log-json')).toContainText('"schemaVersion": 1');
    await page.getByTestId('log-dialog').getByRole('button', { name: '关闭' }).click();
    await expect(page.getByTestId('log-dialog')).toHaveCount(0);
  });

  test('acceptance radio + submit: accept keeps the drawer open and moves the bug to accepted', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.board);
    await page.getByTestId('go-accept-7897944788').click();
    await expect(page.getByTestId('bug-drawer')).toBeVisible();
    const submit = page.getByTestId('accept-submit');
    await expect(submit).toBeDisabled();
    await page.getByTestId('accept-form').getByRole('radio', { name: '验收通过' }).click();
    await expect(page.getByTestId('accept-form').getByRole('radio', { name: '验收通过' })).toBeChecked();
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page.getByTestId('accept-result')).toBeVisible();
    await expect(page.getByTestId('accept-result')).toContainText('验收通过');
    await expect(page.getByTestId('accept-result')).toContainText('待验证');
    await page.locator('.fbd-drawer-close').click();
    await expect(page.getByTestId('bug-drawer')).toHaveCount(0);
    await expect(page.getByTestId('run-summary')).toContainText('5 个已修复，2 个等你验收');
    await expect(page.getByRole('radio', { name: /已通过/ })).toContainText('3');
    await expect(page.getByRole('radio', { name: /待验收/ })).toContainText('2');
  });

  test('reject requires feedback, starts a rework run and then abort moves the bug to interrupted', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.board);
    await page.getByTestId('go-accept-7897944646').click();
    await expect(page.getByTestId('accept-form')).toBeVisible();
    await page.getByTestId('accept-form').getByRole('radio', { name: '验收不通过' }).click();
    await expect(page.getByTestId('accept-form').getByRole('radio', { name: '验收不通过' })).toBeChecked();
    const submit = page.getByTestId('accept-submit');
    await expect(submit).toBeDisabled();
    await page.getByTestId('accept-feedback').fill('A4 打印右侧仍被裁掉 8px');
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page.getByTestId('bug-self-check-dialog')).toBeVisible();
    await page.getByTestId('confirm-self-check').click();
    await expect(page.getByTestId('bug-self-check-dialog')).toHaveCount(0);
    await expect(page.getByTestId('bug-drawer')).toHaveCount(0);
    await expect(page.getByRole('radio', { name: /修复中/ })).toHaveAttribute('aria-checked', 'true');
    const reworkRow = page.locator('[data-bug-key="proj-panda:7897944646"][data-group="fixing"]');
    await expect(reworkRow).toBeVisible();
    await expect(reworkRow).toContainText('返工中');
    await expect(reworkRow).toContainText('返工 ×3');
    await expect(page.getByTestId('time-picker')).toContainText('时');

    await page.getByTestId('abort-7897944646').click();
    await expect(page.getByTestId('confirm-dialog')).toBeVisible();
    await expect(page.getByTestId('confirm-dialog')).toContainText('终止本次诊治');
    await page.getByTestId('confirm-dialog-action').click();
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);
    const interrupted = page.locator('[data-bug-key="proj-panda:7897944646"][data-group="fixing"]');
    await expect(interrupted).toBeVisible();
    await expect(interrupted).toContainText('中断');
    await expect(interrupted).toContainText('用户终止');
    await expect(page.getByTestId('continue-7897944646')).toBeVisible();
    await page.getByRole('radio', { name: /无法修复/ }).click();
    await expect(page.locator('[data-bug-key="proj-panda:7897944646"]')).toHaveCount(0);
  });

  test('reject accepts an attachment-only review: native file picker + pasted screenshot reach the rework dialog', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.board);
    await page.getByTestId('go-accept-7897944646').click();
    await page.getByTestId('accept-form').getByRole('radio', { name: '验收不通过' }).click();
    const submit = page.getByTestId('accept-submit');
    await expect(submit).toBeDisabled();

    await page.getByTestId('accept-attachment-input').setInputFiles({
      name: '列头错位.png',
      mimeType: 'image/png',
      buffer: Buffer.from('fake-png'),
    });
    await expect(page.getByTestId('accept-attachment-item')).toHaveCount(1);
    await page.evaluate(() => {
      const textarea = document.querySelector('[data-testid="accept-feedback"]');
      if (!textarea) throw new Error('missing accept feedback textarea');
      const data = new DataTransfer();
      data.items.add(new File(['clipboard-image'], 'clipboard.png', { type: 'image/png' }));
      textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(page.getByTestId('accept-attachment-item')).toHaveCount(2);
    await expect(submit).toBeEnabled();
    await submit.click();

    const dialog = page.getByTestId('bug-self-check-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('（仅附件）');
    await expect(dialog).toContainText('列头错位.png');
    await expect(dialog).toContainText('clipboard.png');
    await page.getByTestId('confirm-self-check').click();
    await expect(page.getByTestId('bug-drawer')).toHaveCount(0);
    await expect(page.getByRole('radio', { name: /修复中/ })).toHaveAttribute('aria-checked', 'true');
    await page.locator('[data-bug-key="proj-panda:7897944646"][data-group="fixing"]').click();
    await expect(page.getByTestId('bug-drawer')).toContainText('附件 2 个');
  });

  test('P3b pending pool: refresh, immediate single-bug fix, disappearance from the pool and abort', async ({
    page,
  }) => {
    await page.goto(DEMO_ROUTES.pending, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('bug-doctor-app')).toBeVisible();
    await expect(page.getByTestId('pending-summary')).toContainText('3 个 bug 还没有开始修复');
    await expect(page.getByRole('radio', { name: /待修复/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('radio', { name: /待修复/ })).toContainText('3');
    await expect(page.locator('[data-group="pending"]')).toHaveCount(3);
    await expect(page.getByRole('button', { name: /刷新待处理/ }).first()).toBeVisible();
    await expect(page.getByText(/「立即诊治」只在待修复行出现/)).toBeVisible();

    await page.getByTestId('start-fix-7897944705').click();
    await expect(page.getByTestId('bug-self-check-dialog')).toBeVisible();
    await page.getByTestId('confirm-self-check').click();
    await expect(page.getByTestId('bug-self-check-dialog')).toHaveCount(0);
    await expect(page.getByRole('radio', { name: /修复中/ })).toHaveAttribute('aria-checked', 'true');
    const fixingRow = page.locator('[data-bug-key="proj-panda:7897944705"][data-group="fixing"]');
    await expect(fixingRow).toBeVisible();
    await expect(fixingRow).toContainText('修复中');

    await page.getByRole('radio', { name: /待修复/ }).click();
    await expect(page.locator('[data-group="pending"]')).toHaveCount(2);
    await expect(page.locator('[data-bug-key="proj-panda:7897944705"]')).toHaveCount(0);
    await expect(page.getByTestId('pending-summary')).toContainText('2 个 bug 还没有开始修复');

    await page.getByRole('radio', { name: /修复中/ }).click();
    await page.getByTestId('abort-7897944705').click();
    await page.getByTestId('confirm-dialog-action').click();
    const interrupted = page.locator('[data-bug-key="proj-panda:7897944705"][data-group="fixing"]');
    await expect(interrupted).toBeVisible();
    await expect(interrupted).toContainText('中断');
  });

  test('unfixable: supplement form requires a note, then re-enters fixing with rework +1', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.board);
    await page.getByTestId('supplement-7897944901').click();
    await expect(page.getByTestId('supplement-form')).toBeVisible();
    const submit = page.getByTestId('supplement-submit');
    await expect(submit).toBeDisabled();
    await page.getByTestId('supplement-note').fill('Chrome 1440 宽度、50 条/页时可稳定复现，附件第二张截图有步骤。');
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page.getByTestId('bug-drawer')).toHaveCount(0);
    await expect(page.getByRole('radio', { name: /修复中/ })).toHaveAttribute('aria-checked', 'true');
    const row = page.locator('[data-bug-key="proj-panda:7897944901"][data-group="fixing"]');
    await expect(row).toBeVisible();
    await expect(row).toContainText('返工 ×1');
  });

  test('ignore moves a waiting bug to ignored; the switch un-ignores it again', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.board);
    const row = page.locator('[data-bug-key="proj-panda:7897944788"]');
    await row.getByRole('button', { name: '忽略' }).click();
    await expect(page.getByRole('radio', { name: /已忽略/ })).toContainText('8');
    await expect(page.locator('[data-bug-key="proj-panda:7897944788"]')).toHaveCount(0);
    await page.getByRole('radio', { name: /已忽略/ }).click();
    const ignoredRow = page.locator('[data-bug-key="proj-panda:7897944788"][data-group="ignored"]');
    await expect(ignoredRow).toBeVisible();
    await expect(ignoredRow).toContainText('已忽略');
    await ignoredRow.getByRole('switch').click();
    await expect(page.getByRole('radio', { name: /已忽略/ })).toContainText('7');
    await expect(page.locator('[data-bug-key="proj-panda:7897944788"]')).toHaveCount(0);
  });

  test('accepted bug with merged MR lets the user clean its worktree after confirmation', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.board);
    await page.getByRole('radio', { name: /已通过/ }).click();
    const row = page.locator('[data-bug-key="proj-panda:7897944701"][data-group="accepted"]');
    await expect(row).toBeVisible();
    await expect(row.getByTestId('cleanup-7897944701')).toBeVisible();
    await row.getByTestId('cleanup-7897944701').click();
    await expect(page.getByTestId('confirm-dialog')).toContainText('清理 worktree');
    await page.getByTestId('confirm-dialog-action').click();
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);
    await expect(row.getByTestId('cleanup-7897944701')).toHaveCount(0);
    await expect(row).toContainText('已通过');
  });

  test('accepted tab can clean up all worktrees after one confirmation', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.board);
    await page.getByRole('radio', { name: /已通过/ }).click();
    const bulk = page.getByTestId('cleanup-all-worktrees');
    await expect(bulk).toBeVisible();
    await expect(bulk).toContainText('清理全部 worktree（2）');
    await bulk.click();
    const dialog = page.getByTestId('confirm-dialog');
    await expect(dialog).toContainText('清理全部 worktree');
    await expect(dialog).toContainText('2 个已通过 bug');
    await page.getByTestId('confirm-dialog-action').click();
    await expect(dialog).toHaveCount(0);
    await expect(bulk).toHaveCount(0);
    await expect(page.getByTestId('cleanup-7897944701')).toHaveCount(0);
    await expect(page.getByTestId('cleanup-7897944702')).toHaveCount(0);
    expect(await page.getByTestId('bug-row-7897944702').isVisible()).toBe(true);
  });

  test('accepted drawer cleanup button sits beside its explanation, not below it', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.board);
    await page.getByRole('radio', { name: /已通过/ }).click();
    const row = page.locator('[data-bug-key="proj-panda:7897944701"]');
    await row.locator('.fbd-bug-title-btn').click();
    const drawer = page.getByTestId('bug-drawer');
    await expect(drawer).toBeVisible();
    const button = drawer.getByTestId('drawer-cleanup');
    await button.scrollIntoViewIfNeeded();
    const hint = drawer.locator('.fbd-danger-zone > span');
    const [hintBox, buttonBox] = await Promise.all([hint.boundingBox(), button.boundingBox()]);
    expect(hintBox).toBeTruthy();
    expect(buttonBox).toBeTruthy();
    // Same row: the button overlaps the hint vertically and sits to its right.
    expect(buttonBox!.y).toBeLessThan(hintBox!.y + hintBox!.height);
    expect(buttonBox!.y + buttonBox!.height).toBeGreaterThan(hintBox!.y);
    expect(buttonBox!.x).toBeGreaterThanOrEqual(hintBox!.x + hintBox!.width - 1);
  });

  test('requirement and run pickers are liquid-glass selects with halo focus and glass option lists', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.board);
    const picker = page.getByTestId('requirement-picker');
    const select = page.getByRole('combobox', { name: '切换需求' });
    await waitForGlassReady(select);
    await select.focus();
    await expect
      .poll(async () => await select.evaluate((el) => getComputedStyle(el).boxShadow))
      .toContain('rgba(45, 92, 242');
    await expect
      .poll(async () => await select.evaluate((el) => getComputedStyle(el).borderColor))
      .toBe('rgb(45, 92, 242)');
    const focused = await select.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        outlineStyle: cs.outlineStyle,
        boxShadow: cs.boxShadow,
        borderColor: cs.borderColor,
        glassHost: el.hasAttribute('data-glass-host'),
        glassReady: el.hasAttribute('data-glass-ready'),
      };
    });
    expect(focused.outlineStyle).toBe('none');
    expect(focused.boxShadow).toContain('rgba(45, 92, 242');
    expect(focused.borderColor).toBe('rgb(45, 92, 242)');
    expect(focused.glassHost).toBe(true);
    expect(focused.glassReady).toBe(true);
    await expect(picker).toContainText('需求 #712374811');

    await select.click();
    const popup = page.locator('[data-glass-popup]').last();
    await expect(popup).toBeVisible();
    await expect(popup).toContainText('数据面板二期需求');
    await expect(page.getByRole('option', { name: /需求 #712374811/ })).toBeVisible();
    await page.keyboard.press('Escape');

    const timeSelect = page.getByRole('combobox', { name: '筛选时间段' });
    const timePicker = page.getByTestId('time-picker');
    await timeSelect.hover();
    await expect
      .poll(async () => await timeSelect.evaluate((el) => getComputedStyle(el).boxShadow))
      .toContain('rgba(45, 92, 242, 0.14)');
    await expect(timePicker).toBeVisible();
    await timeSelect.click();
    await expect(page.locator('[data-glass-popup]').last()).toContainText('全部时间');
    await page.keyboard.press('Escape');
  });
});
