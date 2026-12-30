import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import type { AdvancedCard, AssistAdvancedCardRequest } from '@miniapp/shared';
import { test, expect, expectMobileLayout, previewApiUrl } from './fixtures.js';

async function openCard(page: Page, card: object = {}): Promise<string> {
  const id = randomUUID();
  const raw = { version: 2, ns: 'taberna', braindance: { title: '雾港灯塔', ...card } };
  const response = await page.request.post(`${previewApiUrl}/api/advanced-cards/import`, {
    data: { id, raw },
  });
  expect(response.ok()).toBe(true);
  await page.goto(`/creation/advanced/${id}`);
  await expect(page.getByRole('textbox', { name: '作品名称', exact: true })).toBeVisible();
  return id;
}
const section = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const wish = (page: Page) => field(page, '想要的样子');
async function say(page: Page, text: string): Promise<void> {
  await wish(page).fill(text);
  await button(page, '照着改').click();
}
async function display(page: Page, id: string): Promise<AdvancedCard['content']['display']> {
  const response = await page.request.get(`${previewApiUrl}/api/advanced-cards/${id}`);
  return ((await response.json()) as { data: { card: AdvancedCard } }).data.card.content.display;
}
/** 记下每次请求，并能让它停在半路 */
async function watch(page: Page) {
  const asks: AssistAdvancedCardRequest[] = [];
  let gate = Promise.resolve();
  await page.route('**/api/advanced-cards/*/assist', async (route) => {
    if (route.request().method() === 'POST') {
      asks.push(route.request().postDataJSON() as AssistAdvancedCardRequest);
      await gate;
    }
    await route.continue().catch(() => undefined);
  });
  return {
    asks,
    hold: () => {
      let open = () => undefined as void;
      gate = new Promise((resolve) => (open = resolve));
      return () => open();
    },
  };
}

test('@advanced @advanced-editor @layout @phone 引导页说一句就改：自动切到预览，接着说，撤回', async ({
  page,
  preview,
}) => {
  const { asks, hold } = await watch(page);
  const id = await openCard(page);
  await section(page, '引导页 HTML').click();
  await expect(button(page, '照着改')).toBeDisabled();
  await preview.screenshot('说一句-空');
  const release = hold();
  await say(page, '雾很大的港口');
  await expect(page.getByText('正在改…')).toBeVisible();
  await expect(field(page, '互动描述')).toHaveAttribute('readonly', '');
  await expect(button(page, '照着改')).toBeDisabled();
  await wish(page).press('Enter');

  // 等的时候去别的栏目，回来还在
  await section(page, '基础信息').click();
  await section(page, '引导页 HTML').click();
  await expect(page.getByText('正在改…')).toBeVisible();
  release();
  await expect(page.getByText('改好了，不满意接着说')).toBeVisible();
  await expect(section(page, '预览')).toHaveAttribute('aria-selected', 'true');
  await expect(wish(page)).toHaveValue('');
  const shown = page.frameLocator('#advanced-chat iframe').frameLocator('iframe').locator('body');
  await expect(shown).toHaveText('雾很大的港口');
  await expectMobileLayout(page);
  await preview.screenshot('说一句-改好了');

  await wish(page).fill('再暗一点');
  await wish(page).press('Enter');
  await expect(shown).toContainText('再暗一点');
  expect(asks).toHaveLength(2);
  expect(asks[1]).toMatchObject({ earlier: ['雾很大的港口'], current: '<h1>雾很大的港口</h1>' });
  await expect.poll(async () => (await display(page, id)).guide_html).toContain('再暗一点');

  await button(page, '撤回').click();
  await expect(shown).toHaveText('雾很大的港口');
  await expect.poll(async () => (await display(page, id)).guide_html).not.toContain('再暗一点');

  // 自己动手改过以后，撤回会把手改的也撤掉，所以收起来
  await section(page, '表单').click();
  await field(page, '互动描述').fill('<h1>我自己写的</h1>');
  await expect(button(page, '撤回')).toBeHidden();
});

test('@advanced @advanced-editor 没改成时内容不动，话还在；离开编辑页就取消', async ({ page }) => {
  const { asks, hold } = await watch(page);
  const id = await openCard(page, { description: '<h1>原来的</h1>' });
  await section(page, '引导页 HTML').click();
  await say(page, '改不成的要求');
  await expect(page.getByRole('alert').filter({ hasText: '这次没改成' })).toBeVisible();
  await expect(wish(page)).toHaveValue('改不成的要求');
  await expect(button(page, '撤回')).toBeHidden();
  expect((await display(page, id)).guide_html).toBe('<h1>原来的</h1>');

  hold();
  const cancelled = page.waitForEvent('requestfailed', (request) =>
    request.url().endsWith('/assist')
  );
  await say(page, '换个颜色');
  await expect(page.getByText('正在改…')).toBeVisible();
  await button(page, '返回').click();
  await cancelled;
  await expect(page).toHaveURL(/\/creation\?tab=created/);
  expect(asks).toHaveLength(2);
  expect((await display(page, id)).guide_html).toBe('<h1>原来的</h1>');
});

test('@advanced @advanced-editor @layout @phone 美化改完自己查白天夜间：新出现的问题带回去再改一次', async ({
  page,
  preview,
}) => {
  const { asks } = await watch(page);
  // 作者原来就有一处看不清：不是这次改出来的，不去动它
  const old = '.bd-user-msg { background: #ffffff; color: #eeeeee; }';
  const id = await openCard(page, { assets: { customCss: old } });
  await section(page, '平台美化').click();
  await say(page, '角色气泡换成浅底');
  await expect(page.getByText('改好了，不满意接着说')).toBeVisible();
  expect(asks).toHaveLength(2);
  expect(asks[0]!.issues).toEqual([]);
  expect(asks[1]!.current).toContain('#f4ead2');
  const issues = asks[1]!.issues.join('\n');
  expect(issues).toMatch(/白天：\.bd-ai-msg/);
  expect(issues).toMatch(/夜间：\.bd-ai-msg/);
  expect(issues).not.toContain('.bd-user-msg 的字');
  await expect(page.locator('#advanced-chat')).toHaveCount(1);
  await expect(page.locator('#advanced-chat .bd-ai-msg')).toHaveCSS('color', 'rgb(34, 34, 34)');
  await expect.poll(async () => (await display(page, id)).custom_css).toContain('#222222');
  await expectMobileLayout(page);
  await preview.screenshot('说一句-美化');

  await say(page, '浅底，修不好');
  await expect(page.getByText(/改好了，但(白天|夜间)有些字可能看不清，可以接着说/)).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('说一句-有提醒');
  await button(page, '撤回').click();
  await expect(page.locator('#advanced-chat .bd-ai-msg')).toHaveCSS('color', 'rgb(34, 34, 34)');

  await say(page, '字再大一点');
  await expect(page.getByText('改好了，不满意接着说')).toBeVisible();
  // 没有新问题就不多花一次
  expect(asks).toHaveLength(5);
});

test('@advanced @advanced-editor 最影响体验的两处空着时提示作者自己写', async ({ page }) => {
  await openCard(page);
  await section(page, '主提示词').click();
  for (const name of ['人设与规则', '破甲词']) {
    await section(page, name).click();
    await expect(field(page, name)).toHaveAttribute(
      'placeholder',
      '这里最影响玩家的体验，建议自己写'
    );
  }
});
