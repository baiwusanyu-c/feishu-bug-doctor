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

  test('every page header keeps GitHub and X after the language switch and before page actions', async ({ page }) => {
    const cases = [
      { route: DEMO_ROUTES.projects, actions: '.fbd-home-actions' },
      { route: DEMO_ROUTES.requirements, actions: '.fbd-page-head-actions', pageAction: 'remove-project-button' },
      { route: DEMO_ROUTES.board, actions: '.fbd-page-head-actions' },
      { route: DEMO_ROUTES.runs, actions: '.fbd-page-head-actions' },
      { route: DEMO_ROUTES.settings, actions: '.fbd-page-head-actions' },
    ];

    for (const item of cases) {
      await gotoApp(page, item.route);
      const actions = page.locator(item.actions);
      const github = actions.getByTestId('header-github-link');
      const x = actions.getByTestId('header-x-link');

      await expect(github).toBeVisible();
      await expect(x).toBeVisible();
      await expect(github).toHaveAttribute('href', 'https://github.com/baiwusanyu-c/feishu-bug-doctor');
      await expect(x).toHaveAttribute('href', 'https://x.com/baiwusanyu');
      await expect(actions.getByRole('link', { name: '打开 GitHub 仓库' })).toHaveAttribute('target', '_blank');
      await expect(actions.getByRole('link', { name: '打开 baiwusanyu 的 X 主页' })).toHaveAttribute(
        'target',
        '_blank',
      );
      for (const link of [github, x]) {
        await expect(link).toHaveAttribute('target', '_blank');
        expect(await link.getAttribute('rel')).toContain('noreferrer');
        const box = await link.boundingBox();
        expect(box?.width).toBe(40);
        expect(box?.height).toBe(40);
        await link.hover();
        // Icon-only external links keep the glass rim clean: no hover halo / outline.
        await expect
          .poll(() =>
            link.evaluate((el) => ({
              after: getComputedStyle(el, '::after').boxShadow,
              outline: getComputedStyle(el).outlineStyle,
              boxShadow: getComputedStyle(el).boxShadow,
            })),
          )
          .toEqual({ after: 'none', outline: 'none', boxShadow: expect.not.stringContaining('45, 92, 242') });
      }

      const order = await actions
        .locator(
          '[data-testid="theme-menu-trigger"], [data-testid="language-switch"], [data-testid="header-github-link"], [data-testid="header-x-link"]',
        )
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
      expect(order).toEqual(['theme-menu-trigger', 'language-switch', 'header-github-link', 'header-x-link']);
      if (item.pageAction) {
        const ids = await actions
          .locator('[data-testid]')
          .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')));
        expect(ids.indexOf('header-x-link')).toBeLessThan(ids.indexOf(item.pageAction));
      }
    }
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

  test('at 390px the home actions wrap in two rows and the page header keeps its 40px target', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoApp(page, DEMO_ROUTES.projects);
    await expect(page.locator('.fbd-home-hero')).toBeVisible();
    const homeMetrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth,
    }));
    expect(homeMetrics.scrollWidth).toBeLessThanOrEqual(homeMetrics.innerWidth);

    const buttons = await page.locator('.fbd-home-actions').evaluate((actions) =>
      [...actions.children].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          id: el.getAttribute('data-testid'),
          top: Math.round(r.top),
          height: Math.round(r.height),
        };
      }),
    );
    expect(buttons.map((button) => button.id)).toEqual([
      'theme-menu-trigger',
      'language-switch',
      'header-github-link',
      'header-x-link',
      'open-settings',
      'add-project',
    ]);
    expect(buttons.every((button) => Math.round(button.height) === 40)).toBe(true);
    expect(new Set(buttons.slice(0, 4).map((button) => button.top)).size).toBe(1);
    expect(new Set(buttons.slice(4).map((button) => button.top)).size).toBe(1);
    expect(buttons[4]!.top).toBeGreaterThan(buttons[0]!.top + buttons[0]!.height);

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

  test('the home masthead survives intermediate widths without squeezing the title or actions', async ({ page }) => {
    for (const width of [1024, 900, 800, 761]) {
      await page.setViewportSize({ width, height: 1000 });
      await gotoApp(page, DEMO_ROUTES.projects);
      const layout = await page.evaluate(() => ({
        titleHeight: document.querySelector('.fbd-home-title')!.getBoundingClientRect().height,
        brandWidth: document.querySelector('.fbd-home-brand')!.getBoundingClientRect().width,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth,
      }));
      expect(layout.titleHeight, `home title at ${width}px`).toBeLessThanOrEqual(50);
      expect(layout.brandWidth, `home brand at ${width}px`).toBeGreaterThan(280);
      expect(layout.scrollWidth, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(layout.innerWidth);
    }
  });
});
