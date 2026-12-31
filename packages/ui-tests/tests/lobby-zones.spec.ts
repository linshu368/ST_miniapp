import type { Page } from '@playwright/test';
import { test, expect, expectMobileLayout } from './fixtures.js';

const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
const zone = (page: Page, name: string) =>
  page.getByRole('tablist', { name: '大厅分区' }).getByRole('tab', { name, exact: true });
const cards = (page: Page) => page.locator('[data-lobby-character-id]');
const isWorld = (id: string) => id.startsWith('1a000000-');
const shownIds = (page: Page) =>
  cards(page).evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-lobby-character-id')!));
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

async function open(page: Page) {
  await page.goto('/characters');
  await expect(zone(page, '角色')).toHaveAttribute('aria-selected', 'true');
  await expect(cards(page).first()).toBeVisible();
}

test.use({ userAgent: ANDROID });
test.beforeEach(({ preview }) => preview.scenario('lobby-rotation-worlds'));

test('@lobby-zones @layout 两个分区各看各的卡，切换只标亮，切回来还在原处', async ({
  page,
  preview,
}) => {
  test.setTimeout(120_000);
  const reads: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/\/api\/(lobby-)?characters\/directory$/.test(url.pathname)) reads.push(url.search);
  });
  await open(page);
  expect((await shownIds(page)).some(isWorld)).toBe(false);
  await expect(page.getByText('NEW', { exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: '角色分类' }).getByText('冒险')).toBeAttached();
  // 安卓多一个下载按钮，标题位最挤
  await expect(page.getByLabel('下载秘境 APP').first()).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('分区-角色', { fullPage: false });

  const box = async (name: string) => {
    const { x, width } = (await zone(page, name).boundingBox())!;
    return [Math.round(x), Math.round(width)];
  };
  const before = [await box('角色'), await box('大世界')];
  // 宽屏一屏放得多，后面的卡出来之前页面不够长，滚到位为止
  await expect
    .poll(async () => {
      await page.evaluate(() => window.scrollTo(0, 500));
      return scrollY(page);
    })
    .toBeGreaterThan(400);
  const left = await scrollY(page);

  await zone(page, '大世界').click();
  await expect(zone(page, '大世界')).toHaveAttribute('aria-selected', 'true');
  await expect(cards(page).first()).toContainText('云海列岛');
  expect([await box('角色'), await box('大世界')]).toEqual(before);
  expect(await scrollY(page)).toBe(0);
  expect((await shownIds(page)).every(isWorld)).toBe(true);
  // 只取大世界这一区的
  expect(reads.length).toBeGreaterThan(0);
  expect(reads.every((search) => search.includes('zone=world'))).toBe(true);
  await expect(page.getByText('NEW', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('group', { name: '角色分类' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '换一批推荐角色' })).toHaveCount(0);
  await expectMobileLayout(page);
  await preview.screenshot('分区-大世界', { fullPage: false });

  await zone(page, '角色').click();
  await expect.poll(() => scrollY(page)).toBe(left);

  await zone(page, '大世界').click();
  await page.reload();
  await expect(zone(page, '大世界')).toHaveAttribute('aria-selected', 'true');
  await expect(cards(page).first()).toContainText('云海列岛');
});

test('@lobby-zones 名字长短不一时卡片也一样高，聊完返回还在原来的卡', async ({ page, preview }) => {
  test.setTimeout(120_000);
  await open(page);
  await zone(page, '大世界').click();
  await expect(cards(page).first()).toBeVisible();
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(cards(page)).toHaveCount(16, { timeout: 500 });
  }).toPass();
  const heights = await cards(page).evaluateAll((nodes) => [
    ...new Set(nodes.map((n) => Math.round(n.getBoundingClientRect().height))),
  ]);
  expect(heights).toHaveLength(1);

  const target = cards(page).nth(9);
  await target.scrollIntoViewIfNeeded();
  await target.getByRole('button', { name: /^查看/ }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^(开始|继续)对话$/ })
    .click();
  await expect(page).toHaveURL(/\/chat\//, { timeout: 60_000 });
  await page.goBack();
  await expect(zone(page, '大世界')).toHaveAttribute('aria-selected', 'true');
  await expect(target).toBeInViewport();
  await preview.screenshot('分区-返回大世界', { fullPage: false });
});

test('@lobby-zones @layout 顶栏放不下的长名字，在封面下面写出全名；放得下的不重复', async ({
  page,
  preview,
}) => {
  test.setTimeout(120_000);
  await open(page);
  await zone(page, '大世界').click();
  const sheet = page.getByRole('dialog');
  for (const [name, times] of [
    ['云海列岛', 2],
    ['雾港侦探社', 1],
  ] as const) {
    await cards(page)
      .filter({ hasText: name })
      .first()
      .getByRole('button', { name: /^查看/ })
      .click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText(name)).toHaveCount(times);
    if (times === 2) {
      const full = sheet.locator('p').filter({ hasText: name });
      expect(await full.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      await expect(full).toContainText('先去哪座岛由你决定');
      await sheet.evaluate(() => new Promise((done) => setTimeout(done, 500)));
    }
    await preview.screenshot(`详情-${times === 2 ? '长名字' : '短名字'}`, { fullPage: false });
    await sheet.getByRole('button', { name: '关闭角色详情' }).click();
    await expect(sheet).toHaveCount(0);
  }
});

test('@lobby-zones 搜索不分区，可以只看一种；在大世界点创作就建大世界卡', async ({
  page,
  preview,
}) => {
  test.setTimeout(120_000);
  await open(page);
  const search = page.getByRole('textbox', { name: '搜索角色', exact: true });
  await search.fill('冒险');
  await page.getByRole('radio', { name: '大世界', exact: true }).click();
  await expect
    .poll(async () => {
      const ids = await shownIds(page);
      return ids.length > 0 && ids.every(isWorld);
    })
    .toBe(true);
  await expect(cards(page).first().getByText('大世界', { exact: true })).toBeVisible();
  await page.getByRole('radio', { name: '角色', exact: true }).click();
  await expect.poll(async () => (await shownIds(page)).some(isWorld)).toBe(false);
  await page.getByRole('radio', { name: '全部', exact: true }).click();
  // 结果也是翻到哪取到哪，大世界卡排在后面
  await expect
    .poll(async () => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      return (await shownIds(page)).some(isWorld);
    })
    .toBe(true);
  expect((await shownIds(page)).every(isWorld)).toBe(false);
  await preview.screenshot('分区-搜索', { fullPage: false });

  await zone(page, '大世界').click();
  await expect(search).toHaveValue('');
  await expect(cards(page).first()).toContainText('云海列岛');
  await page.getByRole('button', { name: '创作大世界卡', exact: true }).click();
  await expect(page).toHaveURL(/\/creation\/advanced\/[0-9a-f-]{36}\?new=1/, { timeout: 60_000 });
});

test('@lobby-zones @layout 日榜、周榜、月榜只换排序：题材照样能筛，往下一直有卡，聊完返回还在原来的榜', async ({
  page,
  preview,
}) => {
  test.setTimeout(180_000);
  // 最挤的样子：「最新」亮着 NEW，右边还有「换一批」
  await page.route('**/api/characters/latest-badge', (route) =>
    route.fulfill({ json: { success: true, data: { has_new: true } } })
  );
  await open(page);
  const tabs = page.getByRole('tablist', { name: '角色排序' });
  const sortTab = (name: string) => tabs.getByRole('tab', { name });
  const categories = page.getByRole('group', { name: '角色分类' });
  const refresh = page.getByRole('button', { name: '换一批推荐角色' });
  const badge = page.getByRole('status', { name: '有新角色卡' });
  await expect(tabs.getByRole('tab')).toHaveText(['推荐', '日榜', '周榜', '月榜', /^最新/]);
  await expect(badge).toBeVisible();
  const width = page.viewportSize()!;
  for (const size of [width, { width: 360, height: 740 }]) {
    await page.setViewportSize(size);
    await expectMobileLayout(page);
    const [mark, button] = [(await badge.boundingBox())!, (await refresh.boundingBox())!];
    expect(mark.x + mark.width).toBeLessThanOrEqual(button.x);
    expect(button.x + button.width).toBeLessThanOrEqual(size.width);
    await preview.screenshot(`榜单-推荐-${size.width}`, { fullPage: false });
  }
  await page.setViewportSize(width);

  const firsts = [(await shownIds(page))[0]!];
  for (const name of ['日榜', '周榜', '月榜']) {
    await sortTab(name).click();
    await expect(sortTab(name)).toHaveAttribute('aria-selected', 'true');
    // 每个榜的第一张都不一样；还没加载出来时是空的，不算
    await expect
      .poll(async () => [undefined, ...firsts].includes((await shownIds(page))[0]))
      .toBe(false);
    firsts.push((await shownIds(page))[0]!);
    await expect(refresh).toHaveCount(0);
    await expect(categories.getByText('冒险')).toBeAttached();
    await preview.screenshot(`榜单-${name}`, { fullPage: false });
  }
  expect((await shownIds(page)).some(isWorld)).toBe(false);
  // 上榜的只有几张，后面照样接着整份目录
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect((await shownIds(page)).length).toBeGreaterThan(30);
  }).toPass();
  expect(new Set(await shownIds(page)).size).toBe((await shownIds(page)).length);

  await page.evaluate(() => window.scrollTo(0, 0));
  await categories.getByText('冒险').click();
  await expect.poll(async () => (await shownIds(page)).length).toBeGreaterThan(0);
  await expect(sortTab('月榜')).toHaveAttribute('aria-selected', 'true');
  await categories.getByText('全部').click();

  await sortTab('日榜').click();
  await cards(page).first().getByRole('button', { name: /^查看/ }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^(开始|继续)对话$/ })
    .click();
  await expect(page).toHaveURL(/\/chat\//, { timeout: 60_000 });
  await page.goBack();
  await expect(sortTab('日榜')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => (await shownIds(page))[0]).toBe(firsts[1]);

  await zone(page, '大世界').click();
  await expect(cards(page).first()).toContainText('云海列岛');
  await sortTab('周榜').click();
  await expect(cards(page).first()).not.toContainText('云海列岛');
  expect((await shownIds(page)).every(isWorld)).toBe(true);
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(cards(page)).toHaveCount(16, { timeout: 500 });
  }).toPass();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectMobileLayout(page);
  await preview.screenshot('榜单-大世界周榜', { fullPage: false });
});
