import type { Page } from '@playwright/test';
import { CREATOR_TEST_IDS } from '../fixtures/creator-test-chat.js';
import { test, expect, expectMobileLayout, previewApiUrl, sendChat } from './fixtures.js';

/**
 * 角色卡试聊：真实编辑页与试聊页消费虚构的卡和试聊会话。不连接畅聊供应商，
 * 也不证明真实免费、轮数上限的后端口径（后者由后端测试与 TEST 接口核对）。
 */

const editorPath = `/creation/characters/${CREATOR_TEST_IDS.card}/edit`;
const testPath = `/chat/${CREATOR_TEST_IDS.card}/test`;
const OPENING_PLACEHOLDER =
  '玩家进入聊天后看到的第一段内容。可以描写开场场景，也可以让角色先说一句话。';
const BACKGROUND_PLACEHOLDER =
  '定义角色的外观、个性和背景。你也可以添加自定义提示、故事、规则或者上传剧本小说。这些细节将指导角色的行为和回应';

const rounds = (page: Page, count: number) =>
  expect(page.getByLabel(`本段已聊 ${count} 轮，最多 8 轮`, { exact: true })).toBeVisible();

async function previewState(page: Page) {
  const response = await page.request.get(`${previewApiUrl}/__preview/state`);
  return (await response.json()) as {
    requests: { method: string; path: string }[];
    creator_test: {
      opens: { restart: boolean; opening: string; background: string; preset_ids: string[] }[];
      turns: { session_id: string; options: { model_id?: string | null; preferences?: object } }[];
      live_session_ids: string[];
    };
  };
}

test('@creator @creator-test @layout 编辑页进试聊：新卡不用先保存，缺开场白先补再进', async ({
  page,
  preview,
}) => {
  await preview.scenario('creator-test');
  await page.goto('/creation/characters/new');
  await expect(page).toHaveURL(/draft=/);
  const draftId = new URL(page.url()).searchParams.get('draft')!;
  await page.getByPlaceholder(OPENING_PLACEHOLDER).fill('（门铃响了）「新卡也能直接试。」');
  await page.getByPlaceholder(BACKGROUND_PLACEHOLDER).fill('新来的夜班邮差，说话很短。');
  await page.getByRole('tab', { name: '试聊', exact: true }).click();
  // 新卡：后台只存一份不发布的草稿，不离开「编辑｜试聊」
  await expect(page).toHaveURL(new RegExp(`/chat/${draftId}/test$`));
  await expect(page.getByText('（门铃响了）「新卡也能直接试。」')).toBeVisible();
  await rounds(page, 0);
  const created = (await previewState(page)).requests.filter(
    (request) => request.path.startsWith('/api/creator/characters') && request.method !== 'GET'
  );
  expect(created.map((request) => `${request.method} ${request.path}`)).toEqual([
    'POST /api/creator/characters',
    `POST /api/creator/characters/${draftId}/test-session`,
  ]);
  // 切回编辑：还是刚才那份内容，接着改
  await page.getByRole('tab', { name: '编辑', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/creation/characters/${draftId}/edit$`));
  await expect(page.getByPlaceholder(OPENING_PLACEHOLDER)).toHaveValue(
    '（门铃响了）「新卡也能直接试。」'
  );
  // 「我的创作」：点封面是正式聊天，右上角「试聊」进试聊
  await page.goto('/creation?tab=created');
  await page.getByRole('link', { name: '试聊雾港来信', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${testPath}$`));
  await rounds(page, 0);

  await page.goto(editorPath);
  const opening = page.getByPlaceholder(OPENING_PLACEHOLDER);
  await expect(opening).toHaveValue(/没贴邮票的信/);
  await opening.fill('');
  await page.getByRole('tab', { name: '试聊', exact: true }).click();
  await expect(page.getByText('先写好开场白再试聊', { exact: true })).toBeVisible();
  await expect(opening).toBeFocused();
  await expectMobileLayout(page);

  await opening.fill('（她抬起头）「你来取信？」');
  await page.getByRole('tab', { name: '试聊', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${testPath}$`));
  // 试的是编辑页此刻的内容：开场白用刚改的
  await expect(page.getByText('（她抬起头）「你来取信？」')).toBeVisible();
  await rounds(page, 0);
  await expect(page.getByRole('button', { name: '清空', exact: true })).toBeDisabled();
  await expectMobileLayout(page);
  await preview.screenshot('试聊-从编辑页进入');
});

test('@chat @creator-test @layout 试聊只列畅聊引擎，自定义仅试聊可恢复，改了设定提示从头再聊', async ({
  page,
  preview,
}) => {
  await preview.scenario('creator-test');
  await page.goto(editorPath);
  await page.getByRole('tab', { name: '试聊', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${testPath}$`));
  await rounds(page, 0);

  await page.getByRole('button', { name: '试聊说明', exact: true }).click();
  await expect(page.getByText('只有你能看到，不算进卡片数据。')).toBeVisible();
  await page.getByRole('button', { name: '试聊说明', exact: true }).click();

  // 引擎：只列畅聊模型
  await page.getByRole('button', { name: /^畅聊 · / }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('试聊只开畅聊模型，免费')).toBeVisible();
  await expect(sheet.getByRole('button', { pressed: false })).toHaveCount(2);
  await expect(sheet.getByText(/溪流引擎|星海引擎/)).toHaveCount(0);
  await sheet.getByRole('button', { name: /DeepSeek V4 Pro/ }).click();
  await expect(
    page.getByRole('button', { name: '畅聊 · DeepSeek V4 Pro', exact: true })
  ).toBeVisible();

  // 自定义：标「仅试聊」，改了只进试聊请求，不改平时的配置
  await page
    .getByRole('region', { name: '回复偏好', exact: true })
    .locator('button[aria-expanded]')
    .first()
    .click();
  await expect(page.getByText('仅试聊', { exact: true })).toBeVisible();
  await expect(page.getByText('这里改的只在试聊里生效，不影响你平时聊天')).toBeVisible();
  await expect(page.getByRole('button', { name: '恢复成平时的', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '详细', exact: true }).click();
  await expect(page.getByRole('button', { name: '恢复成平时的', exact: true })).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('试聊-自定义仅试聊');

  await sendChat(page, '这封信是谁寄来的？');
  await rounds(page, 1);
  await expect(page.getByText('把下一步的选择留给你。')).toBeVisible();
  let state = await previewState(page);
  expect(state.creator_test.turns.at(-1)?.options.model_id).toBe('free-deepseek-v4-pro');
  expect(state.creator_test.turns.at(-1)?.options.preferences).toHaveProperty('pref_word_count');
  expect(
    state.requests.filter(
      (item) => item.method === 'PATCH' && item.path === '/api/v1/generation-config'
    ),
    '试聊里的自定义不改平时的配置'
  ).toEqual([]);

  await page.getByRole('button', { name: '恢复成平时的', exact: true }).click();
  await expect(page.getByRole('button', { name: '恢复成平时的', exact: true })).toHaveCount(0);

  // 回编辑页改背景，再回试聊：提示改了「背景」
  await page.getByRole('tab', { name: '编辑', exact: true }).click();
  const background = page.getByPlaceholder(BACKGROUND_PLACEHOLDER);
  await expect(background).toHaveValue(/夜班邮差/);
  await background.fill('沈遥，雾港邮局的夜班邮差，其实一直在等一封写给自己的信。');
  await page.getByRole('tab', { name: '试聊', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${testPath}$`));
  const banner = page.getByRole('status').filter({ hasText: '改了' });
  await expect(banner).toContainText('「背景」');
  await rounds(page, 1);
  await expectMobileLayout(page);
  await preview.screenshot('试聊-改了设定');

  await banner.getByRole('button', { name: '从头再聊', exact: true }).click();
  const toast = page.getByRole('status').filter({ hasText: '已按新设定重来' });
  await expect(toast.getByRole('button', { name: '撤销', exact: true })).toBeVisible();
  await expect(toast).toHaveCount(0, { timeout: 8_000 });
  await rounds(page, 0);
  await expect(page.getByText('把下一步的选择留给你。')).toHaveCount(0);
  state = await previewState(page);
  expect(state.creator_test.opens.map((item) => item.restart)).toEqual([false, false, true]);
  expect(state.creator_test.live_session_ids).toHaveLength(1);
});

test('@chat @creator-test @layout 满 8 轮换成清空卡片，删一轮与清空都能撤销', async ({
  page,
  preview,
}) => {
  await preview.scenario('creator-test-full');
  await page.goto(testPath);
  await rounds(page, 8);
  await expect(page.getByText('这段试聊满 8 轮了')).toBeVisible();
  await expect(page.getByRole('textbox', { name: '输入消息' })).toHaveCount(0);
  await expectMobileLayout(page);
  await preview.screenshot('试聊-满8轮');

  const patches = async () =>
    (await previewState(page)).requests.filter(
      (item) =>
        item.method === 'PATCH' && /\/api\/v1\/conversations\/[^/]+\/messages\//.test(item.path)
    ).length;

  // 删一轮后马上撤销：这一轮回来，后端没收到删除
  await page.getByRole('button', { name: '删除第8轮', exact: true }).click();
  await rounds(page, 7);
  await expect(page.getByText('第8轮回复：')).toHaveCount(0);
  await page
    .getByRole('status')
    .filter({ hasText: '已删除这一轮' })
    .getByRole('button', { name: '撤销', exact: true })
    .click();
  await rounds(page, 8);
  await expect(page.getByText(/^第8轮回复：/)).toBeVisible();
  expect(await patches()).toBe(0);

  // 再删一次不撤销：几秒后真正删掉，输入框回来，又能发一句
  await page.getByRole('button', { name: '删除第8轮', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '已删除这一轮' })).toHaveCount(0, {
    timeout: 8_000,
  });
  await expect.poll(patches).toBeGreaterThan(0);
  await rounds(page, 7);
  await sendChat(page, '换个问法：信封上的旧地址在哪？');
  await rounds(page, 8);
  await expect(page.getByText('这段试聊满 8 轮了')).toBeVisible();

  // 清空后撤销：消息都还在，仍是同一段
  await page.getByRole('button', { name: '清空重来', exact: true }).click();
  await expect(page.getByText(/^第1轮回复：/)).toHaveCount(0);
  await page
    .getByRole('status')
    .filter({ hasText: '已清空' })
    .getByRole('button', { name: '撤销', exact: true })
    .click();
  await rounds(page, 8);
  await expect(page.getByText(/^第1轮回复：/)).toBeVisible();
  expect((await previewState(page)).creator_test.opens.map((item) => item.restart)).toEqual([
    false,
  ]);

  // 清空不撤销：换成只有开场白的新一段
  await page.getByRole('button', { name: '清空', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '已清空' })).toHaveCount(0, {
    timeout: 8_000,
  });
  await rounds(page, 0);
  await expect(page.getByText(/没贴邮票的信/)).toBeVisible();
  await expect(page.getByRole('textbox', { name: '输入消息' })).toBeVisible();
  expect((await previewState(page)).creator_test.opens.map((item) => item.restart)).toEqual([
    false,
    true,
  ]);
});

test('@chat @creator-test @layout 试聊页改设定：重写上一条用新设定，旧回复可对比，改开场白从头再聊', async ({
  page,
  preview,
}) => {
  await preview.scenario('creator-test');
  await page.goto(testPath);
  await rounds(page, 0);
  await sendChat(page, '信是谁寄的？');
  await expect(page.getByText('把下一步的选择留给你。')).toBeVisible();
  await rounds(page, 1);

  // 抽屉：改背景、勾一个预设模板；上半屏还看得到回复
  await page.getByRole('button', { name: '改设定', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: '改设定' });
  await expect(sheet.getByRole('tab', { name: '背景', selected: true })).toBeVisible();
  const background = sheet.getByLabel('背景', { exact: true });
  await expect(background).toHaveValue(/沈遥/);
  await background.fill(`${await background.inputValue()}\n说话很短，每次不超过两句。`);
  await sheet.getByRole('tab', { name: /预设/ }).click();
  await sheet.getByRole('button', { name: '不抢话、不阴谋论的丝滑互动' }).click();
  // 抽屉顶替输入框占下半屏，对话区变矮贴底：刚才那条回复露在抽屉上方，不被盖住
  const reply = page.getByText('把下一步的选择留给你。');
  await expect(reply).toBeInViewport();
  const replyBox = (await reply.boundingBox())!;
  const sheetBox = (await sheet.boundingBox())!;
  expect(replyBox.y + replyBox.height).toBeLessThanOrEqual(sheetBox.y + 1);
  await expect(page.getByRole('button', { name: '打开写卡助手' })).toBeHidden();
  await expectMobileLayout(page);
  await preview.screenshot('试聊-改设定抽屉');

  // 重写上一条：先把新设定同步进这一段，再重写；不算轮数，旧回复收进「上一版」
  await sheet.getByRole('button', { name: '重写上一条' }).click();
  await expect(sheet).toBeHidden();
  const previous = page.getByText('上一版（改设定前）');
  await expect(previous).toBeVisible();
  await rounds(page, 1);
  const state = await previewState(page);
  const lastOpen = state.creator_test.opens.at(-1)!;
  expect(lastOpen.restart).toBe(false);
  expect(lastOpen.background).toContain('说话很短，每次不超过两句。');
  expect(lastOpen.preset_ids).toContain('player-boundaries');
  const order = state.requests.map((request) => `${request.method} ${request.path}`);
  const synced = order.lastIndexOf(
    `POST /api/creator/characters/${CREATOR_TEST_IDS.card}/test-session`
  );
  const regenerated = order.map((entry) => entry.endsWith('/regenerate')).lastIndexOf(true);
  expect(synced).toBeGreaterThan(-1);
  expect(regenerated).toBeGreaterThan(synced);
  await previous.click();
  await expect(
    page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。').first()
  ).toBeVisible();

  // 只改不重写：输入框上方提示，下一条生效
  await page.getByRole('button', { name: '改设定', exact: true }).click();
  await sheet.getByRole('tab', { name: /背景/ }).click();
  await background.fill(`${await background.inputValue()}\n对陌生人很冷淡。`);
  await sheet.getByRole('button', { name: '收起' }).click();
  await expect(page.getByText('改了，下一条回复生效')).toBeVisible();

  // 开场白只在开头：改了从头再聊（可撤销，等撤销期过去才真的换段）
  await page.getByRole('button', { name: '改设定', exact: true }).click();
  await sheet.getByRole('tab', { name: /开场白/ }).click();
  await sheet.getByLabel('开场白', { exact: true }).fill('（雨还在下）「你终于来了。」');
  await sheet.getByRole('button', { name: '从头再聊' }).click();
  await expect(page.getByText('已按新开场白重来')).toBeVisible();
  await expect(page.getByText('已按新开场白重来')).toBeHidden({ timeout: 8_000 });
  await rounds(page, 0);
  await expect(
    page.getByRole('paragraph').filter({ hasText: '（雨还在下）「你终于来了。」' })
  ).toBeVisible();
  expect((await previewState(page)).creator_test.opens.at(-1)!.restart).toBe(true);

  // 改的就是编辑页那份：切回编辑，刚改的都在
  await page.getByRole('tab', { name: '编辑', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${editorPath}$`));
  await expect(page.getByPlaceholder(OPENING_PLACEHOLDER)).toHaveValue(
    '（雨还在下）「你终于来了。」'
  );
  await expect(page.getByPlaceholder(BACKGROUND_PLACEHOLDER)).toHaveValue(/对陌生人很冷淡。/);
});
