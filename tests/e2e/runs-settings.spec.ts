import { expect, test, type Locator } from '@playwright/test';
import { clickProjectTab, DEMO_ROUTES, gotoApp, waitForGlassReady } from './helpers';

test.describe('P5 · 运行历史', () => {
  test('renders five runs, filters by trigger / requirement / search, and shows the gate failure', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.runs);
    await expect(page.getByRole('heading', { name: '运行历史', level: 1 })).toBeVisible();
    await expect(page.locator('tbody tr')).toHaveCount(5);
    await expect(page.getByTestId('run-row-712374811@2026-12-23')).toContainText('待验收 3');
    await expect(page.getByTestId('run-row-712374811@2026-12-22')).toContainText('整轮失败');
    await expect(page.getByTestId('run-row-712374811@2026-12-20')).toContainText('无待处理缺陷');
    await expect(page.getByTestId('gate-error-712374811@2026-12-22')).toContainText('Trellis 未初始化');

    const triggerCombo = page.getByRole('combobox', { name: '按触发方式筛选运行历史' });
    await triggerCombo.click();
    await page.getByRole('option', { name: '触发 手动' }).click();
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await expect(page.getByTestId('run-row-712374811@2026-12-22#manual-1')).toBeVisible();
    await triggerCombo.click();
    await page.getByRole('option', { name: '触发 全部' }).click();
    const reqCombo = page.getByRole('combobox', { name: '按需求筛选运行历史' });
    await reqCombo.click();
    await page.getByRole('option', { name: '需求 #712374900 · 移动端适配专项' }).click();
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await expect(page.locator('tbody tr')).toContainText('移动端适配专项');
    await reqCombo.click();
    await page.getByRole('option', { name: '需求 全部' }).click();

    const search = page.getByRole('textbox', { name: '搜索需求或日期' });
    await search.fill('12-20');
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await expect(page.locator('tbody tr')).toContainText('无待处理缺陷');
    await search.fill('zzz');
    await expect(page.getByText('没有符合筛选条件的记录')).toBeVisible();
    await page.getByRole('button', { name: '清空筛选' }).click();
    await expect(page.locator('tbody tr')).toHaveCount(5);
  });

  test('opens the gate failure log, and an older run can be opened in the board', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.runs);
    const gateError = page.getByTestId('gate-error-712374811@2026-12-22');
    await gateError.getByRole('button', { name: /查看本轮日志/ }).click();
    await expect(page.getByTestId('log-dialog')).toBeVisible();
    await expect(page.getByTestId('doctor-log-json')).toContainText('"directory"');
    await page.getByTestId('log-dialog').getByRole('button', { name: '关闭' }).click();

    await page.getByTestId('open-run-712374811@2026-12-22').click();
    await expect(page.getByRole('heading', { name: '缺陷工作台', level: 1 })).toBeVisible();
    await expect(page.getByRole('radio', { name: /无法修复/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('gate-error-banner')).toContainText('门禁未通过');
    await expect(page.getByTestId('time-picker')).toContainText('12-22 01时');
  });

  test('entering the board from the latest run selects it and shows waiting acceptance', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.runs);
    await page.getByTestId('open-run-712374811@2026-12-23').click();
    await expect(page.getByRole('heading', { name: '缺陷工作台', level: 1 })).toBeVisible();
    await expect(page.getByRole('radio', { name: /待验收/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('time-picker')).toContainText('12-23 01时');
  });

  test('an unlinked requirement keeps its run history readable instead of dead links', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    const card = page.getByTestId('requirement-card-712374811');
    await card.getByRole('button', { name: '解绑' }).click();
    await page.getByTestId('confirm-dialog-action').click();
    await expect(page.getByTestId('requirement-card-712374811')).toHaveCount(0);

    await clickProjectTab(page, '运行历史');
    await expect(page.getByRole('heading', { name: '运行历史', level: 1 })).toBeVisible();
    const row = page.getByTestId('run-row-712374811@2026-12-23');
    await expect(row).toContainText('已解绑');

    const reqFilter = page.getByRole('combobox', { name: '按需求筛选运行历史' });
    await reqFilter.click();
    const unboundOption = page.getByRole('option', { name: '需求 数据面板二期需求 · 已解绑' });
    await expect(unboundOption).toBeVisible();
    await unboundOption.click();
    await expect(page.locator('tbody tr')).toHaveCount(4);
    await reqFilter.click();
    await page.getByRole('option', { name: '需求 全部' }).click();
    await expect(page.locator('tbody tr')).toHaveCount(5);

    await page.getByTestId('open-run-712374811@2026-12-23').click();

    await expect(page.getByRole('heading', { name: '缺陷工作台', level: 1 })).toBeVisible();
    await expect(page.getByTestId('unbound-requirement-banner')).toBeVisible();
    await expect(page.getByTestId('bug-row-7897944646')).toBeVisible();
    await expect(page.getByTestId('go-accept-7897944646')).toHaveCount(0);

    // The requirement picker lists the historical requirement and can switch to a bound one.
    const picker = page.getByTestId('requirement-picker').getByRole('combobox');
    await picker.click();
    await expect(page.getByRole('option', { name: '需求 #712374811 · 数据面板二期需求 · 已解绑' })).toBeVisible();
    await page.getByRole('option', { name: '需求 #712374900 · 移动端适配专项' }).click();
    await expect(page.getByTestId('unbound-requirement-banner')).toHaveCount(0);
    await expect(page.getByRole('radio', { name: /待修复/ })).toBeVisible();

    await picker.click();
    await page.getByRole('option', { name: '需求 #712374811 · 数据面板二期需求 · 已解绑' }).click();
    await expect(page.getByTestId('unbound-requirement-banner')).toBeVisible();
    await expect(page.getByRole('radio', { name: /待修复/ })).toHaveCount(0);

    // Fixing rows stay visible but lose their abort action; the drawer is read-only.
    await page.getByRole('radio', { name: /修复中/ }).click();
    await expect(page.getByTestId('bug-row-7897944820')).toBeVisible();
    await expect(page.getByTestId('abort-7897944820')).toHaveCount(0);
    await page.getByTestId('bug-row-7897944820').locator('.fbd-bug-title-btn').click();
    await expect(page.getByTestId('bug-drawer')).toBeVisible();
    await expect(page.getByTestId('drawer-unbound-notice')).toBeVisible();
    await expect(page.getByTestId('drawer-abort')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('bug-drawer')).toHaveCount(0);

    await page.getByRole('button', { name: /去重新绑定/ }).click();
    await expect(page.getByRole('heading', { name: '需求与调度', level: 1 })).toBeVisible();
    await expect(page.getByTestId('requirement-card-712374811')).toHaveCount(0);
    await expect(page.getByTestId('requirement-card-712374900')).toBeVisible();
  });

  test('run-history filter pickers are liquid-glass selects with halo focus, hover feedback and an active state', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.runs);
    const triggerFilter = page.getByTestId('trigger-filter');
    const triggerSelect = page.getByRole('combobox', { name: '按触发方式筛选运行历史' });
    await waitForGlassReady(triggerSelect);
    await triggerSelect.focus();
    await expect
      .poll(async () => await triggerSelect.evaluate((el) => getComputedStyle(el).boxShadow))
      .toContain('rgba(45, 92, 242');
    await expect
      .poll(async () => await triggerSelect.evaluate((el) => getComputedStyle(el).borderColor))
      .toBe('rgb(45, 92, 242)');
    const focused = await triggerSelect.evaluate((el) => {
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
    expect(focused.borderColor).toBe('rgb(45, 92, 242)');
    expect(focused.glassHost).toBe(true);
    expect(focused.glassReady).toBe(true);

    await triggerSelect.click();
    const popup = page.locator('[data-glass-popup]').last();
    await expect(popup).toBeVisible();
    await expect(popup).toContainText('触发 手动');
    await page.getByRole('option', { name: '触发 手动' }).click();
    await expect.poll(async () => await triggerFilter.getAttribute('class')).toContain('is-active');
    await expect(triggerSelect).toContainText('触发 手动');
    expect(await triggerSelect.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(45, 92, 242)');

    const reqFilter = page.getByTestId('requirement-filter');
    const reqSelect = page.getByRole('combobox', { name: '按需求筛选运行历史' });
    await reqSelect.hover();
    await expect
      .poll(async () => await reqSelect.evaluate((el) => getComputedStyle(el).boxShadow))
      .toContain('rgba(45, 92, 242, 0.14)');
    await expect(reqFilter).toBeVisible();
  });
});

test.describe('外观与提交约定', () => {
  test('theme menu switches light / dark / system; dark mode reaches tokens and glass controls', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.settings);
    const trigger = page.getByTestId('theme-menu-trigger');
    await expect(trigger).toContainText('跟随系统');
    expect(await page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme'))).toBe(false);

    await trigger.click();
    await page.getByTestId('theme-option-dark').click();
    await expect(trigger).toContainText('深色');
    await expect.poll(() => page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme'))).toBe(true);
    await expect
      .poll(() =>
        page.locator('.fbd-root').evaluate((el) => getComputedStyle(el).getPropertyValue('--dsw-alias-bg-base').trim()),
      )
      .toBe('#0b1424');
    await expect
      .poll(() =>
        page
          .locator('.fbd-root')
          .evaluate((el) => getComputedStyle(el).getPropertyValue('--dsw-alias-label-primary').trim()),
      )
      .toBe('#f2f7ff');
    await expect
      .poll(() =>
        page
          .locator('.fbd-root')
          .evaluate((el) => getComputedStyle(el).getPropertyValue('--fbd-glass-btn-border').trim()),
      )
      .toBe('#5c7a9e');
    await expect
      .poll(() =>
        page.locator('.fbd-root').evaluate((el) => getComputedStyle(el).getPropertyValue('--glass-tint').trim()),
      )
      .toBe('#1b2d48');
    await expect.poll(() => page.locator('.fbd-root [data-glass-host][data-glass-tone="light"]').count()).toBe(0);
    await expect
      .poll(() =>
        page
          .locator('.fbd-root')
          .evaluate((el) => getComputedStyle(el).getPropertyValue('--fbd-btn-primary-bg').trim()),
      )
      .toBe('#3157e3');
    const verify = page.getByTestId('verify-feishu');
    await verify.focus();
    await page.keyboard.down('Space');
    await expect.poll(() => verify.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    await page.keyboard.up('Space');

    // The standalone preview persists the choice to localStorage + the URL, so a reload keeps dark.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('theme-menu-trigger')).toContainText('深色');
    await expect.poll(() => page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme'))).toBe(true);

    // A GlassSelect's own Tailwind dark text now follows DSH's body palette attribute.
    await gotoApp(page, DEMO_ROUTES.requirements);
    const statusSelect = page.getByRole('combobox', { name: '拉单入口状态名' });
    await expect.poll(() => statusSelect.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(242, 247, 255)');
    await expect(page.locator('.fbd-status-map [data-slot="select-label"]')).toHaveCount(3);

    await page.getByTestId('theme-menu-trigger').click();
    await page.getByTestId('theme-option-system').click();
    await expect(page.getByTestId('theme-menu-trigger')).toContainText('跟随系统');
    await expect.poll(() => page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme'))).toBe(false);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(() => page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme'))).toBe(true);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme'))).toBe(false);
  });

  test('opening the theme menu keeps its trigger visible and marks the selected option', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.settings);
    const trigger = page.getByTestId('theme-menu-trigger');
    const before = await trigger.boundingBox();
    await trigger.click();

    await expect(page.getByTestId('theme-menu')).toBeVisible();
    await page.waitForTimeout(600);
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(await trigger.evaluate((el) => el.hasAttribute('data-glass-morphing'))).toBe(false);
    expect(await trigger.evaluate((el) => getComputedStyle(el, '::after').boxShadow)).not.toBe('none');
    expect(await trigger.locator('.fbd-theme-label').evaluate((el) => getComputedStyle(el).filter)).not.toContain(
      'opacity(0)',
    );
    const after = await trigger.boundingBox();
    expect(after).toEqual(before);

    const menuBox = await page.getByTestId('theme-menu').boundingBox();
    expect(menuBox!.y).toBeGreaterThan(after!.y + after!.height);
    const selected = page.getByTestId('theme-option-system');
    await expect(selected).toHaveAttribute('aria-checked', 'true');
    expect(await selected.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');

    await page.getByTestId('theme-option-dark').click();
    await expect(trigger).toContainText('深色');
    await expect(page.getByTestId('theme-menu')).toHaveCount(0);
    expect(await trigger.evaluate((el) => document.activeElement === el)).toBe(true);

    await page.setViewportSize({ width: 390, height: 844 });
    await trigger.click();
    await expect(page.getByTestId('theme-menu')).toBeVisible();
    await page.waitForTimeout(400);
    const narrowMenu = await page.getByTestId('theme-menu').boundingBox();
    expect(narrowMenu!.x).toBeGreaterThanOrEqual(12);
    expect(narrowMenu!.x + narrowMenu!.width).toBeLessThanOrEqual(378);
  });

  test('the settings switch can turn requirement-id suffixes off and updates the requirements copy', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.settings);
    const control = page.getByTestId('setting-require-requirement-id');
    const toggle = control.getByRole('switch', { name: '提交标题附带需求 ID' });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(page.getByTestId('settings-save-state')).toContainText('已保存');

    // Stay in the same in-memory app: a page.goto reload would recreate the demo snapshot.
    await page.evaluate(() => {
      window.location.hash = '#/projects/proj-panda/requirements';
    });
    await expect(page.getByRole('heading', { name: '需求与调度', level: 1 })).toBeVisible();
    await expect(page.getByText('缺陷按需求拉取；MR/PR 目标分支（开发主分支）在这里设。')).toBeVisible();
    await expect(
      page.getByText('缺陷按需求拉取；提交标题的 [需求id]、MR/PR 目标分支（开发主分支）都在这里设。'),
    ).toHaveCount(0);
  });
});

test.describe('P6 · 设置', () => {
  test('shows credential status, verifies Feishu, imports the global token and saves a new token by blur', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.settings);
    await expect(page.getByRole('heading', { name: '设置', level: 1 })).toBeVisible();
    const feishuCard = page.getByTestId('settings-card-feishu');
    await expect(feishuCard).toContainText('已连接');
    const tokenInput = page.getByTestId('secret-input-feishuMcpToken');
    await expect(tokenInput).toHaveAttribute('type', 'password');
    await expect(tokenInput).toHaveValue('••••••••••••');
    await expect(tokenInput).toHaveAttribute('placeholder', '');
    await expect(page.getByText(/尾号/)).toHaveCount(0);
    for (const kind of ['codeupPat', 'githubPat', 'feishuBotWebhook', 'feishuBotSecret']) {
      const field = page.getByTestId(`secret-input-${kind}`);
      await expect(field).toHaveAttribute('type', 'password');
      await expect(field).toHaveValue('••••••••••••');
      await expect(field).toHaveAttribute('placeholder', '');
    }
    await expect(page.getByTestId('settings-card-platform')).toContainText('云效 Codeup');
    await expect(page.getByTestId('settings-card-platform')).toContainText('GitHub');
    await expect(page.getByTestId('settings-card-notify')).toContainText('飞书机器人通知');
    await expect(page.getByTestId('settings-card-defaults')).toContainText('夜间并发上限');

    await page.getByTestId('verify-feishu').click();
    await expect(feishuCard.getByTestId('feishu-verify-result')).toContainText('连接成功');
    await expect(feishuCard.getByTestId('feishu-verify-result')).toContainText('可见 3 个空间');

    await page.getByTestId('import-feishu-token').click();
    await expect(feishuCard.getByTestId('import-feishu-result')).toContainText('已从全局 MCP 配置导入 Token');

    await tokenInput.fill('m-new-token-9876');
    await tokenInput.press('Tab');
    await expect(tokenInput).toHaveValue('••••••••••••');
    await expect(tokenInput).toHaveAttribute('type', 'password');
    await expect(feishuCard).toContainText('待验证');
    await page.getByTestId('verify-feishu').click();
    await expect(feishuCard.getByTestId('feishu-verify-result')).toContainText('连接成功');
  });

  test('switches Feishu storage mode to a custom file and shows the absolute path + plaintext warning', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.settings);
    const feishuCard = page.getByTestId('settings-card-feishu');
    await feishuCard.getByText('自定义文件', { exact: true }).click();
    const pathInput = page.getByTestId('feishu-file-path');
    await expect(pathInput).toBeVisible();
    await expect(pathInput).toHaveValue(/feishu\.json$/);
    await expect(feishuCard).toContainText('自定义文件为明文');
    await feishuCard.getByText('DSH 凭据库（推荐）', { exact: true }).click();
    await expect(page.getByTestId('feishu-file-path')).toHaveCount(0);
    await expect(feishuCard).toContainText('DSH 凭据库（推荐）');
  });

  test('verifies the code platforms, sends a test notification and saves treatment defaults', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.settings);
    await page.getByTestId('verify-codeup').click();
    await expect(page.getByTestId('codeup-verify-result')).toContainText('panda-claw-web');
    await page.getByTestId('verify-github').click();
    await expect(page.getByTestId('github-verify-result')).toContainText('liquid-verre-rs');
    await page.getByTestId('send-test-notify').click();
    await expect(page.getByTestId('notify-verify-result')).toContainText('已发送测试消息（消息卡片）');

    const concurrency = page.getByTestId('settings-concurrency');
    await concurrency.fill('7');
    await concurrency.press('Tab');
    await expect(page.getByTestId('settings-card-defaults')).toContainText('已保存');
    await expect(concurrency).toHaveValue('7');

    await concurrency.fill('99');
    await concurrency.press('Tab');
    await expect(concurrency).toHaveValue('7');

    const logDir = page.getByTestId('settings-log-dir');
    await logDir.fill('.bug-log');
    await logDir.press('Tab');
    await expect(logDir).toHaveValue('.bug-log');
    await expect(page.getByTestId('settings-data-dir')).toHaveValue('D:\\dsh-default-workspace\\feishu-bug-doctor');
  });

  test('validates the notify message format and scrolls to a section via the settings nav', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.settings);
    const notifyCard = page.getByTestId('settings-card-notify');
    await notifyCard.getByText('纯文本', { exact: true }).click();
    await expect(notifyCard.getByText('已保存')).toBeVisible();
    await page.getByTestId('settings-nav-defaults').click();
    await expect(page.getByTestId('settings-card-defaults')).toBeVisible();
    await expect(page.getByTestId('settings-nav-defaults')).toHaveAttribute('aria-current', 'true');
    await expect
      .poll(async () => await page.evaluate(() => document.querySelector('.fbd-scroll')?.scrollTop ?? 0))
      .toBeGreaterThan(100);
    const scrollState = await page.evaluate(() => {
      const root = document.querySelector('.fbd-root') as HTMLElement;
      const scroller = document.querySelector('.fbd-scroll') as HTMLElement;
      return {
        rootScrollTop: root.scrollTop,
        scrollerTop: scroller.getBoundingClientRect().top,
        rootHeight: root.getBoundingClientRect().height,
        innerHeight: window.innerHeight,
        windowScrollY: window.scrollY,
      };
    });
    expect(scrollState.rootScrollTop).toBe(0);
    expect(Math.abs(scrollState.scrollerTop)).toBeLessThanOrEqual(1);
    expect(scrollState.rootHeight).toBeGreaterThanOrEqual(scrollState.innerHeight - 1);
    expect(scrollState.windowScrollY).toBe(0);
  });

  test('settings copy is concise and drops the old tail and helper paragraphs', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.settings);
    await expect(page.getByText('凭证只保存在本机，不回显。')).toBeVisible();
    for (const removed of [
      '输入新值后离开输入框即保存',
      '敏感值不回显，只保留尾号',
      '按项目 remote 的主机名自动路由',
      '插件内置的消息通道',
      'git push 走本机 git 凭据',
      '单 bug 不设超时；运行中可随时手动终止',
    ]) {
      await expect(page.getByText(removed)).toHaveCount(0);
    }
    const textLength = (await page.locator('.fbd-settings-col').innerText()).length;
    // The new self-check prompt area adds one explanation and one status row. Keep the general
    // settings copy concise without treating the editable prompt itself (a textarea value, not
    // innerText) as helper prose.
    expect(textLength).toBeLessThan(1100);
  });

  test('verification results sit below action rows without moving buttons, and toasts clear the DSH window controls', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.settings);
    // offset* ignores hover/press transforms; it changes only when the button's layout box moves.
    const layout = (locator: Locator) =>
      locator.evaluate((el) => {
        const node = el as HTMLElement;
        return { left: node.offsetLeft, top: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight };
      });

    const feishuButton = page.getByTestId('verify-feishu');
    const beforeFeishuLayout = await layout(feishuButton);
    const feishuIconAlign = await feishuButton.evaluate((el) => {
      const icon = el.querySelector('svg')?.getBoundingClientRect();
      const label = el.querySelector('.fbd-gbtn-label')?.getBoundingClientRect();
      return { iconCy: icon ? icon.y + icon.height / 2 : null, labelCy: label ? label.y + label.height / 2 : null };
    });
    expect(Math.abs(feishuIconAlign.iconCy! - feishuIconAlign.labelCy!)).toBeLessThanOrEqual(1);
    await feishuButton.click();
    // The success toast auto-dismisses after 5s. Assert it immediately after the click: on the
    // slower Linux CI runner the layout assertions below can take longer than that, so checking
    // it at the end of them races the toast's own timer (it passed locally, failed on CI).
    const toastRegion = page.getByRole('region', { name: 'Notifications' });
    await expect(page.locator('[data-slot="toast-title"]').first()).toBeVisible();
    const toastBox = await toastRegion.boundingBox();
    expect(toastBox!.y).toBeGreaterThanOrEqual(64);

    const feishuResult = page.getByTestId('feishu-verify-result');
    await expect(feishuResult).toContainText('连接成功');
    expect(await layout(feishuButton)).toEqual(beforeFeishuLayout);
    const feishuBox = await feishuResult.boundingBox();
    // Right-side button → its result is right-aligned under it, and icon/text are centered together.
    const feishuButtonRect = await feishuButton.boundingBox();
    expect(feishuBox!.y).toBeGreaterThanOrEqual(feishuButtonRect!.y + feishuButtonRect!.height - 0.5);
    expect(
      Math.abs(feishuBox!.x + feishuBox!.width - (feishuButtonRect!.x + feishuButtonRect!.width)),
    ).toBeLessThanOrEqual(4);
    expect(await feishuResult.evaluate((el) => getComputedStyle(el).textAlign)).toBe('right');
    const feishuResultIcon = await feishuResult.evaluate((el) => {
      const icon = el.querySelector('svg')?.getBoundingClientRect();
      const text = el.querySelector('span')?.getBoundingClientRect();
      return {
        flexDirection: getComputedStyle(el).flexDirection,
        iconCy: icon ? icon.y + icon.height / 2 : null,
        textCy: text ? text.y + text.height / 2 : null,
      };
    });
    // Right-side button → the result hangs from the right (icon on the right, text ends at button edge).
    expect(feishuResultIcon.flexDirection).toBe('row-reverse');
    expect(Math.abs(feishuResultIcon.iconCy! - feishuResultIcon.textCy!)).toBeLessThanOrEqual(1);

    const codeupButton = page.getByTestId('verify-codeup');
    const githubButton = page.getByTestId('verify-github');
    await codeupButton.scrollIntoViewIfNeeded();
    const beforeCodeup = await layout(codeupButton);
    const beforeGithub = await layout(githubButton);
    await codeupButton.click();
    await expect(page.getByTestId('codeup-verify-result')).toContainText('panda-claw-web');
    expect(await layout(codeupButton)).toEqual(beforeCodeup);
    expect(await layout(githubButton)).toEqual(beforeGithub);
    await githubButton.click();
    await expect(page.getByTestId('github-verify-result')).toContainText('liquid-verre-rs');
    expect(await layout(codeupButton)).toEqual(beforeCodeup);
    expect(await layout(githubButton)).toEqual(beforeGithub);

    // Error state uses the same fixed output block: removing the PAT makes the self-check fail.
    await page.getByTestId('clear-credential-codeupPat').click();
    await expect(page.getByTestId('settings-card-platform')).toContainText('未配置');
    const beforeCodeupError = await layout(codeupButton);
    await codeupButton.click();
    const codeupError = page.getByTestId('codeup-verify-result');
    await expect(codeupError).toContainText('尚未配置云效个人访问令牌');
    expect(await layout(codeupButton)).toEqual(beforeCodeupError);
    const codeupErrorBox = await codeupError.boundingBox();
    const codeupAfterErrorRect = await codeupButton.boundingBox();
    expect(codeupErrorBox!.y).toBeGreaterThanOrEqual(codeupAfterErrorRect!.y + codeupAfterErrorRect!.height - 0.5);

    const notifyButton = page.getByTestId('send-test-notify');
    await notifyButton.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const beforeNotify = await layout(notifyButton);
    const notifyIconAlign = await notifyButton.evaluate((el) => {
      const icon = el.querySelector('svg')?.getBoundingClientRect();
      const label = el.querySelector('.fbd-gbtn-label')?.getBoundingClientRect();
      return { iconCy: icon ? icon.y + icon.height / 2 : null, labelCy: label ? label.y + label.height / 2 : null };
    });
    expect(Math.abs(notifyIconAlign.iconCy! - notifyIconAlign.labelCy!)).toBeLessThanOrEqual(1);
    await notifyButton.click();
    await expect(page.getByTestId('notify-verify-result')).toContainText('已发送测试消息（消息卡片）');
    expect(await layout(notifyButton)).toEqual(beforeNotify);
    const notifyBox = await page.getByTestId('notify-verify-result').boundingBox();
    const notifyButtonRect = await notifyButton.boundingBox();
    expect(notifyBox!.y).toBeGreaterThanOrEqual(notifyButtonRect!.y + notifyButtonRect!.height - 0.5);
    expect(
      Math.abs(notifyBox!.x + notifyBox!.width - (notifyButtonRect!.x + notifyButtonRect!.width)),
    ).toBeLessThanOrEqual(4);
    const notifyResultIcon = await page.getByTestId('notify-verify-result').evaluate((el) => {
      const icon = el.querySelector('svg')?.getBoundingClientRect();
      const text = el.querySelector('span')?.getBoundingClientRect();
      return {
        flexDirection: getComputedStyle(el).flexDirection,
        iconCy: icon ? icon.y + icon.height / 2 : null,
        textCy: text ? text.y + text.height / 2 : null,
      };
    });
    expect(notifyResultIcon.flexDirection).toBe('row-reverse');
    expect(Math.abs(notifyResultIcon.iconCy! - notifyResultIcon.textCy!)).toBeLessThanOrEqual(1);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('text fields and the feedback textarea get a soft halo on focus, never a square outline', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.settings);
    const tokenInput = page.getByTestId('secret-input-feishuMcpToken');
    const hostShadow = async () =>
      await tokenInput.evaluate((el) => {
        const host = el.closest('[data-glass-host]');
        return host ? getComputedStyle(host).boxShadow : 'missing';
      });
    await tokenInput.hover();
    await page.waitForTimeout(250);
    expect(await hostShadow()).not.toBe('none');
    await tokenInput.focus();
    const inputStyles = await tokenInput.evaluate((el) => {
      const cs = getComputedStyle(el);
      const host = el.closest('[data-glass-host]');
      return {
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
        boxShadow: cs.boxShadow,
        hostClass: host?.className ?? '',
        hostBoxShadow: host ? getComputedStyle(host).boxShadow : null,
      };
    });
    expect(inputStyles.outlineStyle).toBe('none');
    expect(inputStyles.boxShadow).toBe('none');
    expect(inputStyles.hostClass).toContain('fbd-input');
    expect(inputStyles.hostBoxShadow).not.toBe('none');
    expect(inputStyles.hostBoxShadow).toContain('rgba(45, 92, 242');

    await page.goto('/#/projects/proj-panda/board?group=acceptance&bug=proj-panda:7897944646', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByTestId('bug-drawer')).toBeVisible();
    await page.getByTestId('accept-form').getByRole('radio', { name: '验收不通过' }).click();
    const textarea = page.getByTestId('accept-feedback');
    await textarea.focus();
    const textareaStyles = await textarea.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, boxShadow: cs.boxShadow };
    });
    const composerStyles = await page.getByTestId('accept-composer').evaluate((el) => {
      const cs = getComputedStyle(el);
      return { boxShadow: cs.boxShadow, borderColor: cs.borderTopColor };
    });
    expect(textareaStyles.outlineStyle).toBe('none');
    // The agent-style composer draws the soft halo on its rounded panel, not as a square
    // box-shadow around the bare textarea.
    expect(textareaStyles.boxShadow).toBe('none');
    expect(composerStyles.boxShadow).not.toBe('none');
    expect(composerStyles.boxShadow).toContain('rgba(45, 92, 242');
  });
});
