import type { Locator, Page } from '@playwright/test';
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

const imageId = (n: number) => `53000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const bigPicture = (viewer: Locator) => viewer.getByRole('img', { name: '这一幕的画面' });

/** 手指在大图中间拖一段距离。 */
async function drag(page: Page, viewer: Locator, dx: number, dy: number) {
  const box = (await bigPicture(viewer).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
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
  expect((await request).postDataJSON()).toEqual({
    custom_text: '换正面特写',
    base_image_id: imageId(1),
  });
  // 留在大图页等：旧图还在，小图最后一格转圈，画好自动切过去
  await expect(bigPicture(viewer)).toHaveAttribute('src', /drawn=1$/);
  await expect(viewer.getByRole('group', { name: '画过的图' }).getByRole('status')).toBeVisible();
  await expect(bigPicture(viewer)).toHaveAttribute('src', /drawn=2$/, { timeout: 10_000 });
  await expect(viewer.getByRole('textbox', { name: '改画面' })).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(picture(page, 20).locator('img')).toHaveAttribute('src', /drawn=2$/);
  // 第二张是付费的：画完不提扣了多少
  await expect(replyAt(page, 20).getByText(/星尘|免费/)).toHaveCount(0);
});

test('@chat @chat-image @layout 翻回任意一张接着改，关掉时停在哪张就显示哪张', async ({
  page,
  preview,
}) => {
  test.setTimeout(90_000);
  await preview.scenario('chat-image');
  await page.goto(chatPath);
  await drawButton(page, 20).click();
  await expect(picture(page, 20)).toBeAttached({ timeout: 10_000 });
  await picture(page, 20).click();
  const viewer = page.getByRole('dialog', { name: '看大图' });
  const thumb = (n: number) => viewer.getByRole('button', { name: `第 ${n} 张`, exact: true });
  const redraw = viewer.getByRole('button', { name: '重画', exact: true });
  // 记下大图换过哪些、价格那行写过什么：画好后只切一次，价格也不能闪
  const seen = await viewer.evaluateHandle((node) => {
    const list: string[] = [];
    const notes: string[] = [];
    const record = () => {
      const note = node.querySelector('form p')?.textContent ?? '';
      if (note !== notes.at(-1)) notes.push(note);
      const src = node.querySelector('img[alt="这一幕的画面"]')?.getAttribute('src') ?? '';
      if (src !== list.at(-1)) list.push(src);
    };
    record();
    new MutationObserver(record).observe(node, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['src', 'alt'],
    });
    return { list, notes };
  });
  await redraw.click();
  await expect(bigPicture(viewer)).toHaveAttribute('src', /drawn=2$/, { timeout: 10_000 });
  await expect(thumb(2)).toBeVisible();
  const { list, notes } = await seen.jsonValue();
  expect(list.map((src) => src.slice(-1))).toEqual(['1', '2']);
  expect(notes.filter(Boolean)).toEqual(['40 星尘一张']);

  // 左右滑翻图，滑到头弹回来、不关
  await drag(page, viewer, 150, 0);
  await expect(bigPicture(viewer)).toHaveAttribute('src', /drawn=1$/);
  await expect(thumb(1)).toHaveAttribute('aria-current', 'true');
  await drag(page, viewer, 150, 0);
  await expect(bigPicture(viewer)).toHaveAttribute('src', /drawn=1$/);

  // 从第 1 张接着改；画的时候翻走，画好只点红点、不抢画面
  await viewer.getByRole('textbox', { name: '改画面' }).fill('在窗边');
  const request = page.waitForRequest(
    (item) => item.method() === 'POST' && item.url().endsWith('/reply-images')
  );
  await redraw.click();
  expect((await request).postDataJSON()).toEqual({
    custom_text: '在窗边',
    base_image_id: imageId(1),
  });
  await thumb(2).click();
  await expect(viewer.getByTitle('刚画好')).toBeVisible({ timeout: 10_000 });
  await expect(bigPicture(viewer)).toHaveAttribute('src', /drawn=2$/);
  await expectMobileLayout(page);
  await preview.screenshot('chat-image-versions', { fullPage: false });
  await thumb(3).click();
  await expect(viewer.getByTitle('刚画好')).toHaveCount(0);

  // 停在第 1 张，下滑关掉：回复下面换成第 1 张，刷新后还是它
  await thumb(1).click();
  await drag(page, viewer, 0, 180);
  await expect(viewer).toHaveCount(0);
  await expect(picture(page, 20).locator('img')).toHaveAttribute('src', /drawn=1$/);
  await expect(replyAt(page, 20).getByText(/星尘|免费/)).toHaveCount(0);
  await page.reload();
  await expect(picture(page, 20).locator('img')).toHaveAttribute('src', /drawn=1$/, {
    timeout: 10_000,
  });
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
  const note = replyAt(page, 20).getByText('没画出来，这张不算，再点一次', { exact: true });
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

const labelled = (page: Page) => page.getByRole('button', { name: '画这一幕 免费' });
const invite = (page: Page) => page.getByRole('button', { name: '免费画一张', exact: true });
const icon = (page: Page) => page.getByRole('button', { name: '画这一幕', exact: true });

/** 发一句并等这条回复写完（footer 出来）。 */
async function nextReply(page: Page) {
  const done = page.getByRole('button', { name: '换一个回复', exact: true });
  await sendChat(page);
  await expect(page.getByRole('button', { name: '取消本次回复' })).toHaveCount(0);
  await expect(done).toBeVisible({ timeout: 20_000 });
}

test('@chat @chat-image @layout 引导：新回复下递一张卡，画完按钮变回小图标', async ({
  page,
  preview,
}) => {
  await preview.scenario('chat-image-intro');
  await page.goto(chatPath);
  // 进来看旧对话只有按钮带字，不弹卡
  await expect(labelled(page)).toHaveCount(1);
  await expect(invite(page)).toHaveCount(0);

  const seen = page.waitForRequest((item) => item.url().endsWith('/chat-image/intro-events'));
  await nextReply(page);
  expect((await seen).postDataJSON()).toEqual({ event: 'seen' });
  await expect(invite(page)).toBeInViewport({ ratio: 1 });
  await expect(labelled(page)).toHaveCount(1);
  await expectMobileLayout(page);
  await preview.screenshot('chat-image-intro-card', { fullPage: false });

  await invite(page).click();
  await expect(invite(page)).toHaveCount(0);
  await expect(page.getByTitle('正在画')).toBeVisible();
  await expect(page.getByRole('button', { name: '看大图', exact: true })).toBeAttached({
    timeout: 10_000,
  });
  await expect(labelled(page)).toHaveCount(0);
  await nextReply(page);
  await expect(labelled(page)).toHaveCount(0);
  await expect(invite(page)).toHaveCount(0);
  await expect(icon(page).last()).toBeVisible();
});

test('@chat @chat-image 引导：卡片只递一次，关掉就退场，重进也不再出现', async ({
  page,
  preview,
}) => {
  await preview.scenario('chat-image-intro');
  await page.goto(chatPath);
  await expect(labelled(page)).toHaveCount(1);
  await nextReply(page);
  await expect(invite(page)).toBeVisible();
  // 没理它接着聊：卡片不跟过来，按钮还带字
  await nextReply(page);
  await expect(invite(page)).toHaveCount(0);
  await expect(labelled(page)).toHaveCount(1);
  await preview.screenshot('chat-image-intro-label', { fullPage: false });

  await preview.scenario('chat-image-intro');
  await page.goto(chatPath);
  await expect(labelled(page)).toHaveCount(1);
  await nextReply(page);
  const dismissed = page.waitForResponse((item) => item.url().endsWith('/chat-image/intro-events'));
  await page.getByRole('button', { name: '关掉', exact: true }).click();
  await dismissed;
  await expect(invite(page)).toHaveCount(0);
  await expect(labelled(page)).toHaveCount(0);
  await expect(icon(page).last()).toBeVisible();
  await page.reload();
  await expect(icon(page).last()).toBeVisible();
  await expect(labelled(page)).toHaveCount(0);
});

test('@chat @chat-image 引导：第 30 条还带字，下一条变回小图标', async ({ page, preview }) => {
  await preview.scenario('chat-image-intro-last');
  await page.goto(chatPath);
  await expect(labelled(page)).toHaveCount(1);
  await nextReply(page);
  await expect(labelled(page)).toHaveCount(1);
  await expect(invite(page)).toHaveCount(0);
  await nextReply(page);
  await expect(icon(page).last()).toBeVisible();
  await expect(labelled(page)).toHaveCount(0);
});

/** 极短的静音，页面测试不连外部地址 */
const SILENT_WAV =
  'data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';

test('@chat @chat-image @layout 语音下线：旧语音还能播，不能再生成', async ({ page, preview }) => {
  await preview.scenario('chat-image');
  await page.route(/\/conversations\/[^/]+\/voice$/, (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          audio: [
            {
              message_id: '52000000-0000-4000-8000-000000000020',
              status: 'ready',
              audio_url: SILENT_WAV,
              duration_ms: 4000,
              spoken_text: '「那就出发吧。」',
              error_code: null,
              last_error_code: null,
              billing_mode: 'legacy_free',
              free_trial_ordinal: null,
              price_label: '',
              created_at: '2026-12-01T00:00:00.000Z',
            },
          ],
        },
      },
    })
  );
  await page.goto(chatPath);
  await expect(page.getByRole('button', { name: '播放', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /生成语音|加载语音/ })).toHaveCount(0);
  await expect(page.getByText('自定义本次语音')).toHaveCount(0);
  await page.getByRole('button', { name: '工具箱', exact: true }).click();
  await expect(page.getByRole('button', { name: '界面设置' })).toBeVisible();
  await expect(page.getByRole('button', { name: '语音设置' })).toHaveCount(0);
  await expectMobileLayout(page);
});
