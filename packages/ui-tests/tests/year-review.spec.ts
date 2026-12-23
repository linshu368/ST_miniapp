import type { Page } from '@playwright/test';
import { expect, expectMobileLayout, previewApiUrl, test, type Preview } from './fixtures.js';

const stage = (page: Page) => page.getByTestId('year-review-stage');
const phase = (page: Page, name: string) =>
  expect(stage(page)).toHaveAttribute('data-phase', name, { timeout: 20_000 });
const next = (page: Page) => page.getByRole('button', { name: '继续', exact: true });
const closeButton = (page: Page) => page.getByRole('button', { name: '关闭', exact: true });
const entry = (page: Page) => page.getByRole('button', { name: '2026 年终回顾', exact: true });
const events = async (request: {
  get: (url: string) => Promise<{ json: () => Promise<unknown> }>;
}) => {
  const state = (await (await request.get(`${previewApiUrl}/__preview/state`)).json()) as {
    requests: { method: string; path: string }[];
  };
  return state.requests.filter((item) => item.path.startsWith('/api/year-review/event')).length;
};

/** 开放前先进来过一次，素材已经在本机：和真实用户的顺序一样 */
async function preload(page: Page, preview: Preview) {
  await preview.scenario('year-review-preload');
  await page.goto('/profile');
  await expect
    .poll(
      () =>
        page.evaluate(async () => (await (await caches.open('year-review-2026')).keys()).length),
      { timeout: 25_000 }
    )
    .toBeGreaterThanOrEqual(19);
}

async function coverReady(page: Page) {
  await expect(stage(page)).toHaveAttribute('data-ready', 'true', { timeout: 30_000 });
}

test('@year-review @layout 自动浮现一次，点到收尾，之后只在「我的」页重看', async ({
  page,
  preview,
  request,
}) => {
  test.setTimeout(120_000);
  await preload(page, preview);
  await preview.scenario('year-review');
  await page.goto('/characters');
  await coverReady(page);
  await expectMobileLayout(page);

  await next(page).click();
  const captions = [
    '第5851位',
    '约一部《百年孤独》',
    '今年遇见8位',
    '陪你走了126轮',
    '49件小事',
    '都在这里',
  ];
  for (const caption of captions) {
    await phase(page, 'hold');
    await expect(stage(page).locator('[data-state="in"]')).toHaveCount(1);
    await expect
      .poll(async () =>
        (await stage(page).locator('[data-state="in"]').textContent())?.replace(/\s/g, '')
      )
      .toContain(caption);
    const box = await stage(page).locator('[data-state="in"] h2').boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await next(page).click();
  }
  await phase(page, 'rest');
  await expect.poll(() => events(request)).toBe(3);
  await closeButton(page).click();
  await expect(stage(page)).toHaveCount(0);

  await page.goto('/characters');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await page.waitForTimeout(3_000);
  await expect(stage(page)).toHaveCount(0);

  await page.goto('/profile');
  await entry(page).click();
  await coverReady(page);
  await page.keyboard.press('Escape');
  await expect(stage(page)).toHaveCount(0);
});

test('@year-review 开放前只下载素材，不出现也没有入口', async ({ page, preview }) => {
  await preload(page, preview);
  await expect(stage(page)).toHaveCount(0);
  await expect(entry(page)).toHaveCount(0);
});

test('@year-review 用了一阵才下完，这次不打断，下次打开才出现', async ({ page, preview }) => {
  test.setTimeout(60_000);
  await preview.scenario('year-review');
  await page.goto('/characters');
  await expect
    .poll(
      () =>
        page.evaluate(async () => (await (await caches.open('year-review-2026')).keys()).length),
      { timeout: 30_000 }
    )
    .toBeGreaterThanOrEqual(19);
  await page.getByRole('link', { name: '我的', exact: true }).click();
  await expect(entry(page)).toBeVisible();
  await page.waitForTimeout(1_500);
  await expect(stage(page)).toHaveCount(0);
  await page.reload();
  await coverReady(page);
});

test('@year-review 聊天页一个字节都不下，回到主标签页才下', async ({ page, preview }) => {
  test.setTimeout(60_000);
  await preview.scenario('year-review-preload');
  let requests = 0;
  page.on('request', (request) => {
    if (request.url().includes('/assets/year-review/')) requests += 1;
  });
  await page.goto('/chats');
  await page.locator('a[href^="/chat/"]').first().click();
  await expect(page.getByRole('textbox', { name: '输入消息' })).toBeVisible();
  const before = requests;
  await page.waitForTimeout(9_000);
  expect(requests).toBe(before);
  await page.goBack();
  await expect.poll(() => requests, { timeout: 20_000 }).toBeGreaterThan(before);
});

test('@year-review 下载断了能点一下接着来', async ({ page, preview }) => {
  test.setTimeout(90_000);
  await preview.scenario('year-review');
  let broken = true;
  await page.route('**/assets/year-review/m5.webm', (route) =>
    broken ? route.abort() : route.fallback()
  );
  await page.clock.install();
  await page.goto('/profile');
  await entry(page).click();
  // 快进重试之间的等待；只触发到期的定时器，不逐帧重放画面
  await expect(async () => {
    await page.clock.fastForward(9_000);
    await expect(page.getByText('没加载完，点一下重试')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 40_000 });
  broken = false;
  await next(page).click();
  await expect(async () => {
    await page.clock.fastForward(2_000);
    await expect(stage(page)).toHaveAttribute('data-ready', 'true', { timeout: 500 });
  }).toPass({ timeout: 30_000 });
});
