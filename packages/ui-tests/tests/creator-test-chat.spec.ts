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
      opens: { restart: boolean; opening: string }[];
      turns: { session_id: string; options: { model_id?: string | null; preferences?: object } }[];
      live_session_ids: string[];
    };
  };
}

test('@creator @creator-test @layout 编辑页进试聊：新卡先保存，缺开场白先补再进', async ({
  page,
  preview,
}) => {
  await preview.scenario('creator-test');
  await page.goto('/creation/characters/new');
  await page.getByRole('tab', { name: '试聊', exact: true }).click();
  await expect(page.getByText('先保存到我的空间，再来试聊', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/creation\/characters\/new/);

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
