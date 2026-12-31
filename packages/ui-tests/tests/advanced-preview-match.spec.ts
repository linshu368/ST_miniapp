import { randomUUID } from 'node:crypto';
import type { Frame, Page } from '@playwright/test';
import { replied, say } from './advanced-chat.js';
import { expect, previewApiUrl, test } from './fixtures.js';

/** 作者的 CSS 能改到的部件；预览里少一个，作者就看不到自己改的效果 */
const PARTS = [
  '.bd-topbar',
  '.bd-model-selector',
  '.bd-content-area',
  '.bd-user-msg',
  '.bd-user-msg [data-role=user]',
  '.bd-user-actions',
  '.bd-ai-msg',
  '.bd-ai-msg .chat-prose p',
  '.bd-ai-msg details',
  '.bd-msg-actions',
  '.bd-chat-input-wrap',
  '#bd-chat-input',
  '.bd-send-btn',
];
const REPLY = '他抬起头，看了你一眼。\n\n<state>体力|80</state>\n\n“坐吧。”';
const CSS = `#advanced-chat{font-family:serif}
.bd-topbar{background:rgb(20,30,40)}
.bd-ai-msg{background:rgba(255,248,230,.9);color:rgb(60,40,20);width:88vw}
.bd-user-msg [data-role=user]{color:rgb(10,90,60)}
.bd-msg-actions{color:rgb(200,30,30)}
.bd-send-btn{background:rgb(1,2,3)}
.bd-ai-msg details{border:2px solid rgb(9,8,7)}`;
const GUIDE =
  '<style>body{margin:0}.p{height:100vh;background:#234}@media(max-width:380px){.p{background:#a33}}</style><div class="p">引导</div>';

const STATE_RULE = {
  id: 'r1',
  name: '状态',
  enabled: true,
  kind: 'replace',
  target: ['ai'],
  layer: 'display',
  pattern: '<state>(.*?)\\|(.*?)</state>',
  replacement: '<details open><summary>状态</summary>$1 $2</details>',
  dialect: 'js',
  flags: 'g',
  first_only: false,
};

async function importCard(page: Page, card: object): Promise<string> {
  const id = randomUUID();
  const raw = { version: 2, ns: 'taberna', braindance: { title: '雾港灯塔', ...card } };
  const response = await page.request.post(`${previewApiUrl}/api/advanced-cards/import`, {
    data: { id, raw },
  });
  expect(response.ok()).toBe(true);
  return id;
}

async function measure(page: Page | Frame) {
  return page.evaluate((parts) => {
    const root = document.querySelector('#advanced-chat')!;
    const look = (node: Element) => {
      const style = getComputedStyle(node);
      return {
        宽: Math.round((node as HTMLElement).offsetWidth),
        字号: style.fontSize,
        行高: style.lineHeight,
        字色: style.color,
        底色: style.backgroundColor,
        字体: style.fontFamily,
        边框: style.border,
        内边距: style.padding,
      };
    };
    const page = getComputedStyle(root);
    return {
      整页: {
        宽: (root as HTMLElement).offsetWidth,
        高: (root as HTMLElement).offsetHeight,
        背景图: page.backgroundImage.replace(/https?:[^)"]*/g, '图'),
      },
      ...Object.fromEntries(
        parts.map((part) => {
          const nodes = root.querySelectorAll(part);
          const node = nodes[nodes.length - 1];
          return [part, node ? look(node) : null];
        })
      ),
    } as Record<string, Record<string, unknown> | null>;
  }, PARTS);
}

/** 真正装作者网页的那层窗口有多大 */
async function guideSize(page: Page) {
  await expect
    .poll(async () => {
      for (const frame of page.frames())
        if (
          await frame
            .locator('.p')
            .count()
            .catch(() => 0)
        )
          return true;
      return false;
    })
    .toBe(true);
  for (const frame of page.frames())
    if (
      await frame
        .locator('.p')
        .count()
        .catch(() => 0)
    )
      return frame.evaluate(() => ({
        宽: innerWidth,
        高: innerHeight,
        底色: getComputedStyle(document.querySelector('.p')!).backgroundColor,
      }));
  return null;
}

test('@advanced @advanced-editor @phone 编辑页的预览和玩家看到的逐项一致', async ({
  page,
  preview,
}) => {
  const id = await importCard(page, {
    assets: { customCss: CSS, background: { mobile: `${previewApiUrl}/assets/scene.svg?tone=1` } },
    openings: [{ user: `照着回复：${REPLY}`, ai: REPLY }],
    text_rules: [STATE_RULE],
  });
  const openPreview = async () => {
    await page.goto(`/creation/advanced/${id}`);
    await page.getByRole('tab', { name: '平台美化', exact: true }).click();
    await page
      .getByRole('tablist', { name: 'CSS', exact: true })
      .getByRole('tab', { name: '预览' })
      .click();
  };
  const panel = page.locator('#advanced-chat .bd-ai-msg details');
  await openPreview();
  await expect(panel).toBeVisible();
  const sample = await measure(page);
  await preview.screenshot('大世界预览-对话');
  await page.goto(`/chat/${id}`);
  await page.locator('.bd-opening').first().click();
  await replied(page);
  await say(page, '照着回复：灯灭了。\n\n<state>体力|10</state>');
  await expect(panel).toHaveCount(2);
  await replied(page);
  await preview.screenshot('大世界对话-真实');
  const real = await measure(page);

  // 试聊过以后，预览里就是最近一轮的真实对话
  await openPreview();
  await expect(panel).toHaveText('状态体力 10');
  const tried = await measure(page);

  const guide = await importCard(page, { description: GUIDE });
  await page.goto(`/creation/advanced/${guide}`);
  await page.getByRole('tab', { name: '引导页 HTML', exact: true }).click();
  await page
    .getByRole('tablist', { name: '引导页', exact: true })
    .getByRole('tab', { name: '预览' })
    .click();
  const guidePreview = await guideSize(page);
  await preview.screenshot('大世界预览-引导页');
  await page.goto(`/chat/${guide}`);
  const guideReal = await guideSize(page);
  await expect(page.getByRole('button', { name: '收起' })).toBeVisible();

  expect.soft(guidePreview).toEqual(guideReal);
  for (const part of Object.keys(real)) {
    expect.soft(tried[part], `试聊后·${part}`).toEqual(real[part]);
    // 玩家气泡的宽度跟着字数走，示例和真实的话不一样长
    if (!part.includes('.bd-user-')) expect.soft(sample[part], part).toEqual(real[part]);
  }
});

test('@desktop 电脑上编辑时，右边的手机预览和真手机上看到的一致', async ({ page }) => {
  const id = await importCard(page, {
    // 作者按屏幕宽度写的样式，也要按手机算
    assets: { customCss: `${CSS}\n@media(min-width:900px){.bd-topbar{background:rgb(250,0,0)}}` },
    openings: [{ user: `照着回复：${REPLY}`, ai: REPLY }],
    text_rules: [STATE_RULE],
  });
  await page.goto(`/creation/advanced/${id}`);
  await page.getByRole('tab', { name: '试聊', exact: true }).click();
  const chat = page.frameLocator('iframe[title="试聊"]');
  await chat.locator('.bd-opening').first().click();
  await expect(chat.locator('.bd-ai-msg .bd-msg-actions')).toHaveCount(1);
  // 试聊过以后，预览里就是最近一轮的真实对话
  await page.getByRole('tab', { name: '对话页', exact: true }).click();
  const preview = page.locator('iframe[title="对话页预览"]');
  await expect(preview.contentFrame().locator('.bd-ai-msg details')).toHaveText('状态体力 80');
  const phone = (await (await preview.elementHandle())!.contentFrame())!;
  const shown = await measure(phone);

  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(`/chat/${id}`);
  await page.locator('.bd-opening').first().click();
  await replied(page);
  const real = await measure(page);
  for (const part of Object.keys(real)) expect.soft(shown[part], part).toEqual(real[part]);
});
