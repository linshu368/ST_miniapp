import type { Page } from '@playwright/test';
import { test, expect } from './fixtures.js';

const assistant = (page: Page) => page.getByRole('button', { name: '打开写卡助手' });

test('@creator @advanced @layout 切换卡种时切换条停在原处', async ({ page }) => {
  await page.goto('/creation/characters/new');
  const modes = page.getByRole('tablist', { name: '建卡方式' });
  const at = async () => {
    const box = (await modes.boundingBox())!;
    return [box.x, box.y, box.width].map(Math.round);
  };
  await expect(modes).toBeVisible();
  const start = await at();
  await modes.getByRole('tab', { name: '大世界卡' }).click();
  await expect(page.getByRole('textbox', { name: '作品名称', exact: true })).toBeVisible();
  expect(await at()).toEqual(start);
  await modes.getByRole('tab', { name: '纯文本卡' }).click();
  await expect(page.getByText('建立角色形象')).toBeVisible();
  expect(await at()).toEqual(start);
});

test('@creator @advanced 大世界卡和 MOD 页也有写卡助手，问题跟着页面换', async ({ page }) => {
  // 假后端没有手册接口，这里只给抽屉一份最小目录
  await page.route('**/api/creator/assistant/manual', (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          doc_id: 'creator-manual',
          title: '角色卡创作手册',
          updated_at: '2026-12-31',
          assistant_name: '写卡助手',
          welcome_message: '有问题直接问我',
          escalation_notice: 'Bug 请找客服',
          entry: { id: 'overview', title: '总览', path: 'README.md' },
          modules: [],
        },
      },
    })
  );
  for (const path of ['/creation/advanced/import', '/creation/mods']) {
    await page.goto(path);
    await expect(assistant(page)).toBeVisible({ timeout: 30_000 });
  }
  await assistant(page).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('button', { name: 'MOD 是什么' })).toBeVisible();
  // 这些页不读写着的内容，也就没有同步开关
  await expect(sheet.getByText('已同步当前所在页面上下文')).toHaveCount(0);
});
