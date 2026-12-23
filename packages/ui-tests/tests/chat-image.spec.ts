import type { Page } from '@playwright/test';
import { chatPath, expect, expectMobileLayout, sendChat, test } from './fixtures.js';

const replyAt = (page: Page, turn: number) =>
  page.locator(`[id="chat-message-52000000-0000-4000-8000-${String(turn).padStart(12, '0')}"]`);
const drawButton = (page: Page, turn: number) =>
  replyAt(page, turn).getByRole('button', { name: '画这一幕', exact: true });
const picture = (page: Page, turn: number) =>
  replyAt(page, turn).getByRole('button', { name: '看大图', exact: true });

/** 把某一轮回复的正文放到消息区顶边下方 offset 处（负数 = 已经滚过去）。 */
async function placeReply(page: Page, turn: number, offset: number) {
  const target = replyAt(page, turn).getByText(`「这是第 ${turn} 轮的故事。」`);
  // 长列表只挂载视口附近的行，没滚到之前先一步步往上翻
  for (let step = 0; step < 40; step += 1) {
    const box = (await target.count()) ? await target.boundingBox() : null;
    if (!box) {
      await page.locator('div.chat-scroll-area').evaluate((node) => (node.scrollTop -= 400));
    } else {
      const moved = await page.locator('div.chat-scroll-area').evaluate(
        (node, input) => {
          const delta = input.top - node.getBoundingClientRect().top - input.offset;
          node.scrollTop += delta;
          return Math.abs(delta);
        },
        { top: box.y, offset }
      );
      if (moved < 1) return;
    }
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    );
  }
  throw new Error(`第 ${turn} 轮没有停在指定位置`);
}

const textTop = async (page: Page, turn: number) =>
  (await replyAt(page, turn).getByText(`「这是第 ${turn} 轮的故事。」`).boundingBox())!.y;

/** 等到服务端说都画完了，并让页面把结果画上去。 */
async function waitDrawn(page: Page) {
  await page.waitForResponse(async (response) => {
    if (!/\/conversations\/[^/]+\/reply-images$/.test(response.url())) return false;
    const body = (await response.json()) as { data: { images: { pending: boolean }[] } };
    return body.data.images.length > 0 && body.data.images.every((item) => !item.pending);
  });
  await page.waitForTimeout(400);
}

test('@chat @chat-image @layout 边画边聊，图加在那条回复下面，看大图可一句话重画', async ({
  page,
  preview,
}) => {
  await preview.scenario('chat-image');
  await page.goto(chatPath);
  await drawButton(page, 20).click();
  await expect(replyAt(page, 20).getByTitle('正在画')).toBeVisible();
  await expect(page.getByRole('textbox', { name: '输入消息' })).toBeEnabled();
  await sendChat(page);
  await expect(page.getByText('「那就出发吧。」旅人轻轻合上地图', { exact: false })).toBeVisible();

  await expect(picture(page, 20)).toBeAttached({ timeout: 10_000 });
  await picture(page, 20).scrollIntoViewIfNeeded();
  const text = (await replyAt(page, 20).getByText('「这是第 20 轮的故事。」').boundingBox())!;
  const image = (await picture(page, 20).boundingBox())!;
  expect(image.y).toBeGreaterThan(text.y + text.height);
  expect(image.height / image.width).toBeCloseTo(4 / 3, 1);
  await expect(
    replyAt(page, 20).getByText('这张免费，之后每张 40 星尘', { exact: true })
  ).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('chat-image-reply', { fullPage: false });

  await picture(page, 20).click();
  const viewer = page.getByRole('dialog', { name: '看大图' });
  await expect(viewer.getByText('40 星尘一张', { exact: true })).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('chat-image-viewer', { fullPage: false });
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);

  await picture(page, 20).click();
  await viewer.getByRole('button', { name: '换正面特写', exact: true }).click();
  await expect(viewer.getByRole('textbox', { name: '改画面' })).toHaveValue('换正面特写');
  const request = page.waitForRequest(
    (item) => item.method() === 'POST' && item.url().endsWith('/reply-images')
  );
  await viewer.getByRole('button', { name: '重画', exact: true }).click();
  expect((await request).postDataJSON()).toEqual({ custom_text: '换正面特写' });
  await expect(viewer).toHaveCount(0);
  await expect(replyAt(page, 20).getByTitle('正在画')).toBeAttached();
  await expect(picture(page, 20).locator('img')).toHaveAttribute('src', /drawn=1$/);
  await expect(picture(page, 20).locator('img')).toHaveAttribute('src', /drawn=2$/, {
    timeout: 10_000,
  });
  // 第二张是付费的：画完不提扣了多少
  await expect(replyAt(page, 20).getByText(/星尘|免费/)).toHaveCount(0);
});

test('@chat @chat-image 翻看历史时画好了，正在读的字不动', async ({ page, preview }) => {
  await preview.scenario('chat-image');
  await page.goto(chatPath);
  await expect(drawButton(page, 20)).toBeVisible();

  // 正在读的就是这一条：头像已滚过顶边，正文还在看
  await placeReply(page, 12, 20);
  await drawButton(page, 12).click();
  await placeReply(page, 12, 20);
  const reading = await textTop(page, 12);
  await waitDrawn(page);
  await expect(picture(page, 12)).toBeVisible();
  expect(Math.abs((await textTop(page, 12)) - reading)).toBeLessThanOrEqual(2);

  // 画的那条已经整条滚过去，正在读它后面的一条
  await placeReply(page, 10, 20);
  await drawButton(page, 10).click();
  await placeReply(page, 11, 20);
  const later = await textTop(page, 11);
  await waitDrawn(page);
  expect(Math.abs((await textTop(page, 11)) - later)).toBeLessThanOrEqual(2);
  await placeReply(page, 10, 20);
  await expect(picture(page, 10)).toBeAttached();
});

test('@chat @chat-image 没画出来可再点，不能画就收起按钮，星尘不够去充值', async ({
  page,
  preview,
}) => {
  await preview.scenario('chat-image-retry');
  await page.goto(chatPath);
  await drawButton(page, 20).click();
  const note = replyAt(page, 20).getByText('没画出来，没有扣星尘，可以再点一次', { exact: true });
  await expect(note).toBeVisible({ timeout: 10_000 });
  await drawButton(page, 20).click();
  await expect(note).toHaveCount(0);
  await expect(picture(page, 20)).toBeVisible({ timeout: 10_000 });

  await preview.scenario('chat-image-refused');
  await page.goto(chatPath);
  await drawButton(page, 20).click();
  await expect(replyAt(page, 20).getByText('这条回复画不了', { exact: true })).toBeVisible({
    timeout: 10_000,
  });
  await expect(drawButton(page, 20)).toHaveCount(0);
  await expect(drawButton(page, 19)).toHaveCount(1);

  await preview.scenario('chat-image-low');
  await page.goto(chatPath);
  await drawButton(page, 20).click();
  await expect(page).toHaveURL(/\/profile\/recharge\?reason=insufficient_credits&returnTo=/);
});
