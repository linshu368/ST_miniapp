import type { APIRequestContext, Page, Route } from '@playwright/test';
import { test, expect, expectMobileLayout, previewApiUrl } from './fixtures.js';

const cards = (page: Page) => page.locator('[data-lobby-character-id]');
const pending = (page: Page) => page.locator('[data-lobby-pending]');
const sortTab = (page: Page, name: string) =>
  page.getByRole('tablist', { name: '角色排序' }).getByRole('tab', { name });
const shownIds = (page: Page) =>
  cards(page).evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-lobby-character-id')!));
const toBottom = (page: Page) =>
  page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
const listOf = (url: string) =>
  /\/api\/(?:lobby-)?characters(\/directory|\/cards)?$/.exec(new URL(url).pathname);
const CARDS = /\/api\/(?:lobby-)?characters\/cards\?/;

const COUNT = 662;
async function open(page: Page, request: APIRequestContext) {
  await request.post(`${previewApiUrl}/__preview/reset`, {
    data: { scenario: 'lobby-rotation', lobby_card_count: COUNT },
  });
  const reads: { path: string; ids: number; bytes: number }[] = [];
  page.on('response', async (response) => {
    const list = listOf(response.url());
    if (!list) return;
    const read = {
      path: list[1] ?? '',
      ids: new URL(response.url()).searchParams.get('ids')?.split(',').length ?? 0,
      bytes: 0,
    };
    reads.push(read);
    read.bytes = (await response.body().catch(() => Buffer.alloc(0))).length;
  });
  await page.goto('/characters');
  await expect(cards(page).first()).toBeVisible();
  return reads;
}

test('@lobby-paging 打开一个榜只取首屏，另外两个榜提前备好，往下翻才一页页取', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const reads = await open(page, request);
  await sortTab(page, '日榜').click();
  await expect(cards(page).first()).toBeVisible();
  // 看着日榜时，周榜和月榜的首屏已经在手里
  await expect
    .poll(() => reads.filter((read) => read.path === '/directory').length)
    .toBeGreaterThanOrEqual(3);
  await page.waitForTimeout(500);
  // 没往下滑就只有首屏，不多下载；电脑一屏放得下整个首屏，要接一页才铺得满
  const pagesBeforeScroll = page.viewportSize()!.width >= 900 ? 1 : 0;
  expect(reads.filter((read) => read.path === '/cards')).toHaveLength(pagesBeforeScroll);
  const directories = reads.filter((read) => read.path === '/directory');
  expect(Math.max(...directories.map((read) => read.bytes))).toBeLessThan(80_000);

  // 断开目录请求也能马上切过去
  await page.route(/\/directory\?/, (route) => route.abort());
  const daily = (await shownIds(page))[0];
  await sortTab(page, '周榜').click();
  await expect.poll(async () => (await shownIds(page))[0], { timeout: 1000 }).not.toBe(daily);
  await page.unroute(/\/directory\?/);

  const seen = new Set<string>();
  await expect(async () => {
    await toBottom(page);
    const ids = await shownIds(page);
    ids.forEach((id) => seen.add(id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(90);
  }).toPass({ timeout: 30_000 });
  const pages = reads.filter((read) => read.path === '/cards');
  expect(Math.max(...pages.map((read) => read.ids))).toBeLessThanOrEqual(24);
  // 整份目录再也没被下过
  expect(reads.every((read) => read.bytes < 120_000)).toBe(true);
});

test('@lobby-paging @layout 下一批没到时原地占位，到了原地换成卡片；断网给重试，已有的卡都还在', async ({
  page,
  request,
  preview,
}) => {
  test.setTimeout(120_000);
  let mode: 'ok' | 'hold' | 'fail' = 'hold';
  const held: Route[] = [];
  await page.route(CARDS, async (route) => {
    if (mode === 'hold') held.push(route);
    else if (mode === 'fail') await route.abort();
    else await route.continue();
  });
  await open(page, request);
  await sortTab(page, '月榜').click();
  await expect(cards(page).first()).toBeVisible();
  await expect(async () => {
    await toBottom(page);
    await expect(pending(page).first()).toBeInViewport({ timeout: 300 });
  }).toPass();
  await expectMobileLayout(page);
  await preview.screenshot('翻页-占位', { fullPage: false });
  const before = await shownIds(page);
  const slot = (await pending(page).first().boundingBox())!;
  const y = await page.evaluate(() => window.scrollY);

  mode = 'ok';
  await Promise.all(held.splice(0).map((route) => route.continue().catch(() => {})));
  const next = cards(page).nth(before.length);
  await expect(next).toBeVisible();
  const arrived = (await next.boundingBox())!;
  const moved = (await page.evaluate(() => window.scrollY)) - y;
  // 占位格和卡片一样大、在同一个位置，页面不跳
  expect(Math.abs(arrived.height - slot.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(arrived.y + moved - slot.y)).toBeLessThanOrEqual(1);
  expect((await shownIds(page)).slice(0, before.length)).toEqual(before);

  mode = 'fail';
  const retry = page.getByRole('button', { name: '更多角色暂时没加载出来，点此重试' });
  await expect(async () => {
    await toBottom(page);
    await expect(retry).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 30_000 });
  const kept = await shownIds(page);
  expect(kept.length).toBeGreaterThan(before.length);
  await expect(pending(page)).toHaveCount(0);
  await preview.screenshot('翻页-重试', { fullPage: false });
  mode = 'ok';
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect.poll(async () => (await shownIds(page)).length).toBeGreaterThan(kept.length);
  expect((await shownIds(page)).slice(0, kept.length)).toEqual(kept);
});

test('@lobby-paging 在榜单深处聊完返回，还是那张卡、那个位置，翻过的卡不重新下载', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const reads = await open(page, request);
  await sortTab(page, '日榜').click();
  await expect(async () => {
    await toBottom(page);
    expect((await shownIds(page)).length).toBeGreaterThan(60);
  }).toPass({ timeout: 30_000 });
  const id = (await shownIds(page))[50]!;
  const target = page.locator(`[data-lobby-character-id="${id}"]`);
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const top = (await target.boundingBox())!.y;
  await target.getByRole('button', { name: /^查看/ }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^(开始|继续)对话$/ })
    .click();
  await expect(page).toHaveURL(/\/chat\//, { timeout: 60_000 });
  const before = reads.length;
  await page.goBack();
  await expect(sortTab(page, '日榜')).toHaveAttribute('aria-selected', 'true');
  await expect(target).toBeInViewport();
  await expect
    .poll(async () => Math.abs((await target.boundingBox())!.y - top))
    .toBeLessThanOrEqual(2);
  await page.waitForTimeout(800);
  expect(reads.slice(before).filter((read) => read.path === '/cards').length).toBeLessThanOrEqual(
    1
  );
  await expect(target).toBeInViewport();
});

test('@lobby-paging 每个标签各记自己翻到哪：看一眼别的榜再回来接着看，没翻过的从头看', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const reads = await open(page, request);
  const toTop = async () => {
    // 换标签前得先回到顶部，标签跟着列表滚走了
    await page.getByRole('button', { name: '回到顶部' }).click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  };
  const readTo = async (index: number) => {
    await expect(async () => {
      await toBottom(page);
      expect((await shownIds(page)).length).toBeGreaterThan(index);
    }).toPass({ timeout: 30_000 });
    return page.evaluate(() => window.scrollY);
  };
  const landsAt = async (name: string, furthest: number) => {
    const first = (await shownIds(page))[0];
    await sortTab(page, name).click();
    await expect(sortTab(page, name)).toHaveAttribute('aria-selected', 'true');
    await expect.poll(async () => (await shownIds(page))[0]).not.toBe(first);
    await expect
      .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - furthest))
      .toBeLessThanOrEqual(2);
  };

  const recommended = await readTo(30);
  await toTop();
  await landsAt('日榜', 0);
  const daily = await readTo(50);
  await toTop();
  await landsAt('周榜', 0);

  const before = reads.length;
  await landsAt('日榜', daily);
  await expect(page.locator('[data-lobby-pending]')).toHaveCount(0);
  await toTop();
  await landsAt('推荐', recommended);
  await page.waitForTimeout(500);
  // 翻过的卡都在手里，回来不重新下载，最多往后接一页
  expect(reads.slice(before).filter((read) => read.path === '/cards').length).toBeLessThanOrEqual(
    2
  );

  // 换了题材是另一份列表，从头看
  await toTop();
  await page.getByRole('group', { name: '角色分类' }).getByText('冒险').click();
  await sortTab(page, '日榜').click();
  await expect(cards(page).first()).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBeLessThan(200);
});

test('@lobby-paging 分类和搜索由服务端筛：结果从头排，改词时不闪空，清空后回到原来的位置', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await open(page, request);
  await sortTab(page, '最新').click();
  await expect(cards(page).first()).toBeVisible();
  await expect(async () => {
    await toBottom(page);
    expect((await shownIds(page)).length).toBeGreaterThan(30);
  }).toPass({ timeout: 30_000 });
  const deep = (await shownIds(page)).length;

  const search = page.getByRole('textbox', { name: '搜索角色', exact: true });
  await search.fill('故事旅人 12');
  await expect(cards(page).first()).toContainText('故事旅人 12');
  let blank = 0;
  await page.exposeFunction('__blank', () => blank++);
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (!document.querySelector('[data-lobby-character-id]'))
        (window as unknown as { __blank: () => void }).__blank();
    }).observe(document.body, { childList: true, subtree: true });
  });
  await search.fill('故事旅人 123');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toContainText('故事旅人 123');
  expect(blank).toBe(0);
  await search.fill('没有这样的角色');
  await expect(page.getByText(/没有这样的角色/)).toBeVisible();

  await search.fill('');
  await expect.poll(async () => (await shownIds(page)).length).toBeGreaterThanOrEqual(deep);
});
