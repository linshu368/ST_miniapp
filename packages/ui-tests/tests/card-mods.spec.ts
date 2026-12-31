import { randomUUID } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import type { CardMod } from '@miniapp/shared';
import { lastReply, openCard, replied, say } from './advanced-chat.js';
import { test, expect, expectMobileLayout, previewApiUrl } from './fixtures.js';

const button = (at: Page | Locator, name: string | RegExp) =>
  at.getByRole('button', { name, exact: true });
const tab = (at: Page | Locator, name: string | RegExp) => at.getByRole('tab', { name });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const sheet = (page: Page) => page.getByRole('dialog', { name: 'MOD', exact: true });
const scopes = (page: Page) => page.getByRole('dialog', { name: /在哪里启用|换个范围/ });
const mod = (at: Page | Locator, name: string) => at.getByRole('article', { name, exact: true });
const modsButton = (page: Page) => page.getByRole('button', { name: /^MOD/ });
const saved = (page: Page) => expect(button(page, '已保存')).toBeVisible();

async function use(page: Page, name: string, scope: '本对话' | '本作品' | '全局') {
  await button(mod(sheet(page), name), '启用').click();
  await scopes(page).getByRole('radio', { name: scope }).click();
  await expect(scopes(page)).toBeHidden();
  await expect(button(mod(sheet(page), name), scope)).toBeVisible();
}
/** 直接用接口做一个自己的 MOD */
async function makeMod(page: Page, change: (content: CardMod['content']) => void) {
  const id = randomUUID();
  const made = await page.request.post(`${previewApiUrl}/api/card-mods`, { data: { id } });
  const { mod: draft } = ((await made.json()) as { data: { mod: CardMod } }).data;
  change(draft.content);
  await page.request.patch(`${previewApiUrl}/api/card-mods/${id}`, {
    data: { expected_revision: 1, content: draft.content },
  });
  await page.request.post(`${previewApiUrl}/api/card-mods/${id}/publish`, {
    data: { expected_revision: 2, visibility: 'private', character_id: null },
  });
  return id;
}
const color = (target: Locator) =>
  target.evaluate((node) => getComputedStyle(node).backgroundColor);

test('@advanced @advanced-chat @layout 在对话里挑 MOD：启用马上换样子，换范围、停用都不用保存', async ({
  page,
  preview,
}) => {
  await openCard(page, {});
  await say(page, '照着回复：*灯灭了。*');
  await replied(page);
  const before = await color(lastReply(page));
  await expectMobileLayout(page);
  await preview.screenshot('MOD-对话页按钮');

  await modsButton(page).click();
  await expect(tab(sheet(page), '市场')).toHaveAttribute('aria-selected', 'true');
  // 打开时不能把键盘带出来
  await expect(page.getByRole('searchbox')).not.toBeFocused();
  await expect(mod(sheet(page), '慢一点')).toContainText('1,280 人用过 · 75% 还在用');
  await expectMobileLayout(page);
  await preview.screenshot('MOD-市场', { fullPage: false });
  await button(mod(sheet(page), '夜航蓝'), '启用').click();
  await preview.screenshot('MOD-选范围', { fullPage: false });
  await scopes(page).getByRole('radio', { name: '本对话' }).click();
  await expect(button(mod(sheet(page), '夜航蓝'), '本对话')).toBeVisible();
  await use(page, '去掉星号', '本作品');
  await use(page, '慢一点', '全局');

  await tab(sheet(page), /生效中/).click();
  await expect(tab(sheet(page), '生效中 3')).toBeVisible();
  await expect(sheet(page).getByRole('region', { name: '本对话' })).toContainText('夜航蓝');
  await expect(sheet(page).getByRole('region', { name: '本作品' })).toContainText(
    '《雾港灯塔》的所有对话'
  );
  await preview.screenshot('MOD-生效中', { fullPage: false });
  await page.keyboard.press('Escape');
  await expect(modsButton(page)).toHaveText('MOD3');
  await expect.poll(() => color(lastReply(page))).toBe('rgb(16, 38, 66)');
  await expect(lastReply(page)).toContainText('灯灭了。');
  await expect(lastReply(page)).not.toContainText('*');
  await expectMobileLayout(page);
  await preview.screenshot('MOD-换了样子');

  // 有开着的就直接到「生效中」
  await modsButton(page).click();
  await expect(tab(sheet(page), /生效中/)).toHaveAttribute('aria-selected', 'true');
  await sheet(page).getByRole('switch', { name: '启用 夜航蓝' }).click();
  await expect(tab(sheet(page), '生效中 2')).toBeVisible();
  await button(mod(sheet(page), '慢一点'), '换范围').click();
  await expect(scopes(page).getByRole('radio', { name: '全局' })).toBeChecked();
  await button(scopes(page), '停用').click();
  await expect(tab(sheet(page), '生效中 1')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => color(lastReply(page))).toBe(before);
});

test('@advanced @advanced-chat @layout 每一项用谁的：只能用一个的可以不用，可以都用的能去掉、能排先后', async ({
  page,
  preview,
}) => {
  await makeMod(page, ({ info, prompt }) => {
    info.title = '多写气味';
    prompt.system_prompt = '每段至少写一种气味。';
  });
  await openCard(page, {});
  await say(page, '照着回复：海风很咸。');
  await replied(page);
  const before = await color(lastReply(page));
  await modsButton(page).click();
  await use(page, '夜航蓝', '本对话');
  await use(page, '慢一点', '本对话');
  await tab(sheet(page), /已拥有/).click();
  await use(page, '多写气味', '本对话');
  await tab(sheet(page), /生效中/).click();

  await button(sheet(page), /^CSS/).click();
  await sheet(page).getByRole('radio', { name: '不用' }).click();
  await expect(button(sheet(page), /^CSS/)).toContainText('不用');
  await expect.poll(() => color(lastReply(page))).toBe(before);

  const system = button(sheet(page), /^系统提示词/);
  await expect(system).toContainText('慢一点、多写气味');
  await system.click();
  await preview.screenshot('MOD-每一项用谁的', { fullPage: false });
  await button(sheet(page), '拖动排序：多写气味').press('ArrowUp');
  await expect(system).toContainText('多写气味、慢一点');
  // 按住把手往下拖一行，松手时不在把手上也算数
  await button(sheet(page), '拖动排序：慢一点').scrollIntoViewIfNeeded();
  const from = (await button(sheet(page), '拖动排序：多写气味').boundingBox())!;
  const to = (await button(sheet(page), '拖动排序：慢一点').boundingBox())!;
  await page.mouse.move(from.x + 10, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, to.y + 38, { steps: 5 });
  await page.mouse.up();
  await expect(system).toContainText('慢一点、多写气味');
  await sheet(page).getByRole('checkbox', { name: '慢一点' }).click();
  await expect(system).toHaveText('系统提示词多写气味');

  // 关掉再开、刷新以后都还在
  await page.reload();
  await modsButton(page).click();
  await expect(system).toHaveText('系统提示词多写气味');
  await expect(button(sheet(page), /^CSS/)).toContainText('不用');
});

test('@advanced @advanced-chat @layout @phone 从对话里做一个 MOD：发布时就启用，回来停在「已拥有」', async ({
  page,
  preview,
}) => {
  await openCard(page, {});
  await say(page, '照着回复：灯塔亮着。');
  await replied(page);
  const chat = page.url();
  await modsButton(page).click();
  await tab(sheet(page), /本作品专用/).click();
  await expect(sheet(page)).toContainText('还没有人发布，来做第一个');
  await button(sheet(page), '新建').click();
  await expect(page).toHaveURL(/\/creation\/mods\/[0-9a-f-]{36}\?new=1/);
  await expectMobileLayout(page);

  await button(page, '发布').click();
  await expect(page.getByText('先写个名称')).toBeVisible();
  await field(page, '名称').fill('雾里的声音');
  await field(page, '描述').fill('让环境里的声音多一点。');
  await field(page, '自定义标签').fill('氛围');
  await field(page, '自定义标签').press('Enter');
  await saved(page);
  await preview.screenshot('MOD-基本信息');
  await button(page, '发布').click();
  await expect(page.getByText('至少写一项内容')).toBeVisible();
  await expect(tab(page, '提示词')).toHaveAttribute('aria-selected', 'true');
  await field(page, '后置提示词').fill('每段写到一种声音。');
  await expect(page.getByText('9 / 30,000 字')).toBeVisible();
  await preview.screenshot('MOD-提示词');
  await tab(page, '视觉设置').click();
  await field(page, '自定义 CSS').fill('.bd-ai-msg{background:rgb(30 60 40)}');
  await tab(page, '预览').click();
  const shown = page.getByRole('group', { name: '对话页预览' }).locator('.bd-ai-msg');
  await expect.poll(() => color(shown)).toBe('rgb(30, 60, 40)');
  await preview.screenshot('MOD-预览');

  await button(page, '发布').click();
  const settings = page.getByRole('dialog', { name: '发布设置' });
  // 从「本作品专用」点进来，默认就只给这张卡
  await expect(settings.getByRole('radio', { name: '专用' })).toBeChecked();
  await expect(settings).toContainText('只在《雾港灯塔》里能搜到');
  await button(settings, '换一张卡').click();
  const picker = page.getByRole('dialog', { name: '专用于哪张卡' });
  await expect(button(picker, '雾港灯塔')).toBeHidden(); // 草稿不能选
  await page.keyboard.press('Escape');
  await settings.getByRole('tab', { name: '本作品' }).click();
  await expectMobileLayout(page);
  await preview.screenshot('MOD-发布设置', { fullPage: false });
  await button(settings, '发布为专用 MOD').click();

  await expect(page).toHaveURL(chat);
  await expect(tab(sheet(page), /已拥有/)).toHaveAttribute('aria-selected', 'true');
  const made = mod(sheet(page), '雾里的声音');
  await expect(made).toContainText('公开');
  await expect(made).toContainText('专用 · 雾港灯塔');
  await expect(button(made, '本作品')).toBeVisible();
  await preview.screenshot('MOD-已拥有', { fullPage: false });
  await tab(sheet(page), '市场').click();
  await tab(sheet(page), '本作品专用 1').click();
  await expect(mod(sheet(page), '雾里的声音')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => color(lastReply(page))).toBe('rgb(30, 60, 40)');
});

test('@advanced @creator @layout 超过 3 万字能存草稿不能发布；复制一份、删除', async ({
  page,
  preview,
}) => {
  await page.goto('/creation');
  await button(page, '新建 MOD').click();
  await field(page, '名称').fill('很长的设定');
  await tab(page, '提示词').click();
  await field(page, '系统提示词').fill('字'.repeat(30_120));
  await expect(page.getByText('超出 120 字，删短后才能发布')).toBeVisible();
  await expect(button(page, '发布')).toBeDisabled();
  await saved(page);
  await expectMobileLayout(page);
  await preview.screenshot('MOD-超出字数', { fullPage: false });
  await field(page, '系统提示词').fill('短一点。');
  await expect(button(page, '发布')).toBeEnabled();

  await button(page, '更多').click();
  await button(page.getByRole('dialog'), '复制一份').click();
  await expect(field(page, '名称')).toHaveValue('很长的设定 副本');
  await button(page, '返回').click();
  await expect(page).toHaveURL(/\/creation\?tab=created&made=mods$/);
  await expect(mod(page, '很长的设定')).toContainText('草稿');
  await mod(page, '很长的设定 副本')
    .getByRole('button', { name: /很长的设定 副本/ })
    .click();
  await preview.screenshot('MOD-我的创作');
  await button(mod(page, '很长的设定 副本'), '删除').click();
  const ask = page.getByRole('dialog');
  await expect(ask).toContainText('删了找不回来');
  await button(ask, '删除').click();
  await expect(mod(page, '很长的设定 副本')).toBeHidden();
  await expect(mod(page, '很长的设定')).toBeVisible();
});

test('@advanced @creator @layout 市场页：搜索、排序、按内容挑，只能开成全局', async ({
  page,
  preview,
}) => {
  await page.goto('/creation');
  await button(page, 'MOD 市场').click();
  await expect(page).toHaveURL(/\/creation\/mods$/);
  await expect(page.getByRole('article')).toHaveCount(4);
  await expectMobileLayout(page);
  await preview.screenshot('MOD-市场页');
  await button(page, '内容').click();
  await button(page.getByRole('dialog'), '含CSS').click();
  await expect(page.getByRole('article')).toHaveCount(1);
  await button(page, '含CSS').click();
  await button(page.getByRole('dialog'), '全部').click();
  await page.getByRole('searchbox', { name: '搜索 MOD' }).fill('小满');
  await expect(page.getByRole('article')).toHaveCount(2);
  await button(mod(page, '去掉星号'), '启用').click();
  await expect(scopes(page).getByRole('radio')).toHaveCount(1);
  await scopes(page).getByRole('radio', { name: '全局' }).click();
  await expect(button(mod(page, '去掉星号'), '全局')).toBeVisible();

  await page.getByRole('searchbox', { name: '搜索 MOD' }).fill('');
  await tab(page, '我的 1').click();
  await mod(page, '去掉星号')
    .getByRole('button', { name: /去掉星号/ })
    .click();
  await button(mod(page, '去掉星号'), '移出已拥有').click();
  await expect(page.getByText('还没有 MOD')).toBeVisible();
});

test('@advanced @creator @desktop 电脑上写 MOD：左边写、右边一直看得到效果', async ({
  page,
  preview,
}) => {
  await page.goto('/creation');
  await button(page, '新建 MOD').click();
  await field(page, '名称').fill('夜读');
  await preview.screenshot('电脑-MOD-基本信息', { fullPage: false });
  await tab(page, '提示词').click();
  await field(page, '系统提示词').fill('写得慢一点。');
  await preview.screenshot('电脑-MOD-提示词', { fullPage: false });
  await tab(page, '视觉设置').click();
  await page.locator('.cm-content').click();
  await page.keyboard.insertText('.bd-ai-msg{background:rgb(40 30 60)}');
  const inner = page.frameLocator('iframe[title="对话页预览"]').locator('.bd-ai-msg');
  await expect.poll(() => color(inner)).toBe('rgb(40, 30, 60)');
  await expect(page.getByText('6 / 30,000 字')).toBeVisible();
  await preview.screenshot('电脑-MOD-视觉设置', { fullPage: false });
  await button(page, '发布').click();
  await button(page.getByRole('dialog', { name: '发布设置' }), '发布为通用 MOD').click();
  await expect(page).toHaveURL(/made=mods$/);
  await expect(mod(page, '夜读')).toContainText('公开');
  await preview.screenshot('电脑-MOD-我的创作');
});

test('@web-auth 游客点 MOD 先登录', async ({ page, preview }) => {
  const id = randomUUID();
  const raw = { version: 2, ns: 'taberna', braindance: { title: '雾港灯塔' } };
  await preview.scenario('web-auth');
  await page.request.post(`${previewApiUrl}/api/advanced-cards/import`, { data: { id, raw } });
  await page.goto(`/chat/${id}`);
  await button(page, '登录 / 注册').click();
  await button(page.getByRole('dialog'), '先以游客身份聊聊').click();
  await modsButton(page).click();
  await expect(page.getByRole('dialog', { name: '注册后就能用' })).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
});
