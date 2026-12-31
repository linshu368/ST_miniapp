import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect, expectMobileLayout, previewApiUrl } from './fixtures.js';

const kind = (page: Page, nav: '收藏分类' | '创作分类', name: string) =>
  page.getByRole('navigation', { name: nav }).getByRole('link', { name, exact: true });
const mainNav = (page: Page) => page.getByRole('navigation', { name: '主导航', exact: true });

async function favorite(request: APIRequestContext, zone: 'character' | 'world') {
  const list = await request.get(
    `${previewApiUrl}/api/characters/directory?sort=recommended&zone=${zone}`
  );
  const [card] = (await list.json()).data.characters as { id: string; name: string }[];
  const saved = await request.put(`${previewApiUrl}/api/favorites/${card!.id}`);
  expect(saved.ok()).toBeTruthy();
  return card!.name;
}

test('@creator @layout 创作页一打开就看到创作入口和收藏，大世界卡的「新」点过就消失', async ({
  page,
  preview,
}) => {
  await preview.scenario('lobby-rotation-worlds');
  await page.goto('/creation');
  await expect(page.getByRole('button', { name: '开始创作', exact: true })).toBeVisible();
  const tabs = (await page.getByRole('navigation', { name: '空间分类' }).boundingBox())!;
  const phone = page.viewportSize()!.width < 900;
  const bottom = phone ? (await mainNav(page).boundingBox())!.y : page.viewportSize()!.height;
  expect(tabs.y + tabs.height).toBeLessThan(bottom);
  await expect(page.getByText('图片与视频')).toHaveCount(0);
  await expectMobileLayout(page);
  await preview.screenshot('创作页', { fullPage: false });

  const world = page.getByRole('article').filter({ hasText: '大世界卡' });
  await expect(world.getByText('新', { exact: true })).toBeVisible();
  await world.getByRole('link', { name: '导入现成的卡' }).click();
  await expect(page.getByRole('heading', { name: '导入', exact: true })).toBeVisible();
  await page.goto('/creation');
  await expect(world.getByRole('button', { name: '新建', exact: true })).toBeVisible();
  await expect(world.getByText('新', { exact: true })).toHaveCount(0);
});

test('@creator @layout 收藏里角色和大世界分开看，聊完返回、换页回来都停在刚才那一种', async ({
  page,
  preview,
  request,
}) => {
  test.setTimeout(120_000);
  await preview.scenario('lobby-rotation-worlds');
  const character = await favorite(request, 'character');
  const world = await favorite(request, 'world');
  await page.goto('/creation');
  const characters = page.getByLabel('收藏的角色', { exact: true });
  const worlds = page.getByLabel('收藏的大世界', { exact: true });
  await expect(characters.locator('[data-lobby-character-id]')).toHaveCount(1);
  await expect(characters).toContainText(character);
  await preview.screenshot('创作页-收藏-角色', { fullPage: false });

  await kind(page, '收藏分类', '大世界').click();
  await expect(worlds.locator('[data-lobby-character-id]')).toHaveCount(1);
  await expect(worlds).toContainText(world);
  await expectMobileLayout(page);
  await preview.screenshot('创作页-收藏-大世界', { fullPage: false });

  await worlds.getByRole('button', { name: /的详情$/ }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^(开始|继续)对话$/ })
    .click();
  await expect(page).toHaveURL(/\/chat\//, { timeout: 60_000 });
  await page.getByRole('button', { name: '返回收藏', exact: true }).click();
  await expect(worlds).toContainText(world);

  await mainNav(page).getByRole('link', { name: '我的', exact: true }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await mainNav(page).getByRole('link', { name: '创作', exact: true }).click();
  await expect(worlds).toContainText(world);
  await kind(page, '收藏分类', '角色').click();
  await expect(characters).toContainText(character);
});

test('@creator @layout 我的创作里角色和大世界分开看，只有大世界卡的人直接看到自己的卡', async ({
  page,
  preview,
}) => {
  const card = (n: number, name: string, world: boolean) => ({
    id: `2b000000-0000-4000-8000-00000000000${n}`,
    name,
    description: '',
    tags: [],
    cover_url: null,
    state: 'ready',
    visibility: 'private',
    review_status: 'not_submitted',
    review_message: null,
    revision: 1,
    ...(world ? { card_format: 'advanced' } : {}),
    created_at: '2026-12-30T00:00:00.000Z',
    updated_at: '2026-12-30T00:00:00.000Z',
  });
  let characters = [card(1, '云海列岛', true)];
  await page.route('**/api/creator/characters', (route) =>
    route.fulfill({
      json: { success: true, data: { owner_user_id: card(9, '', false).id, characters } },
    })
  );
  await preview.scenario('creation');
  await page.goto('/creation?tab=created');
  const worlds = page.getByLabel('自己创作的大世界卡', { exact: true });
  await expect(worlds.getByRole('article')).toHaveCount(1);
  await expect(kind(page, '创作分类', '大世界')).toHaveAttribute('aria-current', 'page');

  characters = [card(1, '云海列岛', true), card(2, '旧书店的林舟', false)];
  await page.reload();
  const roles = page.getByLabel('自己创作的角色', { exact: true });
  await expect(roles.getByRole('article')).toHaveCount(1);
  await expect(roles).toContainText('旧书店的林舟');
  await expectMobileLayout(page);
  await preview.screenshot('创作页-我的创作-角色', { fullPage: false });
  await kind(page, '创作分类', '大世界').click();
  await expect(worlds.getByRole('article')).toHaveCount(1);
  await expect(worlds).toContainText('云海列岛');
  // 大世界卡没有续章
  await expect(worlds.getByRole('button', { name: '续章', exact: true })).toHaveCount(0);
  await preview.screenshot('创作页-我的创作-大世界', { fullPage: false });
  await worlds.getByRole('button', { name: '草稿', exact: true }).click();
  await expect(page.getByText('这里还没有草稿大世界卡')).toBeVisible();
});
