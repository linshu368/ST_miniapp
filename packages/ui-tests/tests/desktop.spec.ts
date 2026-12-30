import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, previewApiUrl, test } from './fixtures.js';

/** 平时只在手机上开发和测试，电脑端靠这里兜底：换个窗口大小不能横着滚、按钮不能跑出屏幕。 */
const SIZES = [
  [1920, 1080],
  [1440, 900],
  [1280, 720],
  [1024, 768],
  [900, 700],
  [768, 1024],
] as const;
const PAGES = [
  '/characters',
  '/chats',
  '/novels',
  '/create',
  '/creation',
  '/creation/characters/new',
  '/creation/advanced/import',
  '/profile',
  '/profile/messages',
  '/profile/orders',
];
const EDITOR_TABS = ['基础信息', '主提示词', '引导页 HTML', '世界书', '平台美化', '设置'];
const entry = (name: string) => ({
  name,
  keys: [name],
  content: '虚构内容',
  enabled: true,
  constant: false,
  secondaryKeys: [],
  logic: 0,
  useRegex: false,
  triggerExpression: '',
  triggerAreas: [1],
  scanDepth: 4,
  probability: 100,
  insertionOrder: 0,
  insertionPositions: [1],
});

async function importCard(page: Page): Promise<string> {
  const id = randomUUID();
  const braindance = {
    title: '雾港灯塔',
    description: '<h2>引导页</h2>',
    openings: [{ user: '推开门', ai: '坐吧。' }],
    content: {
      info: { summary: '一座没有船来的灯塔' },
      prompt: { system_prompt: '守塔人', world_book: ['甲', '乙', '丙'].map(entry) },
    },
  };
  const response = await page.request.post(`${previewApiUrl}/api/advanced-cards/import`, {
    data: { id, raw: { version: 2, ns: 'taberna', braindance } },
  });
  expect(response.ok()).toBe(true);
  return id;
}

async function expectFits(page: Page, where: string): Promise<void> {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    // 切换排法、量出可用宽度各要一帧
    await page.waitForTimeout(250);
    const broken = await page.evaluate(() => {
      const clipped = (node: Element) => {
        for (let up = node.parentElement; up; up = up.parentElement)
          if (/auto|scroll|hidden/.test(getComputedStyle(up).overflowX)) return true;
        return false;
      };
      const out = Array.from(document.querySelectorAll('button, a, input, textarea, [role=tab]'))
        .filter((node) => {
          const { left, right, width, height } = node.getBoundingClientRect();
          return width && height && (left < -1 || right > innerWidth + 1) && !clipped(node);
        })
        .map((node) => (node.getAttribute('aria-label') ?? node.textContent ?? '').slice(0, 20));
      return { 横向多出: document.documentElement.scrollWidth - innerWidth, 跑出屏幕: out };
    });
    expect.soft(broken, `${where} ${width}×${height}`).toEqual({ 横向多出: 0, 跑出屏幕: [] });
  }
}

test('@desktop 各种窗口大小都不横着滚，按钮不跑出屏幕', async ({ page }) => {
  test.setTimeout(120_000);
  for (const path of PAGES) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(path);
    await expect(page.locator('main').first()).toBeVisible();
    await expectFits(page, path);
  }
  const id = await importCard(page);
  await page.goto(`/creation/advanced/${id}`);
  for (const tab of EDITOR_TABS) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await expectFits(page, `编辑页·${tab}`);
  }
});

test('@desktop 主导航在左侧，能收起，编辑页不出现', async ({ page }) => {
  await page.goto('/characters');
  const nav = page.getByRole('navigation', { name: '主导航' });
  await expect(nav).toHaveCount(1);
  const width = async () => (await nav.boundingBox())!.width;
  expect((await nav.boundingBox())!.x).toBe(0);
  const full = await width();
  await page.getByRole('button', { name: '收起或展开侧栏' }).click();
  expect(await width()).toBeLessThan(full);
  await page.reload();
  await expect(nav).toBeVisible();
  expect(await width()).toBeLessThan(full);
  await page.goto('/creation/characters/new');
  await expect(page.getByRole('main')).toBeVisible();
  await expect(nav).toBeHidden();
});

test('@desktop 编辑页左写右看：预览跟着改，能拖宽，同屏试聊拉窗口也不断', async ({ page }) => {
  const id = await importCard(page);
  await page.goto(`/creation/advanced/${id}`);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  const card = async () =>
    (await page.request.get(`${previewApiUrl}/api/advanced-cards/${id}`)).text();

  await page.getByRole('textbox', { name: '作品名称' }).fill('雾港新灯塔');
  await page.keyboard.press('Control+s');
  await expect.poll(card).toContain('雾港新灯塔');

  const divider = page.getByRole('separator', { name: '调整预览宽度' });
  const paneWidth = async () => Number(await divider.getAttribute('aria-valuenow'));
  const before = await paneWidth();
  const box = (await divider.boundingBox())!;
  await page.mouse.move(box.x + 6, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x - 120, box.y + 300, { steps: 5 });
  await page.mouse.up();
  const dragged = await paneWidth();
  expect(dragged).toBeGreaterThan(before + 100);
  await page.reload();
  expect(await paneWidth()).toBe(dragged);
  await divider.dblclick();
  expect(await paneWidth()).toBe(before);

  await tab('引导页 HTML').click();
  const code = page.getByRole('textbox', { name: '互动描述' });
  await expect(page.locator('.cm-editor')).toBeVisible();
  await code.click();
  await page.keyboard.insertText('<h1>新的开场</h1>');
  // 预览窗口里，作者的网页还隔着两层沙箱
  const preview = page
    .frameLocator('iframe[title="引导页预览"]')
    .frameLocator('iframe')
    .frameLocator('iframe');
  await expect(preview.getByRole('heading', { name: '新的开场' })).toBeVisible();

  await tab('世界书').click();
  const rows = page.locator('li').filter({ has: page.locator('[draggable]') });
  await rows.nth(2).hover();
  await rows.nth(2).locator('[draggable]').dragTo(rows.nth(0));
  await expect(rows).toHaveText([/丙/, /甲/, /乙/]);
  // 拖过来的那一条在右边打开着
  await expect(page.getByRole('textbox', { name: '名称', exact: true })).toHaveValue('丙');

  await tab('笔记').click();
  await page.getByRole('textbox', { name: '笔记' }).fill('只给自己看');
  await expect.poll(card).toContain('只给自己看');

  await tab('试聊').click();
  const chat = page.frameLocator('iframe[title="试聊"]');
  await chat.locator('#bd-chat-input').fill('你好');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  await expect(chat.locator('.bd-ai-msg').last()).toContainText('你好');
  await expect(chat.getByRole('button', { name: '返回' })).toHaveCount(0);
  await page.setViewportSize({ width: 950, height: 800 });
  await expect(page.getByRole('complementary', { name: '预览和试聊' })).toBeHidden();
  await page.getByRole('button', { name: '预览和试聊' }).click();
  await expect(chat.locator('.bd-ai-msg').last()).toContainText('你好');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(chat.locator('.bd-ai-msg').last()).toContainText('你好');
});
