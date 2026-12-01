import type { Page } from '@playwright/test';

import { chatPath, expect, previewApiUrl, sendChat, test } from './fixtures.js';

const ANSWER = '「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。';

function pill(page: Page) {
  return page.locator('[data-reply-pill]');
}

function tourEvents(page: Page): string[] {
  const events: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/growth/reply-tour/events')) {
      const body = request.postDataJSON() as { event: string; step?: string };
      events.push(body.step ? `${body.event}:${body.step}` : body.event);
    }
  });
  return events;
}

/** 让模拟后端的回复停住 / 放行；不依赖开发模式编译页面的快慢 */
async function holdReply(page: Page, hold: boolean) {
  const res = await page.request.post(`${previewApiUrl}/__preview/reply`, { data: { hold } });
  expect(res.ok()).toBeTruthy();
}

async function releaseReply(page: Page) {
  await holdReply(page, false);
}

test('@chat 回复没写完就离开：大厅底部胶囊在跳，出结果变绿点，点它回到原会话', async ({
  page,
  preview,
}) => {
  await preview.scenario('chat-slow');
  await holdReply(page, true);
  await page.goto(chatPath);
  await sendChat(page, '我先去别处看看');
  // 回复已经开始写（出现取消按钮）再离开；按下发送的同一毫秒离开不是真实操作
  await expect(page.getByRole('button', { name: '取消本次回复', exact: true })).toBeVisible();
  await page.locator('[data-reply-tour="back"]').click();
  await expect(page).toHaveURL(/\/characters/);

  await expect(pill(page)).toBeVisible();
  await expect(pill(page)).toHaveAttribute('data-ready', 'false');
  await preview.screenshot('后台回复-生成中胶囊', { fullPage: false });
  await releaseReply(page);
  await expect(pill(page)).toHaveAttribute('data-ready', 'true', { timeout: 15_000 });
  await preview.screenshot('后台回复-出结果绿点', { fullPage: false });

  await pill(page).click();
  await expect(page).toHaveURL(/\/chat\/.+session=/);
  await expect(page.getByText(ANSWER, { exact: true })).toBeVisible();
  await expect(pill(page)).toHaveCount(0);
});

test('@chat 满 10 轮后第一次等回复：手把手走一遍离开对话 → 小说 → 开始阅读，变绿教点回来，只教一次', async ({
  page,
  preview,
}) => {
  test.setTimeout(120_000);
  await preview.scenario('reply-tour');
  await holdReply(page, true);
  const events = tourEvents(page);
  await page.goto(chatPath);
  await sendChat(page, '这次回复会慢一点');

  const propose = page.getByRole('dialog', { name: '回复要等一会儿，可以先出去逛逛' });
  await expect(propose).toBeVisible({ timeout: 15_000 });
  await expect(propose.getByText('回复在后台接着写，出去不会断')).toBeVisible();
  await preview.screenshot('后台回复-引导停在返回键', { fullPage: false });
  await propose.getByRole('button', { name: '出去逛逛' }).click();

  await expect(page).toHaveURL(/\/characters/);
  await expect(page.getByRole('dialog', { name: '下面这个在跳的，就是你的回复' })).toBeVisible();
  await expect(pill(page)).toHaveAttribute('data-tour', 'true');
  await expect(page).toHaveURL(/\/novels$/, { timeout: 15_000 });
  await expect(page).toHaveURL(/\/novels\/[^/]+\/read/, { timeout: 30_000 });

  const handoff = page.getByRole('dialog', { name: '先看着' });
  await expect(handoff).toBeVisible();
  await handoff.getByRole('button', { name: '好的' }).click();
  await expect(handoff).toHaveCount(0);
  await expect(pill(page)).toHaveAttribute('data-ready', 'false');

  await releaseReply(page);
  const green = page.getByRole('dialog', { name: '写好了，点下面的绿点回到对话' });
  await expect(green).toBeVisible({ timeout: 15_000 });
  await expect(pill(page)).toHaveAttribute('data-ready', 'true');
  await preview.screenshot('后台回复-引导教点绿点', { fullPage: false });
  await pill(page).click();

  await expect(page).toHaveURL(/\/chat\/.+session=/);
  await expect(page.getByText(ANSWER, { exact: true })).toBeVisible();
  expect(events).toEqual(['shown', 'accepted:propose', 'completed:green']);

  // 只教一次：再等一轮不再出现
  await sendChat(page, '再来一句');
  await page.waitForTimeout(2_500);
  await expect(propose).toHaveCount(0);
});

test('@chat 引导选「继续等」：留在对话里等，回复照常出来，以后不再问', async ({
  page,
  preview,
}) => {
  await preview.scenario('reply-tour');
  await holdReply(page, true);
  const events = tourEvents(page);
  await page.goto(chatPath);
  await sendChat(page, '我就在这等');

  const propose = page.getByRole('dialog', { name: '回复要等一会儿，可以先出去逛逛' });
  await expect(propose).toBeVisible({ timeout: 15_000 });
  await propose.getByRole('button', { name: '继续等' }).click();
  await expect(propose).toHaveCount(0);
  await expect(page).toHaveURL(/\/chat\//);

  await releaseReply(page);
  await expect(page.getByText(ANSWER, { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(events).toEqual(['shown', 'declined:propose']);
});
