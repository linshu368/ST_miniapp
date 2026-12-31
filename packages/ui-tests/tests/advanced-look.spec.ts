import type { Page } from '@playwright/test';
import { lastReply, openCard, replied, say } from './advanced-chat.js';
import { expect, expectMobileLayout, test } from './fixtures.js';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** 本地预览的目录里只有一个模型，这里多放一个，才有「推荐的不是正在用的」 */
async function withSecondModel(page: Page): Promise<void> {
  await page.route(/\/api\/v1\/models\/config/, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      data: { catalog: { tiers: Array<{ models: object[] }> } };
    };
    body.data.catalog.tiers[0]!.models.push({
      id: 'preview-second',
      display_name: '溪流引擎',
      tagline: '另一个模型',
      sort_order: 1,
    });
    await route.fulfill({ response, json: body });
  });
}

test('@advanced @advanced-chat @layout 作者推荐的模型只提示：点开能看到标记，关掉就不再提', async ({
  page,
  preview,
}) => {
  await withSecondModel(page);
  await openCard(page, { content: { display: { recommended_model: 'preview-second' } } });
  const tip = page.getByRole('button', { name: '作者推荐用 溪流引擎' });
  await expect(tip).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-推荐模型');
  await tip.click();
  const sheet = page.getByRole('dialog', { name: '引擎选择' });
  await expect(sheet.getByRole('button', { name: /溪流引擎.*作者推荐/ })).toHaveAttribute(
    'aria-pressed',
    'false'
  );
  await page.keyboard.press('Escape');
  await button(page, '关闭推荐').click();
  await expect(tip).toBeHidden();
  await page.reload();
  await expect(button(page, '设置')).toBeVisible();
  await expect(page.getByRole('textbox', { name: '输入消息' })).toBeEnabled();
  await expect(tip).toBeHidden();

  // 推荐的正好在用、或者已经下架，都不提示
  for (const recommended_model of ['preview-light', 'gone']) {
    await openCard(page, { content: { display: { recommended_model } } });
    await expect(page.getByRole('textbox', { name: '输入消息' })).toBeEnabled();
    await expect(page.getByText(/作者推荐/)).toHaveCount(0);
  }
});

test('@advanced @advanced-chat @layout 气泡的颜色和尺寸与春水一致，作者的样式能改掉', async ({
  page,
  preview,
}) => {
  const look = (selector: string) =>
    page
      .locator(selector)
      .last()
      .evaluate((node) => {
        const style = getComputedStyle(node);
        return [style.backgroundColor, style.color, style.borderColor, style.borderRadius];
      });
  const night = (on: boolean) =>
    page.evaluate((dark) => document.documentElement.classList.toggle('dark', dark), on);
  await openCard(page, {});
  await say(page, '照着回复：他抬起头，看了你一眼。');
  await replied(page);
  await night(false);
  expect(await look('.bd-ai-msg')).toEqual([
    'rgb(255, 255, 255)',
    'rgb(50, 36, 27)',
    'rgba(224, 216, 204, 0.3)',
    '14px',
  ]);
  expect(await look('.bd-user-msg')).toEqual([
    'rgb(251, 234, 230)',
    'rgb(74, 45, 45)',
    'rgba(217, 163, 157, 0.45)',
    '18px 18px 7.25px',
  ]);
  // 正文的字也要跟着气泡走，不能还是我们原来的颜色
  expect((await look('.bd-ai-msg .chat-prose p'))[1]).toBe('rgb(50, 36, 27)');
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-气泡日间');
  await night(true);
  expect((await look('.bd-ai-msg')).slice(0, 3)).toEqual([
    'rgb(46, 43, 41)',
    'rgb(235, 230, 224)',
    'rgba(88, 77, 65, 0.3)',
  ]);
  expect((await look('.bd-user-msg')).slice(0, 3)).toEqual([
    'rgb(70, 42, 42)',
    'rgb(245, 234, 229)',
    'rgba(172, 83, 83, 0.6)',
  ]);
  expect((await look('.bd-ai-msg .chat-prose p'))[1]).toBe('rgb(235, 230, 224)');
  await preview.screenshot('高级对话-气泡夜间');

  await openCard(page, { assets: { customCss: '.bd-ai-msg{background:rgb(1,2,3);color:red}' } });
  await say(page, '照着回复：好。');
  await replied(page);
  await expect(lastReply(page)).toHaveCSS('background-color', 'rgb(1, 2, 3)');
  await expect(lastReply(page)).toHaveCSS('color', 'rgb(255, 0, 0)');
});

test('@advanced @layout 大世界卡在搜索、角色资料和收藏里带标记，纯文本卡不带', async ({
  page,
  preview,
}) => {
  // 第二张当作大世界卡，同时是热门：收藏页右上角还有火苗，两个标记不能叠在一起
  type Card = { id: string; card_format?: string; is_featured?: boolean };
  let worldId = '';
  await page.route(
    /\/api\/((?:lobby-)?characters|favorites)(\?|\/(?:recommendation|directory|cards)(?:\?|$)|\/[0-9a-f-]{36}|$)/,
    async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as {
        data?: { characters?: Card[]; head_cards?: Card[]; character?: Card };
      };
      const lists = [body.data?.characters, body.data?.head_cards].filter((list) => list?.length);
      worldId ||= lists[0]?.[1]?.id ?? '';
      // 分区由服务端筛：不搜索时，「角色」分区的列表里不会有大世界卡
      const url = new URL(route.request().url());
      if (url.pathname.includes('characters') && !url.searchParams.has('q'))
        for (const list of lists)
          list!.splice(0, list!.length, ...list!.filter((card) => card.id !== worldId));
      for (const card of [...lists.flat(), body.data?.character])
        if (card?.id === worldId)
          Object.assign(card, { card_format: 'advanced', is_featured: true });
      await route.fulfill({ response, json: body });
    }
  );
  await page.goto('/characters');
  const posters = page.locator('[data-lobby-character-id]');
  await expect(posters.first()).toBeVisible();
  // 「角色」分区里没有它，搜索才会和角色卡混着出
  await expect(page.locator(`[data-lobby-character-id="${worldId}"]`)).toHaveCount(0);
  await page.getByRole('textbox', { name: '搜索角色', exact: true }).fill('旅人');
  await expect(posters.getByText('大世界', { exact: true })).toHaveCount(1);
  await expectMobileLayout(page);
  await preview.screenshot('大世界-搜索');

  await page.locator(`[data-lobby-character-id="${worldId}"] article > button`).first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading').getByText('大世界', { exact: true })).toBeVisible();
  await preview.screenshot('大世界-角色资料');
  await sheet.getByRole('button', { name: /^收藏/ }).click();

  await page.goto('/creation');
  const saved = page.getByRole('button', { name: /^查看 .+ 的详情$/ });
  const mark = saved.getByText('大世界', { exact: true });
  await mark.scrollIntoViewIfNeeded();
  const [a, b] = [await mark.boundingBox(), await saved.getByTitle('热门角色').boundingBox()];
  expect(a!.y).toBeGreaterThanOrEqual(b!.y + b!.height);
  await preview.screenshot('大世界-收藏');
});

test('@advanced @advanced-chat @layout 风月来的卡：文字颜色留着，作者的外层标签和面板都有样式，夜间也用浅色气泡', async ({
  page,
  preview,
}) => {
  const ai = 'div:where([data-custom-tag="ai"])';
  const custom_css = `${ai}{display:flex;flex-direction:column;gap:6px;color:rgb(61,47,53)}
    ${ai} .main-text{padding:10px 12px;border-radius:18px;background:rgba(255,240,243,.7)}
    ${ai} font[color="#C71585"]{color:rgb(219,39,119)}
    ${ai} details{border-radius:12px;background:rgba(255,255,255,.7)}`;
  const reply = `<ai>
<div class="main-text">
雨停了，灯一盏盏亮起来。

<font color="#00008B">“进来坐。”</font>他把门推开。

<font color="#C71585">“好。”</font>她抖了抖伞。
</div>

<details open><summary>状态</summary>茶馆</details>
<details><summary>记录</summary>傍晚</details>
</ai>`;
  const color = (selector: string) =>
    lastReply(page)
      .locator(selector)
      .first()
      .evaluate((node) => getComputedStyle(node).color);
  const background = () =>
    lastReply(page).evaluate((node) => getComputedStyle(node).backgroundColor);

  await openCard(page, { content: { display: { custom_css, origin: 'fengyue' } } });
  await say(page, `照着回复：${reply}`);
  await replied(page);
  expect(await color('font[color="#00008B"]')).toBe('rgb(0, 0, 139)');
  expect(await color('font[color="#C71585"]')).toBe('rgb(219, 39, 119)');
  expect(await color('.main-text')).toBe('rgb(61, 47, 53)');
  expect(await background()).toBe('rgb(255, 255, 255)');
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-风月的卡');

  // 作者写了深色样式的，跟着昼夜走
  const dark = `${custom_css} .main-text:is(.dark *){color:rgb(230,224,216)}`;
  await openCard(page, { content: { display: { custom_css: dark, origin: 'fengyue' } } });
  await say(page, `照着回复：${reply}`);
  await replied(page);
  expect(await background()).toBe('rgb(46, 43, 41)');
  expect(await color('.main-text')).toBe('rgb(230, 224, 216)');

  // 别家的卡照春水：去掉 font，只留字
  await openCard(page, { content: { display: { custom_css } } });
  await say(page, `照着回复：${reply}`);
  await replied(page);
  await expect(lastReply(page).locator('font')).toHaveCount(0);
  await expect(lastReply(page).getByText('“进来坐。”')).toBeVisible();
});

test('@advanced @advanced-chat 风月来的卡：外层标签还没写完，正文就边写边出来', async ({
  page,
}) => {
  await openCard(page, { content: { display: { origin: 'fengyue' } } });
  const story = Array.from(
    { length: 60 },
    (_, i) => `<font color="#00008B">“第${i}夜。”</font>雾从海面漫上来。\n`
  ).join('\n');
  await say(
    page,
    `照着回复：<ai>\n<div class="main-text">\n${story}\n</div>\n<details><summary>状态</summary>茶馆</details>\n</ai>`
  );
  await expect(lastReply(page).getByText('“第1夜。”')).toBeVisible();
  await expect(page.getByPlaceholder('对方正在回复')).toBeVisible();
  await expect(lastReply(page).getByText('状态')).toHaveCount(0);
  await replied(page);
  await expect(lastReply(page).getByText('“第59夜。”')).toBeVisible();
  await expect(lastReply(page).locator('summary')).toHaveText('状态');
});

test('@advanced @advanced-chat @layout 作者只铺了底色没写字色也看得清；写了字色的不动；宽表格能左右滑', async ({
  page,
  preview,
}) => {
  // 平台给作者的部件加过渡很常见，切昼夜时不能读到过渡到一半的颜色
  const customCss = `*{transition:color .3s}
.bd-user-msg{background:rgb(255,240,245)!important}
details{background:rgb(255,240,245)}
details .night{background:rgb(20,20,30)}
.hide{background:rgb(20,20,30);color:rgb(20,20,30)}
table{display:block;overflow:hidden;white-space:nowrap}`;
  await openCard(page, { assets: { customCss } });
  await say(
    page,
    `照着回复：<details open><summary>行囊</summary>一盏灯 <span class="hide">谜底</span><div class="night">夜航日志</div>\n\n> 潮水正午退去\n\n| 时间 | 事情 |\n|---|---|\n| 清晨 | ${'灯塔的光扫过海面'.repeat(6)} |\n\n</details>`
  );
  await replied(page);
  const DARK = 'rgb(50, 36, 27)';
  const LIGHT = 'rgb(235, 230, 224)';
  const reply = lastReply(page);
  for (const night of [true, false, true]) {
    await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), night);
    await expect(reply.locator('details')).toHaveCSS('color', DARK);
    await expect(reply.locator('.night')).toHaveCSS('color', LIGHT);
    await expect(reply.locator('.hide')).toHaveCSS('color', 'rgb(20, 20, 30)');
    const seen = await reply.locator('blockquote').evaluate((node) => getComputedStyle(node).color);
    expect(seen).not.toBe(LIGHT);
    // 气泡里的「复制、编辑」跟着气泡走
    await expect(page.locator('.bd-user-msg')).not.toHaveCSS('color', 'rgb(245, 234, 229)');
    // 正文还在深色气泡里，不跟着面板变
    await expect(reply).toHaveCSS('color', night ? LIGHT : DARK);
  }
  const slid = await reply.locator('table').evaluate((node) => {
    node.scrollLeft = 40;
    return node.scrollLeft;
  });
  expect(slid).toBe(40);
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-浅色面板夜间');
});
