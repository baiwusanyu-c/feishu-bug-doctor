import { expect, test } from '@playwright/test';
import { DEMO_ROUTES, gotoApp, waitForGlassReady } from './helpers';

test.describe('P1 · 项目列表', () => {
  test('renders the four seeded projects, summary line and Trellis health', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.projects);
    await expect(page.getByRole('heading', { name: 'Bug 医生', level: 1 })).toBeVisible();
    await expect(page.getByText('夜间自动诊治，早上逐条验收。')).toBeVisible();
    await expect(page.getByTestId('project-card-panda-claw-web')).toBeVisible();
    await expect(page.getByTestId('project-card-data-panel-front')).toBeVisible();
    await expect(page.getByTestId('project-card-liquid-verre-rs')).toBeVisible();
    await expect(page.getByTestId('project-card-web-monitor')).toBeVisible();
    await expect(page.getByTestId('home-metrics')).toContainText('4 个项目');
    await expect(page.getByText('今晚 2 个自动诊治')).toBeVisible();
    await expect(page.getByText('4 个待验收')).toBeVisible();
    await expect(page.getByTestId('project-card-panda-claw-web')).toContainText('Trellis 0.6.17');
    await expect(page.getByTestId('project-card-web-monitor')).toContainText('Trellis 未初始化');
    await expect(page.getByTestId('project-card-web-monitor')).toContainText('调度已停用');
  });

  test('the empty state explains how to associate the first project', async ({ page }) => {
    await page.goto('/?state=empty#/projects', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('bug-doctor-app')).toBeVisible();
    await expect(page.getByText('还没有关联项目')).toBeVisible();
    await expect(page.getByRole('button', { name: '关联第一个项目' })).toBeVisible();
  });

  test('a stale Feishu credential shows an actionable banner linking to settings', async ({ page }) => {
    await page.goto('/?state=invalid-token#/projects', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('bug-doctor-app')).toBeVisible();
    await expect(page.getByText('飞书项目凭证已失效')).toBeVisible();
    await page.getByRole('button', { name: /去设置重新验证/ }).click();
    await expect(page.getByRole('heading', { name: '设置', level: 1 })).toBeVisible();
  });

  test('associates a new project with the single 确定 action, then removes it via a confirm dialog', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.projects);
    await page.getByTestId('add-project').click();
    await expect(page.getByTestId('add-project-dialog')).toBeVisible();
    const input = page.getByTestId('add-project-path');
    await input.fill('D:\\chapanda-project\\new-project');
    await expect(page.getByTestId('add-project-dialog').getByRole('button', { name: '体检并预览' })).toHaveCount(0);
    await page.getByTestId('confirm-add-project').click();
    await expect(page.getByTestId('add-project-dialog')).not.toBeVisible();
    await expect(page.getByRole('heading', { name: '需求与调度', level: 1 })).toBeVisible();
    await expect(page.locator('.fbd-crumb-current')).toHaveText('new-project');
    await expect(page.getByText('添加第一个需求')).toBeVisible();

    await page.getByRole('button', { name: '移出项目' }).click();
    await expect(page.getByTestId('confirm-dialog')).toBeVisible();
    await expect(page.getByTestId('confirm-dialog')).toContainText('只会删除插件里对「new-project」的关联记录');
    await page.getByTestId('confirm-dialog-action').click();
    await expect(page.getByTestId('confirm-dialog')).not.toBeVisible();
    await expect(page.getByTestId('project-card-new-project')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Bug 医生', level: 1 })).toBeVisible();
  });

  test('add-project dialog: 取消 and 确定 have the same size, invalid paths stay inline, cancel leaves the list untouched', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.projects);
    await page.getByTestId('add-project').click();
    const dialog = page.getByTestId('add-project-dialog');
    const cancel = dialog.getByTestId('cancel-add-project');
    const confirm = dialog.getByTestId('confirm-add-project');
    await expect(confirm).toHaveText('确定');
    await expect(confirm).toBeDisabled();
    await page.mouse.move(2, 2);
    await page.waitForTimeout(350);
    const cancelBox = await cancel.boundingBox();
    const confirmBox = await confirm.boundingBox();
    expect(cancelBox).not.toBeNull();
    expect(confirmBox).not.toBeNull();
    expect(Math.round(cancelBox!.height)).toBe(Math.round(confirmBox!.height));
    // Both fill the footer's equal columns; subpixel layout rounds one by at most 1px.
    expect(Math.abs(cancelBox!.width - confirmBox!.width)).toBeLessThanOrEqual(1);

    const input = page.getByTestId('add-project-path');
    await input.fill('D:\\chapanda-project\\panda-claw-web');
    await confirm.click();
    await expect(dialog.getByRole('alert')).toContainText('已关联');
    await expect(dialog).toBeVisible();

    await input.fill('relative\\project');
    await confirm.click();
    await expect(dialog.getByRole('alert')).toContainText('绝对路径');
    await expect(dialog).toBeVisible();

    await cancel.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('[data-testid^="project-card-"]')).toHaveCount(4);
  });

  test('choose-project-folder fills the path returned by the system picker, then 确定 adds the project', async ({
    page,
  }) => {
    const picked = 'D:\\chapanda-project\\picked-project';
    await page.goto(`/?pick=${encodeURIComponent(picked)}#/projects`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('bug-doctor-app')).toBeVisible();
    await page.getByTestId('add-project').click();
    await page.getByTestId('choose-project-folder').click();
    await expect(page.getByTestId('add-project-path')).toHaveValue(picked);
    await page.getByTestId('confirm-add-project').click();
    await expect(page.getByTestId('add-project-dialog')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '需求与调度', level: 1 })).toBeVisible();
    await expect(page.locator('.fbd-crumb-current')).toHaveText('picked-project');
  });

  test('the add-project path input focuses with a soft halo instead of a square outline or cast shadow', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.projects);
    await page.getByTestId('add-project').click();
    const input = page.getByTestId('add-project-path');
    await input.focus();
    await expect
      .poll(
        async () =>
          await input.evaluate((el) => {
            const host = el.closest('[data-glass-host]');
            return host ? getComputedStyle(host).boxShadow : '';
          }),
      )
      .toContain('rgba(45, 92, 242');
    const styles = await input.evaluate((el) => {
      const cs = getComputedStyle(el);
      const host = el.closest('[data-glass-host]');
      return {
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
        boxShadow: cs.boxShadow,
        hostHasNoShadowClass: host?.classList.contains('fbd-input') ?? false,
        hostBoxShadow: host ? getComputedStyle(host).boxShadow : null,
      };
    });
    expect(styles.outlineStyle).toBe('none');
    expect(styles.boxShadow).toBe('none');
    expect(styles.hostHasNoShadowClass).toBe(true);
    expect(styles.hostBoxShadow).not.toBe('none');
    expect(styles.hostBoxShadow).toContain('rgba(45, 92, 242');
  });

  test('project-card text actions are blue; primary glass buttons hover by dimming only (no background repaint)', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.projects);
    const configure = page.getByRole('button', { name: /配置调度/ });
    expect(await configure.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(45, 92, 242)');
    await configure.hover();
    await expect
      .poll(async () => await configure.evaluate((el) => getComputedStyle(el).textDecorationLine))
      .toContain('underline');

    const add = page.getByTestId('add-project');
    await waitForGlassReady(add);
    const before = await add.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        opacity: Number(cs.opacity),
        bg: cs.backgroundColor,
        boxShadow: cs.boxShadow,
        filter: cs.filter,
        transform: cs.transform,
      };
    });
    await add.hover();
    await expect
      .poll(async () => await add.evaluate((el) => Number(getComputedStyle(el).opacity)))
      .toBeLessThan(before.opacity);
    const after = await add.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, boxShadow: cs.boxShadow, filter: cs.filter, transform: cs.transform };
    });
    expect(after.bg).toBe(before.bg);
    expect(after.boxShadow).toBe(before.boxShadow);
    expect(after.filter).toBe(before.filter);
    expect(after.transform).toBe(before.transform);
  });

  test('the Trellis warning offers a repair guide without blocking the project', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.projects);
    const card = page.getByTestId('project-card-web-monitor');
    await card.getByRole('button', { name: /查看修复指引/ }).click();
    await expect(page.getByTestId('info-dialog')).toBeVisible();
    await expect(page.getByTestId('info-dialog')).toContainText('修复 Trellis 集成');
    await page.getByRole('button', { name: '知道了' }).click();
    await expect(page.getByTestId('info-dialog')).toHaveCount(0);
  });

  test('clicking a project card with runs lands on the board; a project without runs lands on requirements', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.projects);
    await page.getByTestId('project-card-panda-claw-web').click();
    await expect(page.getByRole('heading', { name: '缺陷工作台', level: 1 })).toBeVisible();
    await expect(page.getByTestId('run-summary')).toBeVisible();

    await gotoApp(page, DEMO_ROUTES.projects);
    await page.getByTestId('project-card-data-panel-front').click();
    await expect(page.getByRole('heading', { name: '需求与调度', level: 1 })).toBeVisible();
    await expect(page.locator('.fbd-crumb-current')).toHaveText('data-panel-front');
    await expect(page.getByText('关联需求')).toBeVisible();
  });

  test('进入工作台 opens the latest historical run when every requirement is unlinked', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    for (const workItemId of ['712374811', '712374900']) {
      const card = page.getByTestId(`requirement-card-${workItemId}`);
      await card.getByRole('button', { name: '解绑' }).click();
      await page.getByTestId('confirm-dialog-action').click();
      await expect(page.getByTestId(`requirement-card-${workItemId}`)).toHaveCount(0);
    }

    // Stay in the same in-memory app: a page.goto reload would recreate the demo snapshot.
    await page.evaluate(() => {
      window.location.hash = '#/projects';
    });
    await expect(page.getByRole('heading', { name: 'Bug 医生', level: 1 })).toBeVisible();
    const projectCard = page.getByTestId('project-card-panda-claw-web');
    await projectCard.getByRole('button', { name: /进入工作台/ }).click();
    await expect(page.getByRole('heading', { name: '缺陷工作台', level: 1 })).toBeVisible();
    await expect(page.getByTestId('unbound-requirement-banner')).toBeVisible();
    await expect(page.getByTestId('time-picker')).toContainText('12-23 01时');
    await expect(page.getByTestId('bug-row-7897944646')).toBeVisible();
  });
});
