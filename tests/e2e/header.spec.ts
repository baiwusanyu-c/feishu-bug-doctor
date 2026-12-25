import { expect, test } from '@playwright/test';
import { DEMO_ROUTES, gotoApp } from './helpers';

test.describe('P1/P2/P3/P5/P6 · 首页品牌区与统一页头', () => {
  test('homepage keeps the project cards and uses a branded masthead with grouped actions and a compact brief', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.projects);

    const hero = page.locator('.fbd-home-hero');
    await expect(hero).toBeVisible();
    const mark = hero.locator('img.fbd-home-icon');
    await expect(mark).toBeVisible();
    expect(await mark.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);

    const title = hero.getByRole('heading', { name: 'Bug 医生', level: 1 });
    await expect(title).toBeVisible();
    expect(
      await title.evaluate((el) => ({
        size: getComputedStyle(el).fontSize,
        weight: getComputedStyle(el).fontWeight,
        spacing: getComputedStyle(el).letterSpacing,
      })),
    ).toEqual({ size: '36px', weight: '700', spacing: '-1.08px' });
    const tagline = hero.getByText('夜间自动诊治，早上逐条验收。');
    await expect(tagline).toBeVisible();
    expect(await tagline.evaluate((el) => getComputedStyle(el).marginTop)).toBe('5px');

    const actions = hero.locator('.fbd-home-actions');
    await expect(actions.getByTestId('open-settings')).toBeVisible();
    await expect(actions.getByTestId('add-project')).toBeVisible();

    const metrics = hero.getByTestId('home-metrics');
    await expect(metrics).toContainText('4 个项目');
    await expect(metrics).toContainText('今晚 2 个自动诊治');
    await expect(hero.getByTestId('home-awaiting-metric')).toContainText('4 个待验收');
    await expect(page.locator('.fbd-home-list-head')).toContainText('项目');
    await expect(page.locator('.project-grid .project-card')).toHaveCount(4);
  });

  test('every page uses the unified 32px header and a 40px whole-pill home link', async ({ page }) => {
    const cases = [
      { route: DEMO_ROUTES.requirements, title: '需求与调度', context: 'panda-claw-web' },
      { route: DEMO_ROUTES.board, title: '缺陷工作台', context: 'panda-claw-web' },
      { route: DEMO_ROUTES.runs, title: '运行历史', context: 'panda-claw-web' },
      { route: DEMO_ROUTES.settings, title: '设置', context: '设置' },
    ];

    for (const item of cases) {
      await gotoApp(page, item.route);
      const header = page.getByTestId('page-header');
      await expect(header).toBeVisible();
      const heading = header.getByRole('heading', { level: 1 });
      await expect(heading).toHaveText(item.title);
      expect(
        await heading.evaluate((el) => ({
          size: getComputedStyle(el).fontSize,
          weight: getComputedStyle(el).fontWeight,
          spacing: getComputedStyle(el).letterSpacing,
        })),
      ).toEqual({ size: '32px', weight: '700', spacing: '-0.8px' });
      if (item.route === DEMO_ROUTES.settings) {
        await expect(header.locator('.fbd-page-sub')).toBeVisible();
        expect(await header.locator('.fbd-page-sub').evaluate((el) => getComputedStyle(el).marginTop)).toBe('6px');
      }
      await expect(header.locator('.fbd-crumb-current')).toHaveText(item.context);

      const crumb = header.getByRole('link', { name: '返回 Bug 医生首页' });
      await expect(crumb).toBeVisible();
      const box = await crumb.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(40);
      expect(box?.width).toBeGreaterThanOrEqual(40);
    }
  });

  test('clicking the empty padding at the far edge of the breadcrumb pill still returns home', async ({ page }) => {
    await gotoApp(page, DEMO_ROUTES.runs);
    const crumb = page.getByRole('link', { name: '返回 Bug 医生首页' });
    const box = await crumb.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box!.x + box!.width - 6, box!.y + box!.height / 2);
    await expect(page).toHaveURL(/#\/projects$/);
    await expect(page.getByRole('heading', { name: 'Bug 医生', level: 1 })).toBeVisible();
  });

  test('the breadcrumb home link has visible hover and keyboard-focus states while keeping its 40px target', async ({
    page,
  }) => {
    await gotoApp(page, DEMO_ROUTES.requirements);
    const crumb = page.getByRole('link', { name: '返回 Bug 医生首页' });
    const before = await crumb.boundingBox();
    await crumb.hover();
    await expect
      .poll(() => crumb.evaluate((el) => getComputedStyle(el).backgroundColor))
      .toBe('rgba(255, 255, 255, 0.97)');
    const afterHover = await crumb.boundingBox();
    expect(afterHover?.width).toBe(before?.width);
    expect(afterHover?.height).toBe(before?.height);

    await page.mouse.move(2, 2);
    await crumb.focus();
    await expect
      .poll(() => crumb.evaluate((el) => getComputedStyle(el).boxShadow))
      .toContain('rgba(45, 92, 242, 0.24) 0px 0px 0px 3px');
  });

  test('at 390px the home actions wrap equally and the page header keeps its 40px target', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoApp(page, DEMO_ROUTES.projects);
    await expect(page.locator('.fbd-home-hero')).toBeVisible();
    const homeMetrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth,
    }));
    expect(homeMetrics.scrollWidth).toBeLessThanOrEqual(homeMetrics.innerWidth);

    const buttons = await page.locator('.fbd-home-actions .fbd-gbtn').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { width: r.width, height: r.height };
      }),
    );
    expect(buttons).toHaveLength(3);
    expect(buttons.every((button) => Math.round(button.height) === 40)).toBe(true);
    expect(
      Math.max(...buttons.map((button) => button.width)) - Math.min(...buttons.map((button) => button.width)),
    ).toBeLessThanOrEqual(2);

    await gotoApp(page, DEMO_ROUTES.board);
    const header = page.getByTestId('page-header');
    await expect(header.getByRole('heading', { name: '缺陷工作台', level: 1 })).toBeVisible();
    expect(await header.getByRole('heading', { level: 1 }).evaluate((el) => getComputedStyle(el).fontSize)).toBe(
      '28px',
    );
    const crumb = header.getByRole('link', { name: '返回 Bug 医生首页' });
    const box = await crumb.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(40);
    expect(
      await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth,
      })),
    ).toEqual({ scrollWidth: 390, innerWidth: 390 });
  });
});
