import type { Page } from '@playwright/test';
import { input, lastReply, openCard, replied, say } from './advanced-chat.js';
import { test, expect, expectMobileLayout } from './fixtures.js';

const dialog = (page: Page) => page.getByRole('dialog');
const openSettings = async (page: Page, tab: '对话' | '模型' | '外观') => {
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await dialog(page).getByRole('tab', { name: tab, exact: true }).click();
};
const nextRequest = (page: Page, suffix: string) =>
  page.waitForRequest((item) => item.url().endsWith(suffix) && item.method() !== 'OPTIONS');

test('@advanced @advanced-chat @layout 空着发送是继续剧情，不留空气泡；花星尘前先问一句', async ({
  page,
  preview,
}) => {
  await openCard(page, {});
  // 还没开始时没有剧情可继续
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeDisabled();
  await say(page, '照着回复：开头。');
  await replied(page);
  await expect(page.getByText(/^\d+ 星尘$/)).toBeVisible();

  await page.getByRole('button', { name: '继续剧情' }).click();
  await expect(dialog(page)).toContainText(/会消耗 \d+ 星尘/);
  await preview.screenshot('高级对话-消耗提醒');
  await dialog(page).getByRole('button', { name: '取消' }).click();
  await expect(page.locator('.bd-ai-msg')).toHaveCount(1);

  await page.getByRole('button', { name: '继续剧情' }).click();
  const sent = nextRequest(page, '/messages');
  await dialog(page).getByRole('button', { name: '继续' }).click();
  expect((await sent).postDataJSON()).toMatchObject({ content: '', continue_story: true });
  await replied(page);
  await expect(page.locator('.bd-ai-msg')).toHaveCount(2);
  await expect(lastReply(page)).toContainText('雨停了，剧情继续。');
  await expect(page.locator('.bd-user-msg')).toHaveCount(1);
  await expectMobileLayout(page);
});

test('@advanced @advanced-chat 续写接在原文后面，写的时候原文一直在；失败也不丢', async ({
  page,
}) => {
  await openCard(page, {});
  await say(page, '照着回复：她推开门，');
  await replied(page);
  const button = page.getByRole('button', { name: '续写' });

  await page.route('**/regenerate', (route) => route.abort(), { times: 1 });
  await button.click();
  await dialog(page).getByLabel('7 天内不再提醒').check();
  await dialog(page).getByRole('button', { name: '继续' }).click();
  await expect(lastReply(page)).toContainText('她推开门，');
  await replied(page);
  await expect(page.locator('.bd-ai-msg')).toHaveCount(1);

  // 勾过不再提醒，这次直接写
  const sent = nextRequest(page, '/regenerate');
  await button.click();
  expect((await sent).postDataJSON()).toMatchObject({ continue_reply: true });
  await expect(page.getByRole('button', { name: '取消本次回复' })).toBeVisible();
  await expect(lastReply(page)).toBeVisible();
  await expect(page.getByText('她推开门，').last()).toBeVisible();
  await expect(lastReply(page)).toContainText('她推开门，接着写的新内容。');
  await replied(page);
  await expect(page.locator('.bd-ai-msg')).toHaveCount(1);
  await page.reload();
  await expect(lastReply(page)).toContainText('她推开门，接着写的新内容。');
});

test('@advanced @advanced-chat 改最后一句我的话，可以只保存，也可以改完重新生成', async ({
  page,
}) => {
  await openCard(page, {});
  await say(page, '第一句');
  await replied(page);
  const mine = page.locator('.bd-user-msg');
  await mine.getByRole('button', { name: '编辑' }).click();
  const editor = page.getByRole('textbox', { name: '编辑我的消息' });
  await editor.fill('照着回复：换了说法');
  await page.getByRole('button', { name: '重新生成' }).first().click();
  await dialog(page).getByRole('button', { name: '继续' }).click();
  await expect(mine).toContainText('换了说法');
  await expect(lastReply(page)).toContainText('换了说法');
  await replied(page);
  await expect(mine).toHaveCount(1);
  await expect(page.locator('.bd-ai-msg')).toHaveCount(1);

  // 角色的回复只能保存
  await lastReply(page).getByRole('button', { name: '编辑' }).click();
  await expect(page.getByRole('button', { name: '保存' })).toBeVisible();
  await expect(page.getByRole('button', { name: '重新生成' })).toHaveCount(0);
});

test('@advanced @advanced-chat @layout 设置：本对话的设定、模型参数、外观都会存下来', async ({
  page,
  preview,
}) => {
  await openCard(page, {});
  await say(page, '照着回复：开头。');
  await replied(page);

  await openSettings(page, '对话');
  await dialog(page).getByLabel('系统提示词').fill('多写环境');
  await preview.screenshot('高级对话-设置对话');
  let saved = nextRequest(page, '/advanced-settings');
  await dialog(page).getByRole('button', { name: '保存', exact: true }).click();
  expect((await saved).postDataJSON()).toEqual({
    system_prompt: '多写环境',
    pre_prompt: '',
    post_prompt: '',
  });
  await expect(dialog(page).getByRole('button', { name: '已保存' })).toBeVisible();
  // 没点保存就关掉，写好的也存上
  await dialog(page).getByLabel('后置提示词').fill('结尾留一句话');
  saved = nextRequest(page, '/advanced-settings');
  await page.keyboard.press('Escape');
  expect((await saved).postDataJSON()).toMatchObject({ post_prompt: '结尾留一句话' });

  await openSettings(page, '模型');
  await expect(dialog(page).getByText('平台默认')).toHaveCount(4);
  await preview.screenshot('高级对话-设置模型');
  saved = nextRequest(page, '/advanced-chat-preferences');
  await dialog(page).getByRole('slider', { name: '温度' }).fill('1.2');
  expect((await saved).postDataJSON()).toEqual({ temperature: 1.2 });
  await dialog(page).getByRole('tab', { name: '当前对话' }).click();
  await expect(dialog(page).getByText('全局 1.20')).toBeVisible();
  saved = nextRequest(page, '/advanced-settings');
  await dialog(page).getByRole('slider', { name: 'Top_P' }).fill('0.5');
  expect((await saved).postDataJSON()).toEqual({ top_p: 0.5 });
  saved = nextRequest(page, '/advanced-settings');
  await dialog(page).getByRole('button', { name: 'Top_P恢复默认' }).click();
  expect((await saved).postDataJSON()).toEqual({ top_p: null });

  await dialog(page).getByRole('tab', { name: '外观' }).click();
  await dialog(page).getByRole('slider', { name: '字体大小' }).fill('120');
  await dialog(page).getByRole('slider', { name: '行距' }).fill('2.2');
  await dialog(page).getByRole('slider', { name: '气泡不透明度' }).fill('0');
  await preview.screenshot('高级对话-设置外观');
  await page.keyboard.press('Escape');
  await expect(lastReply(page).locator('.chat-prose').first()).toHaveCSS('font-size', '18.9px');
  await expect(lastReply(page).locator('.chat-prose').first()).toHaveCSS('line-height', '41.58px');
  await expectMobileLayout(page);

  await page.reload();
  await expect(lastReply(page).locator('.chat-prose').first()).toHaveCSS('font-size', '18.9px');
  await openSettings(page, '对话');
  await expect(dialog(page).getByLabel('系统提示词')).toHaveValue('多写环境');
  await expect(dialog(page).getByLabel('后置提示词')).toHaveValue('结尾留一句话');
});

test('@advanced @advanced-chat @layout 给这段对话单独加世界书：能排序、能删，刷新后还在', async ({
  page,
  preview,
}) => {
  await openCard(page, {});
  await say(page, '照着回复：开头。');
  await replied(page);
  await openSettings(page, '对话');
  const book = dialog(page).getByRole('group', { name: '世界书' });
  await book.getByRole('button', { name: '添加条目' }).click();
  await book.getByRole('textbox', { name: '名称' }).fill('灯塔');
  await book.getByLabel('添加触发词').fill('灯塔');
  await page.keyboard.press('Enter');
  await book.getByRole('textbox', { name: '内容' }).fill('灯塔在雾港最高处。');
  // 分组是给卡整理上百条用的，这里没有
  await expect(book.getByText('分组')).toHaveCount(0);
  await preview.screenshot('高级对话-对话世界书');
  await book.getByRole('button', { name: '添加条目' }).click();
  await book.getByRole('textbox', { name: '内容' }).fill('码头每晚起雾。');
  await book.getByRole('button', { name: '上移' }).click();
  await expect(book.getByRole('button', { name: '上移' })).toBeDisabled();
  let saved = nextRequest(page, '/advanced-world-book');
  await dialog(page).getByRole('button', { name: '保存', exact: true }).click();
  expect((await saved).postDataJSON()).toMatchObject({
    entries: [
      { name: '条目 2', content: '码头每晚起雾。', triggerAreas: [3, 4], insertionOrder: 10 },
      { name: '灯塔', content: '灯塔在雾港最高处。', keys: ['灯塔'], scanDepth: 2 },
    ],
  });
  await expect(dialog(page).getByRole('button', { name: '已保存' })).toBeVisible();
  await expectMobileLayout(page);

  // 没点保存就关掉，删掉的也算数
  await book.getByRole('button', { name: '删除' }).click();
  saved = nextRequest(page, '/advanced-world-book');
  await page.keyboard.press('Escape');
  expect((await saved).postDataJSON().entries).toHaveLength(1);
  await page.reload();
  await openSettings(page, '对话');
  await expect(book.getByRole('listitem')).toHaveCount(1);
  await expect(book.getByRole('listitem')).toContainText('灯塔');
});

test('@advanced @advanced-chat 关掉消耗前提醒就直接做；存不上会说；能删掉这段对话', async ({
  page,
}) => {
  await openCard(page, {});
  await say(page, '照着回复：开头。');
  await replied(page);
  await openSettings(page, '模型');
  await expect(dialog(page).getByRole('switch', { name: '续写前提醒' })).toBeVisible();
  await dialog(page).getByRole('switch', { name: '消耗前提醒' }).click();
  await expect(dialog(page).getByRole('switch', { name: '续写前提醒' })).toHaveCount(0);
  await dialog(page).getByRole('switch', { name: '显示下一轮星尘预估' }).click();

  await page.route('**/advanced-chat-preferences', (route) => route.abort());
  await dialog(page).getByRole('slider', { name: '温度' }).fill('1.5');
  await expect(dialog(page).getByRole('alert')).toHaveText('没保存上，请重试');
  await expect(dialog(page).getByText('平台默认')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await expect(page.getByText(/^\d+ 星尘$/)).toHaveCount(0);

  const sent = nextRequest(page, '/regenerate');
  await page.getByRole('button', { name: '重新生成' }).click();
  await sent;
  await replied(page);

  await openSettings(page, '对话');
  await dialog(page).getByRole('button', { name: '删除对话' }).click();
  await expect(dialog(page)).toContainText('删除后找不回来');
  await dialog(page).getByRole('button', { name: '删除', exact: true }).click();
  await expect(page.locator('.bd-ai-msg')).toHaveCount(0);
  await expect(page.getByText('没有开场白，直接说第一句')).toBeVisible();
  await expect(input(page)).toBeEnabled();
});
