import type { Locator, Page } from '@playwright/test';
import { input, lastReply, openCard, replied, say } from './advanced-chat.js';
import { expect, expectMobileLayout, test } from './fixtures.js';

const sheet = (page: Page) => page.getByRole('dialog');
const replies = (page: Page) => page.locator('.bd-ai-msg');
const mine = (page: Page) => page.locator('.bd-user-msg');
async function talk(page: Page, ...texts: string[]) {
  for (const [index, text] of texts.entries()) {
    await say(page, `照着回复：${text}`);
    await expect(replies(page)).toHaveCount(index + 1);
    await replied(page);
  }
}
/** 几行写在同一段里时，getByText 点到的是整段正中间；这里点到那一行字上 */
async function tapLine(page: Page, reply: Locator, text: string) {
  const at = await reply.evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const from = walker.currentNode.textContent!.indexOf(wanted);
      if (from < 0) continue;
      const range = document.createRange();
      range.setStart(walker.currentNode, from);
      range.setEnd(walker.currentNode, from + wanted.length);
      range.startContainer.parentElement!.scrollIntoView({ block: 'center' });
      const box = range.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
    return null;
  }, text);
  expect(at, `回复里要有「${text}」`).not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
}
const change = (page: Page) =>
  page.waitForRequest((item) => item.method() === 'PATCH' && /\/messages\/[^/]+$/.test(item.url()));

test('@advanced @advanced-chat @layout 改回复时查找替换：默认换第一处，可以全换，正则写错会说', async ({
  page,
  preview,
}) => {
  await openCard(page, {});
  await talk(page, '灯塔下，灯塔旁，灯塔里。');
  await lastReply(page).getByRole('button', { name: '编辑' }).click();
  const editor = sheet(page).getByRole('textbox', { name: '编辑角色回复' });
  await sheet(page).getByRole('button', { name: '查找与替换' }).click();
  const replace = sheet(page).getByRole('button', { name: '替换', exact: true });
  await expect(replace).toBeDisabled();
  await sheet(page).getByRole('textbox', { name: '查找' }).fill('灯塔');
  await expect(sheet(page).getByRole('status')).toHaveText('共 3 处');
  await sheet(page).getByRole('textbox', { name: '替换为' }).fill('$&码头');
  await replace.click();
  await expect(editor).toHaveValue('$&码头下，灯塔旁，灯塔里。');
  await sheet(page).getByRole('checkbox', { name: '全部替换' }).check();
  await replace.click();
  await expect(editor).toHaveValue('$&码头下，$&码头旁，$&码头里。');
  await expect(sheet(page).getByRole('status')).toHaveText('已替换 2 处');
  await preview.screenshot('高级对话-查找替换');
  await expectMobileLayout(page);

  await sheet(page).getByRole('checkbox', { name: '正则' }).check();
  await sheet(page).getByRole('textbox', { name: '查找' }).fill('(');
  await replace.click();
  await expect(sheet(page).getByRole('status')).toHaveText('正则写法不对');
  await sheet(page).getByRole('textbox', { name: '查找' }).fill('\\$&(码头)');
  await sheet(page).getByRole('textbox', { name: '替换为' }).fill('【$1】');
  await replace.click();
  await expect(editor).toHaveValue('【码头】下，【码头】旁，【码头】里。');

  // 改了一半误点到外面，不会白改
  await page.mouse.click(5, 5);
  await expect(editor).toBeVisible();
  // 只有一轮，后面没有东西可删
  await expect(sheet(page).getByText(/同时删除后面/)).toHaveCount(0);
  await sheet(page).getByRole('button', { name: '保存' }).click();
  await expect(lastReply(page)).toContainText('【码头】下，【码头】旁');
  await expect(input(page)).toBeVisible();
});

test('@advanced @advanced-chat @layout 改回复并删掉后面的：接着就能从这条重新生成，再发也接得上', async ({
  page,
  preview,
}) => {
  await openCard(page, {});
  await talk(page, '第一段。', '第二段。', '第三段。');
  await replies(page).first().getByRole('button', { name: '编辑' }).click();
  await sheet(page).getByRole('textbox').first().fill('改过的第一段。');
  await sheet(page).getByRole('checkbox', { name: '同时删除后面的 4 条消息' }).check();
  await preview.screenshot('高级对话-编辑回复');
  const sent = change(page);
  await sheet(page).getByRole('button', { name: '保存' }).click();
  expect((await sent).postDataJSON()).toMatchObject({ action: 'edit', delete_following: true });
  await expect(replies(page)).toHaveCount(1);
  await expect(mine(page)).toHaveCount(1);
  await expect(lastReply(page)).toContainText('改过的第一段。');

  await page.getByRole('button', { name: '重新生成' }).click();
  await sheet(page).getByRole('button', { name: '继续' }).click();
  await expect(lastReply(page)).toContainText('第一段。');
  await expect(lastReply(page)).not.toContainText('改过的');
  await replied(page);
  await expect(replies(page)).toHaveCount(1);

  await say(page, '照着回复：新的第二段。');
  await expect(replies(page)).toHaveCount(2);
  await replied(page);
  await page.reload();
  await expect(replies(page)).toHaveCount(2);
  await expect(lastReply(page)).toContainText('新的第二段。');
});

test('@advanced @advanced-chat 改更早一句我的话：不勾只保存，勾了就删掉后面的并从这里重写', async ({
  page,
}) => {
  await openCard(page, {});
  await talk(page, '第一段。', '第二段。');
  await mine(page).first().getByRole('button', { name: '编辑' }).click();
  const editor = sheet(page).getByRole('textbox', { name: '编辑我的消息' });
  await expect(sheet(page).getByRole('button', { name: '重新生成' })).toHaveCount(0);
  await editor.fill('照着回复：换个开头。');
  await sheet(page).getByRole('checkbox', { name: '同时删除后面的 2 条消息' }).check();
  await expect(sheet(page).getByRole('button', { name: '保存' })).toHaveCount(0);
  await sheet(page).getByRole('button', { name: '重新生成' }).click();
  await sheet(page).getByRole('button', { name: '继续' }).click();
  await expect(mine(page)).toHaveCount(1);
  await expect(lastReply(page)).toContainText('换个开头。');
  await replied(page);
  await expect(replies(page)).toHaveCount(1);
  await page.reload();
  await expect(replies(page)).toHaveCount(1);
  await expect(mine(page)).toContainText('换个开头。');
});

test('@advanced @advanced-chat 没写明能不能点的选项也能点：编号短行、作者起了类名的；改主意会换掉', async ({
  page,
}) => {
  await openCard(page, {});
  await talk(
    page,
    '海雾散了。<br><br>**接下来：**<br>1. 【灯塔】往上走<br>2. 去码头看看<br>3. 留在屋里'
  );
  await tapLine(page, lastReply(page), '去码头看看');
  await expect(input(page)).toHaveValue('去码头看看');
  await tapLine(page, lastReply(page), '【灯塔】往上走');
  await expect(input(page)).toHaveValue('【灯塔】往上走');
  // 正文不是选项，点了不动
  await tapLine(page, lastReply(page), '海雾散了');
  await expect(input(page)).toHaveValue('【灯塔】往上走');
  // 自己打的字留着
  await input(page).fill('先等等');
  await tapLine(page, lastReply(page), '留在屋里');
  await expect(input(page)).toHaveValue('先等等\n留在屋里');

  await input(page).fill('');
  await say(
    page,
    '照着回复：<div class="lc-options"><div class="lc-opt"><span class="n">1</span><span>问问老人</span></div><div class="lc-opt"><span class="n">2</span><span>翻开日志</span></div></div><p>今天的收获：</p><ol><li>一把钥匙</li><li>一张地图</li></ol><p>夜深了。</p>'
  );
  await expect(replies(page)).toHaveCount(2);
  await replied(page);
  await tapLine(page, lastReply(page), '翻开日志');
  await expect(input(page)).toHaveValue('翻开日志');
  // 普通清单不是选项；翻回去点旧消息里的也不算
  await tapLine(page, lastReply(page), '一把钥匙');
  await tapLine(page, replies(page).first(), '去码头看看');
  await expect(input(page)).toHaveValue('翻开日志');
});
