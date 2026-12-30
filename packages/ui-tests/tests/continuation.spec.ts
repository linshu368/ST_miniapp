import type { Page } from '@playwright/test';
import { CONTINUATION_IDS, LONG_DEFAULT_TITLE } from '../fixtures/continuations.js';
import { publicCreatorFixture } from '../fixtures/data.js';
import { test, expect, chatPath, expectMobileLayout, previewApiUrl } from './fixtures.js';

/**
 * 续章：分享、详情、接手、「TA 还这样玩」、管理与文风偏好多套。真实页面消费虚构数据；
 * 不证明 15% 入账、名字替换和隐藏轮不外泄（由数据库测试与 TEST 接口核对）。
 */
const cover = {
  name: 'cover.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    'base64'
  ),
};
const SHARED = '山谷前最后一夜';

type ContinuationState = {
  taps: number;
  publishes: {
    request_id: string;
    title?: string;
    exposed_turns: number;
    recommended_model_id: string | null;
    include: Record<string, boolean>;
  }[];
  forked: string[];
  presets: { name: string; is_active: boolean; source_continuation_id: string | null }[];
  mine: { id: string; name: string; description: string; status: string }[];
};
async function continuationState(page: Page): Promise<ContinuationState> {
  const response = await page.request.get(`${previewApiUrl}/__preview/state`);
  return ((await response.json()) as { continuations: ContinuationState }).continuations;
}

const shareButton = (page: Page) => page.getByRole('button', { name: '分享续章', exact: true });
const shareSheet = (page: Page) => page.getByRole('dialog', { name: '分享续章', exact: true });

async function openShareSheet(page: Page) {
  await page.goto(chatPath);
  await shareButton(page).click();
  await expect(shareSheet(page).getByText('奖励给你', { exact: true })).toBeVisible();
}

test('@continuation @layout 分享续章：必须换封面，选轮数和设定后发布，去看看打开详情', async ({
  page,
  preview,
}) => {
  test.setTimeout(180_000);
  await preview.scenario('continuation');
  await openShareSheet(page);
  const sheet = shareSheet(page);
  // 抽屉铺满屏宽、贴着屏幕底，不被顶栏框住
  const box = (await sheet.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(Math.round(box.width)).toBe(viewport.width);
  expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(viewport.height - 1);
  await expect(sheet.getByRole('button', { name: '先换封面' })).toBeDisabled();
  await expect(sheet.getByRole('radio', { name: '4 轮' })).toHaveAttribute('aria-checked', 'true');
  await expect(sheet.getByText('对方的名字', { exact: true }).first()).toBeVisible();
  await preview.screenshot('分享续章-未换封面', { fullPage: false });

  await sheet.locator('input[type=file]').setInputFiles(cover);
  await expect(sheet.getByText('换好了，可以再换', { exact: true })).toBeVisible();
  await sheet.getByRole('radio', { name: '6 轮' }).click();
  await sheet.getByPlaceholder('林间旅人 · 第 44 轮').fill('快到山谷了');
  await sheet.getByRole('button', { name: '不推荐模型' }).click();
  await sheet.getByRole('button', { name: /带上的设定/ }).click();
  await sheet.locator('label').filter({ hasText: '文风' }).click();
  await expect(sheet.getByRole('switch', { name: /文风/ })).not.toBeChecked();
  await expectMobileLayout(page);
  await preview.screenshot('分享续章-带上的设定', { fullPage: false });
  await sheet.getByRole('button', { name: '发布续章', exact: true }).click();

  const done = page.getByRole('dialog', { name: '续章发布了' });
  await expect(done.getByRole('button', { name: '去看看' })).toBeInViewport({ ratio: 1 });
  // 抽屉退场时先被标成不可访问、再滑走：按角色查会提前判定没了，等它的正文真正消失再截图。
  await expect(page.getByText('带上的设定')).toHaveCount(0);
  await preview.screenshot('续章发布了', { fullPage: false });
  const { publishes } = await continuationState(page);
  expect(publishes).toHaveLength(1);
  expect(publishes[0]).toMatchObject({
    title: '快到山谷了',
    exposed_turns: 6,
    recommended_model_id: null,
    include: { prose: false, persona: true },
  });
  await done.getByRole('button', { name: '去看看' }).click();
  const detail = page.getByRole('dialog', { name: '快到山谷了' });
  await expect(detail).toBeVisible();
  // 自己的续章不出举报
  await expect(detail.getByRole('button', { name: /举报/ })).toHaveCount(0);
});

test('@continuation @layout 轮数不够只提示还差几轮；15% 角标点满 3 次不再出现', async ({
  page,
  preview,
}) => {
  await preview.scenario('continuation-short');
  await page.goto(chatPath);
  const badge = shareButton(page).getByText('15%', { exact: true });
  await expect(badge).toBeVisible();
  for (let tap = 1; tap <= 3; tap += 1) {
    await shareButton(page).click();
    await expect.poll(async () => (await continuationState(page)).taps).toBe(tap);
  }
  await expect(page.getByText('再聊 3 轮就能分享', { exact: true })).toBeInViewport();
  await preview.screenshot('续章-轮数不够', { fullPage: false });
  await expect(badge).toHaveCount(0);
  await expect(shareSheet(page)).toHaveCount(0);
});

test('@continuation 发布失败保留填好的内容，再点一次用同一个请求号', async ({ page, preview }) => {
  await preview.scenario('continuation-publish-error');
  await openShareSheet(page);
  const sheet = shareSheet(page);
  await sheet.locator('input[type=file]').setInputFiles(cover);
  const title = sheet.getByPlaceholder('林间旅人 · 第 44 轮');
  await title.fill('再来一次');
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/continuations'))
      requests.push((request.postDataJSON() as { request_id: string }).request_id);
  });
  await sheet.getByRole('button', { name: '发布续章', exact: true }).click();
  await expect(sheet.getByRole('alert')).toHaveText('发布没成功，再试一次吧');
  await expect(title).toHaveValue('再来一次');
  await sheet.getByRole('button', { name: '发布续章', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '续章发布了' })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(new Set(requests).size).toBe(1);
});

test('@continuation @layout 底卡详情进续章，看前情后接着玩，「TA 还这样玩」点上再点换回', async ({
  page,
  preview,
}) => {
  test.setTimeout(180_000);
  await preview.scenario('continuation');
  await page.goto('/characters');
  await page.getByRole('button', { name: '查看 林间旅人 的详情', exact: true }).click();
  const base = page.getByRole('dialog', { name: '林间旅人', exact: true });
  await expect(base.getByText('玩家的续章 · 2', { exact: true })).toBeVisible();
  await preview.screenshot('底卡-玩家的续章', { fullPage: false });
  await base.getByRole('button', { name: new RegExp(SHARED) }).click();

  const detail = page.getByRole('dialog', { name: SHARED });
  await expect(detail.getByText(/基于/)).toBeVisible();
  await expect(detail.getByText(/发现旅人左手有旧伤/)).toBeInViewport();
  await expect(detail.getByText('{{user}}')).toHaveCount(0);
  await expectMobileLayout(page);
  await preview.screenshot('续章详情', { fullPage: false });
  await detail.getByRole('button', { name: /最后 4 轮对话/ }).click();
  await expect(detail.getByText('「前面就是山谷了吗？」', { exact: true })).toBeVisible();
  await expect(detail.getByText('{{user}}')).toHaveCount(0);

  await detail.getByRole('button', { name: '接着玩', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/chat/${CONTINUATION_IDS.shared}`));
  await expect(page.getByText('远山 的续章 · 第 48 轮', { exact: true })).toBeVisible();
  const play = page
    .getByRole('heading', { name: 'TA 还这样玩' })
    .locator('xpath=ancestor::section');
  await expect(play).toBeVisible();
  await preview.screenshot('接着玩-TA还这样玩', { fullPage: false });
  expect((await continuationState(page)).forked).toEqual([CONTINUATION_IDS.shared]);

  await shareButton(page).click();
  await expect(page.getByText('接手后再聊 100 轮就能分享', { exact: true })).toBeInViewport();

  const prose = play.getByRole('button', { name: /文风/ });
  await prose.click();
  await expect
    .poll(async () => (await continuationState(page)).presets.find((item) => item.is_active))
    .toMatchObject({ source_continuation_id: CONTINUATION_IDS.shared });
  await prose.click();
  await expect
    .poll(async () => (await continuationState(page)).presets)
    .toMatchObject([{ name: '我的文风', is_active: true }]);

  // 状态、记忆、人设、补充设定里名字存的是 {{user}}，界面上都要显示成玩家自己的名字
  await page.getByRole('button', { name: '打开状态面板', exact: true }).click();
  const status = page.getByRole('dialog').filter({ hasText: '愿意把标本册交给' });
  await expect(status.getByText(/发现旅人左手有旧伤，没有追问/)).toBeVisible();
  await expect(status).not.toContainText('{{user}}');
  await preview.screenshot('续章状态面板', { fullPage: false });
  await page.keyboard.press('Escape');
  await expect(status).toHaveCount(0);

  await page.getByRole('button', { name: '工具箱', exact: true }).click();
  const tools = page.getByRole('dialog').filter({ hasText: '我的人设' });
  await expect(tools.getByText('只在这张卡 · 不占人设库')).toBeVisible();
  await expect(tools.getByRole('radio', { name: /续章/ })).toHaveCount(1);
  await expect(tools.getByText('离家三年的植物学者')).toBeVisible();
  await tools.getByRole('button', { name: '补充设定', exact: true }).click();
  await expect(tools.getByRole('textbox', { name: '补充设定', exact: true })).toHaveValue(
    /^(?!.*\{\{user\}\}).+和旅人在车站见过一面。$/
  );
  await expect(tools).not.toContainText('{{user}}');
  await preview.screenshot('续章工具箱-带来的人设', { fullPage: false });
});

test('@continuation @layout 搜索混排能筛选；作者空间有续章一栏；链接直接打开详情', async ({
  page,
  preview,
}) => {
  await preview.scenario('continuation');
  await page.goto('/characters');
  await page.getByRole('textbox', { name: '搜索角色', exact: true }).fill('林间旅人');
  const shared = page.getByRole('button', { name: `查看 ${SHARED} 的详情`, exact: true });
  const card = page.getByRole('button', { name: '查看 林间旅人 的详情', exact: true });
  await expect(shared).toBeVisible();
  await expect(card).toBeVisible();
  await preview.screenshot('搜索-角色与续章', { fullPage: false });
  await page.getByRole('radio', { name: '续章', exact: true }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('radio', { name: '角色', exact: true }).click();
  await expect(shared).toHaveCount(0);

  await page.goto(`/creators/${publicCreatorFixture.id}`);
  await page.getByRole('tab', { name: '续章', exact: true }).click();
  await expect(page.getByRole('button', { name: new RegExp(SHARED) })).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('作者空间-续章', { fullPage: false });

  await page.goto(`/characters?continuation=${CONTINUATION_IDS.shared}`);
  const detail = page.getByRole('dialog', { name: SHARED });
  await expect(detail).toBeVisible();
  await detail.getByRole('button', { name: '关闭角色详情' }).click();
  await expect(page).toHaveURL(/\/characters$/);
});

test('@continuation @layout 大厅分类「续章」只看续章：能按最新排，聊完返回还在续章，点全部换回来', async ({
  page,
  preview,
}) => {
  test.setTimeout(120_000);
  await preview.scenario('continuation');
  await page.goto('/characters');
  const chip = (name: string) =>
    page.getByRole('group', { name: '角色分类' }).getByRole('button', { name, exact: true });
  const cards = page.locator('[data-lobby-character-id]');
  const ids = () =>
    cards.evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-lobby-character-id')));
  const base = page.getByRole('button', { name: '查看 林间旅人 的详情', exact: true });
  await expect(base).toBeVisible();

  await expect(chip('续章')).toBeInViewport({ ratio: 1 });
  await chip('续章').click();
  await expect(base).toHaveCount(0);
  await expect.poll(ids).toEqual([CONTINUATION_IDS.shared, CONTINUATION_IDS.second]);
  await expectMobileLayout(page);
  await preview.screenshot('大厅-只看续章', { fullPage: false });
  await page.getByRole('tab', { name: '最新', exact: true }).click();
  await expect.poll(ids).toEqual([CONTINUATION_IDS.second, CONTINUATION_IDS.shared]);

  await page.getByRole('button', { name: `查看 ${SHARED} 的详情`, exact: true }).click();
  await page
    .getByRole('dialog', { name: SHARED })
    .getByRole('button', { name: '接着玩', exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/chat/${CONTINUATION_IDS.shared}`));
  await page.goBack();
  await expect(chip('续章')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(ids).toEqual([CONTINUATION_IDS.second, CONTINUATION_IDS.shared]);

  await chip('全部').click();
  await expect(cards.filter({ hasText: '故事旅人 18' })).toBeVisible();
  await expect(page.getByRole('button', { name: `查看 ${SHARED} 的详情` })).toHaveCount(0);
});

test('@continuation @layout 我的创作管理续章：标题超长时只改简介、改标题、撤回、重新公开', async ({
  page,
  preview,
}) => {
  await preview.scenario('continuation');
  await page.goto('/creation?tab=created');
  await page.getByRole('button', { name: '续章', exact: true }).click();
  await expect(page.getByText('12 人接着玩')).toBeVisible();
  await preview.screenshot('我的创作-续章', { fullPage: false });
  await page.getByRole('button', { name: `管理${LONG_DEFAULT_TITLE}` }).click();
  const manage = page.getByRole('dialog', { name: '管理续章' });
  await expect(manage.getByRole('button', { name: /撤回/ })).toBeInViewport({ ratio: 1 });
  await preview.screenshot('管理续章', { fullPage: false });
  await manage.getByRole('button', { name: '编辑封面、标题和简介' }).click();
  const edit = page.getByRole('dialog', { name: '编辑续章' });
  await edit.getByRole('textbox', { name: '简介' }).fill('灯塔的灯又亮了');
  await edit.getByRole('button', { name: '保存', exact: true }).click();
  await expect(edit).toBeHidden();
  expect((await continuationState(page)).mine).toMatchObject([
    { name: LONG_DEFAULT_TITLE, description: '灯塔的灯又亮了' },
  ]);
  await page.getByRole('button', { name: `管理${LONG_DEFAULT_TITLE}` }).click();
  await manage.getByRole('button', { name: '编辑封面、标题和简介' }).click();
  await edit.getByRole('textbox', { name: '标题' }).fill('雨停之后');
  await edit.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('button', { name: '管理雨停之后' }).click();
  await manage.getByRole('button', { name: /撤回/ }).click();
  await expect(page.getByText('已撤回', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '管理雨停之后' }).click();
  await manage.getByRole('button', { name: '重新公开' }).click();
  await expect(page.getByText('公开', { exact: true }).last()).toBeVisible();
  expect((await continuationState(page)).mine).toMatchObject([
    { id: CONTINUATION_IDS.mine, name: '雨停之后', status: 'public' },
  ]);
});

test('@continuation @layout 文风偏好多套：新建即用、切换、改名、删除', async ({
  page,
  preview,
}) => {
  await preview.scenario('continuation');
  await page.goto(chatPath);
  await page
    .getByRole('region', { name: '回复偏好', exact: true })
    .locator('button[aria-expanded]')
    .first()
    .click();
  const chips = page.getByRole('radiogroup', { name: '文风偏好' });
  await expect(chips.getByRole('radio', { name: '我的文风' })).toBeChecked();
  await chips.getByRole('button', { name: '新建一套文风偏好' }).click();
  const create = page.getByRole('dialog', { name: '新建文风偏好' });
  await create.getByRole('textbox', { name: '名字' }).fill('冷一点');
  await create.getByRole('textbox', { name: '文风偏好' }).fill('克制，少形容词。');
  await create.getByRole('button', { name: '保存并使用' }).click();
  await expect(chips.getByRole('radio', { name: '冷一点' })).toBeChecked();
  await expectMobileLayout(page);
  await preview.screenshot('文风偏好多套', { fullPage: false });
  await chips.getByRole('radio', { name: '我的文风' }).click();
  await expect(chips.getByRole('radio', { name: '我的文风' })).toBeChecked();
  await chips.getByRole('button', { name: '管理' }).click();
  const manage = page.getByRole('dialog', { name: '管理文风偏好' });
  const field = manage.getByRole('textbox', { name: '名字' }).last();
  await expect(field).toBeEnabled();
  await field.fill('更冷一点');
  await field.press('Enter');
  await expect
    .poll(async () => (await continuationState(page)).presets.map((item) => item.name))
    .toEqual(['我的文风', '更冷一点']);
  await manage.getByRole('button', { name: '删除更冷一点' }).click();
  await expect(chips.getByRole('radio')).toHaveCount(1);
});
