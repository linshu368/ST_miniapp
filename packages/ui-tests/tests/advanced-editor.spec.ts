import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { AdvancedCard } from '@miniapp/shared';
import { test, expect, expectMobileLayout, previewApiUrl } from './fixtures.js';

const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);
const problems: string[] = [];
test.beforeEach(({ page }) => {
  problems.length = 0;
  page.on('console', (message) => {
    // 网页版用 React 18，开发模式不认识共用开场图上的 fetchPriority；线上不会有这条
    if (message.text().includes('fetchPriority')) return;
    if (message.type() === 'error' && message.text().startsWith('Warning:'))
      problems.push(message.text().slice(0, 300));
  });
});
test.afterEach(() => expect(problems).toEqual([]));

/** 直接用接口放一张卡进去，再打开它的编辑页。 */
async function openEditor(page: Page, content: object = {}): Promise<string> {
  const id = randomUUID();
  const raw = { version: 2, ns: 'taberna', braindance: { title: '雾港灯塔', content } };
  const response = await page.request.post(`${previewApiUrl}/api/advanced-cards/import`, {
    data: { id, raw },
  });
  expect(response.ok()).toBe(true);
  await page.goto(`/creation/advanced/${id}`);
  await expect(field(page, '作品名称')).toHaveValue('雾港灯塔');
  return id;
}
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const section = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const saved = (page: Page) => expect(button(page, '已保存')).toBeVisible();
async function stored(page: Page, id: string): Promise<AdvancedCard> {
  const response = await page.request.get(`${previewApiUrl}/api/advanced-cards/${id}`);
  return ((await response.json()) as { data: { card: AdvancedCard } }).data.card;
}

test('@advanced @advanced-editor @layout 新建一张卡，填完必填项发布，两种建卡方式可以来回切', async ({
  page,
  preview,
}) => {
  await page.goto('/creation');
  await page
    .getByRole('article')
    .filter({ hasText: '大世界卡' })
    .getByRole('button', { name: '新建', exact: true })
    .click();
  await expect(page).toHaveURL(/\/creation\/advanced\/[0-9a-f-]{36}\?new=1$/);
  await expect(page.getByRole('link', { name: '导入现成的卡' })).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('高级编辑-新建');
  const creates = async () =>
    (await preview.state()).requests.filter(
      ({ method, path }) => method === 'POST' && path === '/api/advanced-cards'
    ).length;

  // 还没写东西时切走再切回来，不会多出空草稿
  await section(page, '纯文本卡').click();
  await expect(field(page, '名称')).toBeVisible();
  await preview.screenshot('简洁模式-带切换');
  await section(page, '大世界卡').click();
  await expect(field(page, '作品名称')).toBeVisible();
  expect(await creates()).toBe(0);

  await field(page, '作品名称').fill('雾港灯塔');
  await saved(page);
  expect(await creates()).toBe(1);
  await section(page, '纯文本卡').click();
  await section(page, '大世界卡').click();
  await expect(field(page, '作品名称')).toHaveValue('雾港灯塔');

  await button(page, '发布作品').click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('button', { name: '还差 3 项' })).toBeDisabled();
  await expectMobileLayout(page);
  await preview.screenshot('高级编辑-缺项');
  await sheet.getByRole('button', { name: /人设与规则/ }).click();
  await expect(section(page, '主提示词')).toHaveAttribute('aria-selected', 'true');
  await field(page, '人设与规则').fill('你是守塔人。');
  await button(page, '发布作品').click();
  await page.getByRole('dialog').getByRole('button', { name: /简介/ }).click();
  await field(page, '简介').fill('一座没有船来的灯塔');
  await field(page, '自定义标签').fill('海边');
  await field(page, '自定义标签').press('Enter');
  await page
    .getByRole('group', { name: '封面图' })
    .locator('input[type=file]')
    .setInputFiles({ name: '封面.png', mimeType: 'image/png', buffer: pixel });
  await expect(button(page, '查看封面图')).toBeVisible();
  await button(page, '发布作品').click();
  await expect(sheet.getByText('一座没有船来的灯塔')).toBeVisible();
  await page.waitForTimeout(350);
  await preview.screenshot('高级编辑-发布确认');
  await sheet.getByRole('button', { name: '发布作品' }).click();
  await expect(page).toHaveURL(/\/creation\?tab=created$/);
  const card = page.getByRole('article').filter({ hasText: '雾港灯塔' });
  await expect(card.getByText('已公开', { exact: true })).toBeVisible();

  await card.getByRole('link', { name: /编辑/ }).click();
  await expect(button(page, '更新')).toBeVisible();
  await expect(section(page, '纯文本卡')).toHaveCount(0);
  await button(page, '可见性：公开').click();
  await page.getByRole('dialog').getByRole('button', { name: /私密/ }).click();
  await expect(button(page, '可见性：私密')).toBeVisible();
});

test('@advanced @advanced-editor 只改名称，其余内容连不认识的字段都原样保留', async ({ page }) => {
  const prompt = {
    system_prompt: '  首尾空格和换行都要留着\n\n',
    world_book_groups: [{ id: 'g1', name: '地点', color: '#5B8DEF' }],
    world_book: [
      {
        name: '灯室',
        content: 'x\r\ny',
        enabled: true,
        constant: true,
        keys: ['灯'],
        secondaryKeys: ['夜'],
        logic: 0,
        useRegex: false,
        triggerExpression: '(灯 OR 夜) AND 潮',
        triggerAreas: [1],
        scanDepth: 0,
        probability: 0,
        insertionOrder: -3,
        insertionPositions: [3, 1],
        categoryId: 'g1',
        futureKey: { nested: [1, 2] },
      },
    ],
    text_rules: [
      {
        id: 'm',
        name: '映射',
        enabled: true,
        kind: 'map',
        target: ['ai'],
        layer: '',
        pattern: '(',
        replacement: '',
        dialect: '',
        flags: '',
        first_only: false,
        map: { event_type: 'say', scope: 'line' },
      },
    ],
  };
  const id = await openEditor(page, { prompt });
  const before = await stored(page, id);
  for (const name of ['主提示词', '引导页 HTML', '世界书', '平台美化', '设置', '基础信息'])
    await section(page, name).click();
  await section(page, '世界书').click();
  await page.getByRole('button', { name: /^灯室/ }).click();
  await expect(page.getByText('这条在原卡里是常驻，不用触发词，每轮都生效')).toBeVisible();
  await section(page, '基础信息').click();
  await field(page, '作品名称').fill('雾港灯塔二');
  await saved(page);
  const after = await stored(page, id);
  expect(after.revision).toBe(before.revision + 1);
  expect(after.content).toEqual({
    ...before.content,
    info: { ...before.content.info, title: '雾港灯塔二' },
  });
});

test('@advanced @advanced-editor @layout 世界书：触发条件、分组、批量、搜索、导出再导入', async ({
  page,
  preview,
}) => {
  const id = await openEditor(page);
  await section(page, '世界书').click();
  await button(page, '添加条目').click();
  await field(page, '名称').fill('灯室');
  await field(page, '添加触发词').fill('灯塔，雨伞');
  await field(page, '添加触发词').press('Enter');
  // 打完字直接点别处也算加上
  await field(page, '添加排除词').fill('白天');
  await field(page, '内容').fill('灯室里有一盏长明灯。');
  await expect(button(page, '删除排除词 白天')).toBeVisible();
  await button(page, '系统').click();
  await saved(page);
  await expectMobileLayout(page);
  await preview.screenshot('高级编辑-世界书条目');
  let entry = (await stored(page, id)).content.prompt.world_book[0]!;
  expect(entry).toMatchObject({
    name: '灯室',
    triggerExpression: '(灯塔 OR 雨伞) AND NOT (白天)',
    triggerAreas: [2, 3, 4],
    insertionPositions: [1],
  });
  await field(page, '添加排除词').fill('旧(版)');
  await field(page, '添加排除词').press('Enter');
  // 带括号的词会被表达式拆开，存的时候自动加引号
  await expect(button(page, '删除排除词 旧(版)')).toBeVisible();
  await saved(page);
  entry = (await stored(page, id)).content.prompt.world_book[0]!;
  expect(entry.triggerExpression).toBe('(灯塔 OR 雨伞) AND NOT (白天 OR "旧(版)")');
  await button(page, '删除排除词 旧(版)').click();
  await button(page, '删除排除词 白天').click();
  await saved(page);
  entry = (await stored(page, id)).content.prompt.world_book[0]!;
  expect(entry).toMatchObject({ keys: ['灯塔', '雨伞'], logic: 2, triggerExpression: '' });

  await button(page, '添加分组').click();
  await field(page, '分组名称').fill('地点');
  await button(page, '确定').click();
  await button(page, '添加条目').click();
  await button(page, '选择').click();
  await page.getByRole('checkbox', { name: '选择灯室' }).check();
  const bar = page.getByRole('toolbar', { name: '批量操作' });
  await bar.getByRole('button', { name: '分组' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '地点' }).click();
  await expect(page.getByRole('region', { name: '地点' }).getByText('灯室')).toBeVisible();
  await page.getByRole('checkbox', { name: '选择灯室' }).check();
  await bar.getByRole('button', { name: '停用' }).click();
  await expect(page.getByRole('switch', { name: '启用灯室' })).not.toBeChecked();
  await expectMobileLayout(page);
  await preview.screenshot('高级编辑-世界书多选');
  await button(page, '完成').click();
  await saved(page);

  const download = page.waitForEvent('download');
  await button(page, '导出 JSON').click();
  const file = await (await download).path();
  await page.getByLabel('选择世界书文件').setInputFiles({
    name: '世界书.json',
    mimeType: 'application/json',
    buffer: await readFile(file),
  });
  await expect(page.getByText('已导入 2 条')).toBeVisible();
  await saved(page);
  const { world_book, world_book_groups } = (await stored(page, id)).content.prompt;
  expect(world_book_groups).toHaveLength(1);
  expect(world_book.slice(2)).toEqual(world_book.slice(0, 2));
  await page.getByLabel('选择世界书文件').setInputFiles({
    name: '坏.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{'),
  });
  await expect(page.getByText('文件内容不完整，请重新导出后再试')).toBeVisible();
});

test('@advanced @advanced-editor @layout @phone 平台美化：资源库、预览、文本规则和测试台', async ({
  page,
  preview,
}) => {
  await openEditor(page);
  await section(page, '平台美化').click();
  await button(page, 'CSS 资源库').click();
  await page.getByRole('dialog').getByRole('button', { name: '信笺' }).click();
  await expect(field(page, '内置 CSS')).toHaveValue(/f3ead8/);
  await section(page, '预览').click();
  await expect(page.locator('#advanced-chat .bd-immersive')).toHaveCSS(
    'background-color',
    'rgb(243, 234, 216)'
  );
  // 气泡自己定字色，模板不写的话夜间会是浅字压在浅底上
  await expect(page.locator('#advanced-chat .bd-ai-msg .chat-prose p').first()).toHaveCSS(
    'color',
    'rgb(58, 47, 35)'
  );
  await expectMobileLayout(page);
  await preview.screenshot('高级编辑-美化预览');
  await section(page, '文本规则').click();
  await button(page, '新建规则').click();
  await field(page, '名称').fill('状态收起');
  await field(page, '匹配').fill('<状态>([\\s\\S]*?)</状态>');
  await field(page, '替换为').fill('【$1】');
  await field(page, '样本文本').fill('<状态>晴</状态>天亮了');
  await button(page, '运行').click();
  await expect(page.getByLabel('玩家看到')).toHaveText('【晴】天亮了');
  await expect(page.getByLabel('发给模型')).toHaveText('<状态>晴</状态>天亮了');
  await page
    .getByRole('group', { name: '作用层' })
    .getByRole('button', { name: '发给模型', exact: true })
    .click();
  await button(page, '运行').click();
  await expect(page.getByLabel('玩家看到')).toHaveText('<状态>晴</状态>天亮了');
  await page
    .getByRole('group', { name: '作用层' })
    .getByRole('button', { name: '改写存储', exact: true })
    .click();
  await page.getByRole('switch', { name: '只替换第一处' }).click();
  await field(page, '样本文本').fill('<状态>晴</状态><状态>雨</状态>');
  await button(page, '运行').click();
  await expect(page.getByLabel('玩家看到')).toHaveText('【晴】<状态>雨</状态>');
  await expect(page.getByLabel('发给模型')).toHaveText('【晴】<状态>雨</状态>');
  await expectMobileLayout(page);
  await preview.screenshot('高级编辑-文本规则');
  await field(page, '匹配').fill('(');
  await expect(page.getByText('匹配写法有误，不会执行')).toBeVisible();
});

test('@advanced @advanced-editor 去生图页给背景图生成一张，回来已经填好，其他改动都在', async ({
  page,
}) => {
  const id = await openEditor(page, { info: { summary: '一座没有船来的灯塔' } });
  await field(page, '作品名称').fill('雾港灯塔三');
  await page
    .getByRole('group', { name: '移动端背景图' })
    .getByRole('button', { name: /生成/ })
    .click();
  await expect(page).toHaveURL(/\/create\/studio\/.*creator_return=/);
  const studio = page.url();
  const composer = page.getByPlaceholder('描述你想生成的画面…');
  await page.getByRole('button', { name: '带入角色描述', exact: true }).click();
  await expect(composer).toHaveValue('一座没有船来的灯塔');
  await button(page, '发送生成').click();
  await button(page, '用作移动端背景图').first().click();
  await expect(page).toHaveURL(new RegExp(`/creation/advanced/${id}$`));
  await expect(button(page, '查看移动端背景图')).toBeVisible();
  await expect(field(page, '作品名称')).toHaveValue('雾港灯塔三');
  await saved(page);
  expect((await stored(page, id)).content.display.background_mobile).toMatch(/^asset:/);
  // 再点进去还是同一个生图会话；不选图直接返回也不丢东西
  await page
    .getByRole('group', { name: '移动端背景图' })
    .getByRole('button', { name: /生成/ })
    .click();
  await expect(page).toHaveURL(studio);
  await button(page, '返回编辑').click();
  await expect(button(page, '查看移动端背景图')).toBeVisible();
});

test('@advanced @advanced-editor @advanced-chat @phone 试聊用的是刚改的内容，返回停在原来的栏目', async ({
  page,
  preview,
}) => {
  const id = await openEditor(page);
  await section(page, '设置').click();
  await page
    .getByRole('region', { name: /^开场白/ })
    .getByRole('button', { name: '添加' })
    .click();
  await field(page, '开场白 1 用户消息').fill('我推开灯塔的门');
  await button(page, '添加指令').click();
  await field(page, '指令名称 1').fill('看看四周');
  await field(page, '提示词 1').fill('描写一下四周的环境');
  await page.getByRole('slider', { name: 'Temperature' }).fill('0.9');
  await page.getByRole('slider', { name: 'Top P' }).fill('0.6');
  await button(page, 'Top P恢复默认').click();
  await expect(page.getByText('平台默认')).toHaveCount(3);
  await preview.screenshot('高级编辑-设置');
  await section(page, '试聊').click();
  await expect(page).toHaveURL(new RegExp(`/chat/${id}`));
  await expect(page.getByRole('button', { name: /我推开灯塔的门/ })).toBeVisible();
  const input = field(page, '输入消息');
  await input.fill('这里是哪里？');
  // 打字时工具行收着，点开别处才回来
  await input.blur();
  await button(page, '快捷指令').click();
  await page.getByRole('dialog').getByRole('button', { name: '看看四周' }).click();
  await expect(input).toHaveValue('这里是哪里？\n描写一下四周的环境');
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-快捷指令');
  await button(page, '设置').click();
  await page.getByRole('dialog').getByRole('tab', { name: '模型', exact: true }).click();
  await expect(page.getByText('作者 0.90')).toBeVisible();
  await page.keyboard.press('Escape');
  await button(page, '返回编辑').click();
  await expect(section(page, '设置')).toHaveAttribute('aria-selected', 'true');
  await field(page, '开场白 1 用户消息').fill('我敲了敲灯塔的门');
  await section(page, '试聊').click();
  await expect(page.getByRole('button', { name: /我敲了敲灯塔的门/ })).toBeVisible();
});

test('@advanced @advanced-editor 别处改过同一张卡时让作者选留哪份', async ({ page, preview }) => {
  const id = await openEditor(page);
  const elsewhere = async (title: string) => {
    const { revision, content } = await stored(page, id);
    const response = await page.request.patch(`${previewApiUrl}/api/advanced-cards/${id}`, {
      data: {
        expected_revision: revision,
        content: { ...content, info: { ...content.info, title } },
      },
    });
    expect(response.ok()).toBe(true);
  };
  await elsewhere('别处的名字');
  await field(page, '作品名称').fill('这里的名字');
  const dialog = page.getByRole('dialog', { name: '这张卡在别处改过' });
  await expect(dialog).toBeVisible();
  await preview.screenshot('高级编辑-冲突');
  await dialog.getByRole('button', { name: '用这里的' }).click();
  await saved(page);
  expect((await stored(page, id)).content.info.title).toBe('这里的名字');
  await elsewhere('别处又改了');
  await field(page, '作品名称').fill('这里再改');
  await dialog.getByRole('button', { name: '用最新的' }).click();
  await expect(field(page, '作品名称')).toHaveValue('别处又改了');
});

test('@advanced @advanced-editor 关掉自动保存后离开会先问；导出的文件带着全部内容', async ({
  page,
  preview,
}) => {
  const id = await openEditor(page);
  await button(page, '更多').click();
  await page.waitForTimeout(350);
  await preview.screenshot('高级编辑-更多');
  const download = page.waitForEvent('download');
  await button(page, '导出 JSON').click();
  const file = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(file).toMatchObject({ version: 2, ns: 'taberna', braindance: { title: '雾港灯塔' } });

  await button(page, '更多').click();
  await page.getByRole('switch', { name: '自动保存' }).click();
  await page.keyboard.press('Escape');
  await field(page, '作品名称').fill('没保存的名字');
  await button(page, '返回').click();
  const dialog = page.getByRole('dialog', { name: '改动还没保存' });
  await dialog.getByRole('button', { name: '不保存' }).click();
  await expect(page).toHaveURL(/\/creation\?tab=created$/);
  expect((await stored(page, id)).content.info.title).toBe('雾港灯塔');
  await page.goto(`/creation/advanced/${id}`);
  await field(page, '作品名称').fill('保存的名字');
  await button(page, '返回').click();
  await dialog.getByRole('button', { name: '保存草稿' }).click();
  await expect(page).toHaveURL(/\/creation\?tab=created$/);
  expect((await stored(page, id)).content.info.title).toBe('保存的名字');
});

test('@advanced @advanced-editor @layout 人设存成预设，换一张卡能取出来；推荐模型默认不推荐', async ({
  page,
  preview,
}) => {
  // 只列大世界卡里能选的引擎
  const catalog = page.waitForRequest(/\/models\/config\?card_format=advanced$/);
  await openEditor(page, { prompt: { system_prompt: '你是守塔人。' } });
  await section(page, '主提示词').click();
  await section(page, '人设与规则').click();
  await button(page, '保存预设').click();
  await field(page, '预设名称').fill('守塔人');
  await button(page, '保存').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const id = await openEditor(page);
  await button(page, '推荐模型：不推荐').click();
  await catalog;
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /林间引擎/ })
    .click();
  await expect(button(page, '推荐模型：林间引擎')).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('高级编辑-推荐模型');
  await section(page, '主提示词').click();
  await section(page, '人设与规则').click();
  // 还没写内容时点一下就用上；已经写了的要再确认一次
  await button(page, '加载预设').click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /守塔人/ })
    .click();
  await expect(field(page, '人设与规则')).toHaveValue('你是守塔人。');
  await field(page, '人设与规则').fill('我自己写的');
  await button(page, '加载预设').click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /守塔人/ })
    .click();
  // 弹层开着时后面的输入框对读屏隐藏，要带上 includeHidden 才找得到
  await expect(
    page.getByRole('textbox', { name: '人设与规则', exact: true, includeHidden: true })
  ).toHaveValue('我自己写的');
  await expectMobileLayout(page);
  await preview.screenshot('高级编辑-加载预设');
  await button(page, '替换现在的 5 字').click();
  await expect(field(page, '人设与规则')).toHaveValue('你是守塔人。');
  await saved(page);
  const { prompt, display } = (await stored(page, id)).content;
  expect([prompt.system_prompt, display.recommended_model]).toEqual([
    '你是守塔人。',
    'preview-light',
  ]);
  await button(page, '加载预设').click();
  await button(page, '删除').click();
  await button(page, '确认删除').click();
  await expect(page.getByText('暂无保存的预设')).toBeVisible();
});
