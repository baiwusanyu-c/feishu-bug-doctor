import { expect, test, type Locator } from '@playwright/test';
import { DEMO_ROUTES, gotoApp, waitForGlassReady } from './helpers';

test.describe('P2 · 需求与调度', () => {
  test('renders requirements, development branches, triggers and status mapping controls', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    await expect(page.getByRole('heading', { name: '需求与调度', level: 1 })).toBeVisible();
    const card = page.getByTestId('requirement-card-712374811');
    await expect(card).toContainText('数据面板二期需求');
    await expect(card).toContainText('关联工作项 12 个');
    await expect(card.locator('[data-testid^="trigger-row-"]')).toHaveCount(3);
    await expect(card).toContainText('每天 01:00');
    await expect(card).toContainText('每周二、四 01:00');
    await expect(card).toContainText('每周一 09:00');
    await expect(card).toContainText('下次 12-24 01:00');
    await expect(card.getByRole('combobox')).toContainText('feature/data-panel-2');
    await expect(page.getByTestId('requirement-card-712374900')).toContainText('feature/mobile-adapt');
    await expect(page.getByRole('tab', { name: /缺陷工作台/ })).toHaveCount(0); // GlassTabs is a radiogroup, not ARIA tabs
    await expect(page.locator('.fbd-page-tabs')).toContainText('缺陷工作台3');
    // The three mappings are real liquid-glass selects now, not flat native <select> pills.
    await expect(page.locator('.fbd-status-map select')).toHaveCount(0);
    await expect(page.locator('.fbd-status-map [role="combobox"]')).toHaveCount(3);
    const statusSelect = page.getByRole('combobox', { name: '拉单入口状态名' });
    await expect(statusSelect).toContainText('待处理');
    await statusSelect.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        statusSelect.evaluate((el) => el.hasAttribute('data-glass-host') && el.hasAttribute('data-glass-ready')),
      )
      .toBe(true);
    await statusSelect.focus();
    await page.waitForTimeout(200);
    const selectStyles = await statusSelect.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { outlineStyle: cs.outlineStyle, boxShadow: cs.boxShadow, borderColor: cs.borderColor };
    });
    expect(selectStyles.outlineStyle).toBe('none');
    expect(selectStyles.boxShadow).not.toBe('none');
    await expect(page.getByRole('combobox', { name: '验收通过第一步目标状态名' })).toContainText('处理中');
    await expect(page.getByRole('combobox', { name: '验收通过第二步目标状态名' })).toContainText('待验证');
  });

  test('changes the requirement-level development branch using the GlassSelect', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    const card = page.getByTestId('requirement-card-712374811');
    const combobox = card.getByRole('combobox');
    const triggerBox = await combobox.boundingBox();
    expect(triggerBox!.height).toBeLessThanOrEqual(40);
    await combobox.click();
    await expect(page.getByRole('option', { name: 'release/v1.4' })).toBeVisible();
    await page.waitForTimeout(450);
    const popupBox = await page.locator('[data-glass-popup]').last().boundingBox();
    expect(popupBox!.width).toBeLessThanOrEqual(320);
    expect(Math.abs(popupBox!.x - triggerBox!.x)).toBeLessThanOrEqual(2);
    await page.getByRole('option', { name: 'release/v1.4' }).click();
    await expect(card.getByRole('combobox')).toContainText('release/v1.4');
  });

  test('auto-updates the branch list on entry and offers a manual update action inside the dropdown', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    const card = page.getByTestId('requirement-card-712374811');
    await card.getByRole('combobox').click();
    // dev-v2.8 exists on the demo remote but not in the cached project snapshot.
    await expect(page.getByRole('option', { name: 'dev-v2.8' })).toBeVisible();
    const refresh = page.getByTestId('refresh-branches-proj-panda');
    await expect(refresh).toBeVisible();
    await expect(refresh).toContainText('手动更新');
    await refresh.click();
    await expect(page.getByTestId('bug-doctor-app').getByText('分支列表已更新', { exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: 'dev-v2.8' })).toBeVisible();
  });

  test('adds a requirement from a URL or ID and later unbinds it after confirmation', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    const input = page.getByRole('textbox', { name: '飞书需求链接或需求 ID' });
    await input.fill('https://project.feishu.cn/chapanda/story/detail/712374966');
    await page.getByTestId('add-requirement-submit').click();
    const added = page.getByTestId('requirement-card-712374966');
    await expect(added).toBeVisible();
    await expect(added).toContainText('数据导出中心改版');
    await expect(added.getByRole('combobox')).toContainText('main');
    await expect(input).toHaveValue('');
    // No second white shell behind the glass input (the old .add-input backdrop).
    const shell = await page.locator('.fbd-add-input').evaluate((el) => {
      const cs = getComputedStyle(el);
      const host = el.querySelector('[data-glass-host]');
      return {
        background: cs.backgroundColor,
        shadow: cs.boxShadow,
        hostWidth: host?.getBoundingClientRect().width ?? 0,
        wrapWidth: el.getBoundingClientRect().width,
      };
    });
    expect(shell.background).toBe('rgba(0, 0, 0, 0)');
    expect(shell.shadow).toBe('none');
    expect(shell.wrapWidth - shell.hostWidth).toBeLessThanOrEqual(4);

    await added.getByRole('button', { name: '解绑' }).click();
    await expect(page.getByTestId('confirm-dialog')).toContainText('解绑需求？');
    await page.getByTestId('confirm-dialog-action').click();
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);
    await expect(page.getByTestId('requirement-card-712374966')).toHaveCount(0);
    await expect(page.locator('[data-testid^="requirement-card-"]')).toHaveCount(2);
  });

  test('loads my Feishu requirements in a dialog and imports the selected ones', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    await page.getByTestId('load-requirements').click();
    await expect(page.getByTestId('load-requirements-dialog')).toBeVisible();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(350);
    const sizeOf = (locator: ReturnType<typeof page.getByTestId>) =>
      locator.evaluate((el) => ({ w: (el as HTMLElement).offsetWidth, h: (el as HTMLElement).offsetHeight }));
    const loadCancelSize = await sizeOf(page.getByTestId('cancel-load-requirements'));
    const loadConfirmSize = await sizeOf(page.getByTestId('confirm-import-requirements'));
    expect(loadCancelSize.h).toBe(loadConfirmSize.h);
    expect(Math.abs(loadCancelSize.w - loadConfirmSize.w)).toBeLessThanOrEqual(1);
    await expect(page.getByTestId('import-item-712374811')).toBeDisabled();
    await expect(page.getByTestId('import-item-712374977')).toBeVisible();
    await page.getByTestId('import-item-712374977').check();
    await page.getByTestId('confirm-import-requirements').click();
    await expect(page.getByTestId('load-requirements-dialog')).toHaveCount(0);
    await expect(page.getByTestId('requirement-card-712374977')).toBeVisible();
    await expect(page.getByTestId('requirement-card-712374977')).toContainText('报表中心权限梳理');
  });

  test('adds a preset trigger, toggles a paused rule and updates the project status mapping', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    const card = page.getByTestId('requirement-card-712374811');
    await card.getByRole('button', { name: /添加触发规则/ }).click();
    await expect(page.getByTestId('trigger-dialog')).toBeVisible();
    const kindSelect = page.getByRole('combobox', { name: '规则类型' });
    await expect(kindSelect).toContainText('每天 01:00（cron）');
    await expect(page.getByTestId('trigger-dialog').locator('select')).toHaveCount(0);
    await kindSelect.click();
    await page.getByRole('option', { name: /每周二、四 01:00/ }).click();
    await page.getByTestId('save-trigger').click();
    await expect(page.getByTestId('trigger-dialog')).toHaveCount(0);
    await expect(card.locator('[data-testid^="trigger-row-"]')).toHaveCount(4);
    await expect(card).toContainText('每周二、四 01:00');

    const pausedRow = page.getByTestId('trigger-row-trg-monday-811');
    await expect(pausedRow).toContainText('已暂停');
    await pausedRow.getByRole('switch').click();
    await expect(pausedRow).not.toContainText('已暂停');
    await expect(pausedRow).toContainText('下次');

    const statusSelect = page.getByRole('combobox', { name: '拉单入口状态名' });
    await statusSelect.click();
    await page.getByRole('option', { name: '处理中' }).click();
    await expect(statusSelect).toContainText('处理中');
  });

  test('deletes a trigger through the row overflow menu', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    const card = page.getByTestId('requirement-card-712374811');
    const row = page.getByTestId('trigger-row-trg-monday-811');
    await row.getByRole('button', { name: /触发规则.*更多操作/ }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(page.getByRole('menuitem', { name: '编辑规则' })).toBeVisible();
    await page.getByRole('menuitem', { name: '删除规则' }).click();
    await expect(page.getByTestId('confirm-dialog')).toContainText('删除这条触发规则？');
    await page.getByTestId('confirm-dialog-action').click();
    await expect(row).toHaveCount(0);
    await expect(card.locator('[data-testid^="trigger-row-"]')).toHaveCount(2);
  });

  test('trigger row menu is visible; edit opens the prefilled dialog; requirement cards no longer show a dead overflow menu', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    await expect(page.getByRole('button', { name: /需求 #712374811 的更多操作/ })).toHaveCount(0);
    await expect(page.getByRole('menuitem')).toHaveCount(0);

    const row = page.getByTestId('trigger-row-trg-monday-811');
    await row.getByRole('button', { name: /触发规则.*更多操作/ }).click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox!.width).toBeGreaterThanOrEqual(150);
    expect(menuBox!.height).toBeGreaterThanOrEqual(80);
    await expect(page.getByRole('menuitem')).toHaveText(['编辑规则', '删除规则']);
    // The popup's inner glass list was stuck at opacity 0 with the asChild trigger; it is now 1.
    await expect
      .poll(async () => await menu.locator('[data-glass-list]').evaluate((el) => Number(getComputedStyle(el).opacity)))
      .toBeGreaterThan(0.95);
    await page.getByRole('menuitem', { name: '编辑规则' }).click();
    await expect(page.getByTestId('trigger-dialog')).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page.getByRole('combobox', { name: '规则类型' })).toContainText('每周一 09:00（cron）');
    const sizeOf = (locator: ReturnType<typeof page.getByTestId>) =>
      locator.evaluate((el) => ({ w: (el as HTMLElement).offsetWidth, h: (el as HTMLElement).offsetHeight }));
    const cancelSize = await sizeOf(page.getByTestId('cancel-trigger'));
    const saveSize = await sizeOf(page.getByTestId('save-trigger'));
    expect(cancelSize.h).toBe(saveSize.h);
    expect(Math.abs(cancelSize.w - saveSize.w)).toBeLessThanOrEqual(1);
    await page.getByTestId('cancel-trigger').click();
    await expect(page.getByTestId('trigger-dialog')).toHaveCount(0);
  });

  test('移出项目 is a red liquid-glass button and the confirm dialog has equal-sized actions', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    const removeBtn = page.getByTestId('remove-project-button');
    await waitForGlassReady(removeBtn);
    const btnInfo = await removeBtn.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        cls: el.className,
        color: cs.color,
        opacity: Number(cs.opacity),
        bg: cs.backgroundColor,
        ready: el.hasAttribute('data-glass-ready'),
      };
    });
    expect(btnInfo.cls).toContain('fbd-gbtn-danger');
    expect(btnInfo.cls).toContain('bg-[var(--fbd-danger-solid)]');
    expect(btnInfo.color).toBe('rgb(255, 255, 255)');
    expect(btnInfo.ready).toBe(true);
    await removeBtn.hover();
    await expect
      .poll(async () => await removeBtn.evaluate((el) => Number(getComputedStyle(el).opacity)))
      .toBeLessThan(btnInfo.opacity);
    expect(await removeBtn.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(btnInfo.bg);
    await removeBtn.click();
    await expect(page.getByTestId('confirm-dialog')).toBeVisible();
    await page.waitForTimeout(300);
    const confirm = page.getByTestId('confirm-dialog-action');
    expect(await confirm.getAttribute('class')).toContain('fbd-gbtn-danger');
    expect(await confirm.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 255, 255)');
    const sizeOf = (locator: ReturnType<typeof page.getByTestId>) =>
      locator.evaluate((el) => ({ w: (el as HTMLElement).offsetWidth, h: (el as HTMLElement).offsetHeight }));
    const cancelSize = await sizeOf(page.getByTestId('cancel-confirm'));
    const confirmSize = await sizeOf(confirm);
    expect(cancelSize.h).toBe(confirmSize.h);
    expect(Math.abs(cancelSize.w - confirmSize.w)).toBeLessThanOrEqual(1);
    await page.getByTestId('cancel-confirm').click();
    await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '需求与调度', level: 1 })).toBeVisible();
  });

  test('redundant footer copy is removed from projects, requirements and settings', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.projects);
    await expect(page.getByText(/凭证仅保存在本机。每个 bug 的诊治都写入项目根/)).toHaveCount(0);
    await expect(page.locator('.note-line')).toHaveCount(0);

    await gotoApp(page, DEMO_ROUTES.requirements);
    await expect(page.getByTestId('scheduler-note')).toHaveCount(0);
    await expect(page.getByText(/调度由插件内常驻的调度器执行/)).toHaveCount(0);
    await expect(page.locator('.note-line')).toHaveCount(0);

    await gotoApp(page, DEMO_ROUTES.settings);
    await expect(page.locator('.fbd-settings-foot')).toHaveCount(0);
    await expect(page.getByText(/数据目录\s+D:\/dsh-default-workspace\/feishu-bug-doctor/)).toHaveCount(0);
  });

  test('manual pull fetches pending bugs without a trigger and opens the pending pool', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    const pull = page.getByTestId('manual-pull-712374811');
    await expect(pull).toContainText('手动拉取');
    await pull.click();
    await expect(page.getByRole('radio', { name: /待修复/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('pending-summary')).toContainText('3 个 bug 还没有开始修复');
    await expect(page.locator('[data-group="pending"]')).toHaveCount(3);
  });

  test('clickable text buttons are blue and get a hover underline; the active page tab is brand-colored', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    const card = page.getByTestId('requirement-card-712374811');
    const unbind = card.getByRole('button', { name: '解绑' });
    expect(await unbind.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(45, 92, 242)');
    await unbind.hover();
    await expect
      .poll(async () => await unbind.evaluate((el) => getComputedStyle(el).textDecorationLine))
      .toContain('underline');

    const activeTab = page.locator('.fbd-page-tabs [role="radio"][aria-checked="true"]');
    expect(await activeTab.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(45, 92, 242)');
  });

  test('every GlassSelect trigger keeps the same text (and layout width) on hover — no late prefix/text swap', async ({
    page,
  }) => {
    const normalize = async (locator: Locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim();
    const assertStable = async (locator: Locator) => {
      await expect(locator).toBeVisible();
      const before = await normalize(locator);
      const widthBefore = await locator.evaluate((el) => (el as HTMLElement).offsetWidth);
      expect(before.length).toBeGreaterThan(0);
      await locator.hover();
      await page.waitForTimeout(240);
      expect(await normalize(locator)).toBe(before);
      expect(await locator.evaluate((el) => (el as HTMLElement).offsetWidth)).toBe(widthBefore);
      await page.mouse.move(2, 2);
      await page.waitForTimeout(140);
    };

    await gotoApp(page, DEMO_ROUTES.requirements);
    await assertStable(page.locator('.fbd-branch-select [role="combobox"]').first());
    await assertStable(page.getByRole('combobox', { name: '拉单入口状态名' }));
    await assertStable(page.getByRole('combobox', { name: '验收通过第一步目标状态名' }));
    await assertStable(page.getByRole('combobox', { name: '验收通过第二步目标状态名' }));

    await gotoApp(page, DEMO_ROUTES.runs);
    await assertStable(page.getByRole('combobox', { name: '按触发方式筛选运行历史' }));
    await assertStable(page.getByRole('combobox', { name: '按需求筛选运行历史' }));

    await gotoApp(page, DEMO_ROUTES.board);
    await assertStable(page.getByRole('combobox', { name: '切换需求' }));
    await assertStable(page.getByRole('combobox', { name: '筛选时间段' }));
  });
});
